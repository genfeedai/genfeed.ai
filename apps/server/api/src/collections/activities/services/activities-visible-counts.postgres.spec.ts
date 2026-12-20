import { randomUUID } from 'node:crypto';
import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import { standaloneRows } from '@api/collections/activities/utils/folded-rows.util';
import { foldActivities } from '@api/services/activity-recording/activity-folding';
import {
  ActivityKey,
  CreditTransactionCategory,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import { Prisma, PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { PrismaService } from '@libs/prisma/prisma.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { PrismaPg } from '@prisma/adapter-pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: use an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

const START = new Date('2026-12-16T10:00:00Z').getTime();
const at = (minutes: number) => new Date(START + minutes * 60_000);

/**
 * Real Postgres, inside the CLOUD tenant guard: the JSON null filters, the
 * grouped counts and the page query agree on which rows a reader sees.
 */
describe.skipIf(!connectionString)('activity counts on PostgreSQL', () => {
  const db = connectionString
    ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
    : null;
  const database = () => {
    if (!db)
      throw new Error('BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL is required');
    return db;
  };

  let prisma: PrismaService;
  let service: ActivitiesService;
  let suffix: string;
  let userId: string;
  let orgId: string;
  let otherOrgId: string;

  beforeAll(() => {
    prisma = new PrismaService({
      get: (key: string) =>
        ({ DATABASE_URL: connectionString, GENFEED_CLOUD: '1' })[
          key as 'DATABASE_URL' | 'GENFEED_CLOUD'
        ],
      mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
    } as never);
    service = new ActivitiesService(prisma, createMockLogger());
  });

  beforeEach(async () => {
    suffix = randomUUID();
    userId = `ac-user-${suffix}`;
    orgId = `ac-org-${suffix}`;
    otherOrgId = `ac-other-${suffix}`;
    await database().user.create({ data: { handle: userId, id: userId } });
    for (const id of [orgId, otherOrgId])
      await database().organization.create({
        data: { id, label: id, slug: id, userId },
      });
  });

  afterEach(async () => {
    const organizationId = { in: [orgId, otherOrgId] };
    await database().activity.deleteMany({ where: { organizationId } });
    await database().creditTransaction.deleteMany({
      where: { organizationId },
    });
    await database().ingredient.deleteMany({ where: { organizationId } });
    await database().organizationSetting.deleteMany({
      where: { organizationId },
    });
    await database().organization.deleteMany({
      where: { id: organizationId },
    });
    await database().user.deleteMany({ where: { id: userId } });
  });

  afterAll(async () => {
    await db?.$disconnect();
    await prisma?.$disconnect();
  });

  const idOf = (name: string) => `${name}-${suffix}`;

  const row = (
    name: string,
    minutes: number,
    extra: Partial<Prisma.ActivityCreateManyInput> = {},
  ): Prisma.ActivityCreateManyInput => ({
    createdAt: at(minutes),
    id: idOf(name),
    organizationId: orgId,
    userId,
    ...extra,
  });

  /** Writes rows the way the recording API does: with their marks. */
  const recordRows = (data: Prisma.ActivityCreateManyInput[]) =>
    prisma.$transaction(
      async (transaction) => {
        const rows = await transaction.activity.createManyAndReturn({ data });
        await foldActivities(transaction, rows);
      },
      { timeout: 60_000 },
    );

  /** A finished video with its own row and `count` charges, each with a row. */
  async function paidVideo(
    name: string,
    minutes: number,
    organizationId = orgId,
    count = 1,
  ) {
    await database().ingredient.create({
      data: {
        category: IngredientCategory.VIDEO,
        createdAt: at(minutes),
        id: idOf(name),
        organizationId,
        status: IngredientStatus.GENERATED,
        userId,
      },
    });
    const charges = Array.from({ length: count }, (_, index) =>
      idOf(`${name}-tx-${String(index).padStart(5, '0')}`),
    );
    await database().creditTransaction.createMany({
      data: charges.map((id) => ({
        amount: 78,
        category: CreditTransactionCategory.DEDUCT,
        createdAt: at(minutes + 1),
        id,
        metadata: { assetId: idOf(name) },
        organizationId,
      })),
    });
    await recordRows([
      row(`${name}-row`, minutes, {
        action: ActivityKey.VIDEO_COMPLETED,
        entityId: idOf(name),
        entityModel: 'Ingredient',
        organizationId,
      }),
      ...charges.map((id) => ({
        action: ActivityKey.CREDITS_REMOVE,
        createdAt: at(minutes + 1),
        entityId: id,
        entityModel: 'CreditTransaction',
        id: `row-${id}`,
        organizationId,
        userId,
      })),
    ]);
  }

  const asTenant = <T>(read: () => Promise<T>) =>
    runWithTenantContext({ organizationId: orgId }, read);
  const listWhere = () => ({
    AND: [standaloneRows({ isDeleted: false })],
    isDeleted: false,
    organizationId: orgId,
  });
  const list = (page: number, limit: number) =>
    asTenant(() =>
      service.findAll(
        {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          where: listWhere(),
        },
        { limit, page },
      ),
    );
  const unread = () => asTenant(() => service.countUnread(listWhere()));

  it('counts what the list shows, whichever way a row is unread', async () => {
    await paidVideo('video', 10);
    await paidVideo('foreign', 12, otherOrgId);
    const postEvent = {
      action: ActivityKey.POST_LIFECYCLE_TRANSITION,
      entityId: idOf('post'),
      entityModel: 'Post',
    };
    await recordRows([
      row('post-1', 1, { ...postEvent, data: { isRead: true } }),
      row('post-2', 2, { ...postEvent, data: { isRead: false } }),
      row('post-3', 3, { ...postEvent, data: { value: 'x' } }),
      row('note-sql-null', 4),
      row('note-json-null', 5, { data: Prisma.JsonNull }),
      row('note-null-state', 6, { data: { isRead: null } }),
      row('note-read', 7, { data: { isRead: true } }),
    ]);

    const first = await list(1, 4);
    const second = await list(2, 4);

    expect([...first.docs, ...second.docs].map(({ id }) => id)).toEqual(
      [
        'video-row',
        'note-read',
        'note-null-state',
        'note-json-null',
        'note-sql-null',
        'post-3',
      ].map(idOf),
    );
    expect(first).toMatchObject({ totalDocs: 6, totalPages: 2 });
    // All but the one that is read.
    expect(await unread()).toBe(5);
  });

  it.each<[string, Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined]>(
    [
      ['no data', undefined],
      ['a JSON null', Prisma.JsonNull],
      ['no read state', { value: '78' }],
      ['a null read state', { isRead: null }],
      ['a false read state', { isRead: false }],
    ],
  )(
    'counts a read video while its charge is unread (%s)',
    async (_name, data) => {
      await paidVideo('video', 10);
      await database().activity.update({
        data: { data: { isRead: true } },
        where: { id: idOf('video-row') },
      });
      if (data !== undefined)
        await database().activity.updateMany({
          data: { data },
          where: { entityModel: 'CreditTransaction', organizationId: orgId },
        });

      expect(await unread()).toBe(1);
    },
  );

  it.each(['single', 'bulk'])(
    'reaches zero unread when the video is read, and keeps the ledger (%s)',
    async (how) => {
      await paidVideo('video', 10, orgId, 2);
      await paidVideo('foreign', 12, otherOrgId);
      const ledger = () =>
        database().creditTransaction.findMany({
          orderBy: { id: 'asc' },
          where: { organizationId: { in: [orgId, otherOrgId] } },
        });
      const before = await ledger();
      expect(await unread()).toBe(1);

      const id = idOf('video-row');
      await asTenant(async () => {
        if (how === 'single') await service.patch(id, { isRead: true });
        else
          await service.bulkUpdateScoped({
            ids: [id],
            isRead: true,
            organizationId: orgId,
            userId,
          });
      });

      expect(await unread()).toBe(0);
      expect(await ledger()).toEqual(before);
      expect(
        await database().activity.count({
          where: {
            data: { equals: true, path: ['isRead'] },
            organizationId: otherOrgId,
          },
        }),
      ).toBe(0);
    },
  );

  it('counts a video once, however many charges it has', async () => {
    await paidVideo('video', 10, orgId, 1100);

    expect(await list(1, 10)).toMatchObject({ totalDocs: 1 });
    expect(await unread()).toBe(1);
  });
});
