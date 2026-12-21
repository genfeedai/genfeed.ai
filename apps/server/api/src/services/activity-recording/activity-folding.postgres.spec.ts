import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import { foldActivities } from '@api/services/activity-recording/activity-folding';
import {
  ActivityKey,
  CreditTransactionCategory,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import {
  MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
  MEDIA_GENERATION_WORKLOAD_TYPE,
  WORKFLOW_GENERATION_WORKLOAD_TYPE,
} from '@genfeedai/contracts/constants';
import { Prisma, PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { PrismaService } from '@libs/prisma/prisma.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: use an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

const BACKFILL = readFileSync(
  resolve(
    __dirname,
    '../../../../../../packages/prisma/prisma/migrations/20261220090400_backfill_activity_folded_into/migration.sql',
  ),
  'utf8',
);

const START = new Date('2026-12-16T10:00:00Z').getTime();
const at = (minutes: number) => new Date(START + minutes * 60_000);
const DAY = 24 * 60;

type Hold = Pick<
  Prisma.CreditReservationUncheckedCreateInput,
  'metadata' | 'workloadId' | 'workloadType'
>;

/** Which row stands for another, as recorded and as the backfill finds it. */
describe.skipIf(!connectionString)('activity folding on PostgreSQL', () => {
  const db = connectionString
    ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
    : null;
  const database = () => {
    if (!db)
      throw new Error('BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL is required');
    return db;
  };

  // The API's own client, inside the CLOUD tenant guard.
  let prisma: PrismaService;
  let suffix: string;
  let userId: string;
  let orgId: string;
  let otherOrgId: string;
  let brandId: string;
  let billingAccountId: string;

  const idOf = (name: string) => `${name}-${suffix}`;
  const inBothOrgs = () => ({ organizationId: { in: [orgId, otherOrgId] } });

  beforeAll(() => {
    prisma = new PrismaService({
      get: (key: string) =>
        ({ DATABASE_URL: connectionString, GENFEED_CLOUD: '1' })[
          key as 'DATABASE_URL' | 'GENFEED_CLOUD'
        ],
      mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
    } as never);
  });

  beforeEach(async () => {
    suffix = randomUUID();
    userId = idOf('af-user');
    orgId = idOf('af-org');
    otherOrgId = idOf('af-other');
    brandId = idOf('af-brand');
    billingAccountId = idOf('af-billing');
    await database().user.create({ data: { handle: userId, id: userId } });
    for (const id of [orgId, otherOrgId])
      await database().organization.create({
        data: { id, label: id, slug: id, userId },
      });
    await database().brand.create({
      data: {
        id: brandId,
        label: brandId,
        organizationId: orgId,
        slug: brandId,
        userId,
      },
    });
    await database().billingAccount.create({
      data: { id: billingAccountId, label: billingAccountId },
    });
  });

  afterEach(async () => {
    const where = inBothOrgs();
    await database().activity.deleteMany({ where });
    await database().creditTransaction.deleteMany({ where });
    await database().creditReservation.deleteMany({ where });
    await database().ingredient.deleteMany({ where });
    await database().billingAccount.deleteMany({
      where: { id: billingAccountId },
    });
    await database().brand.deleteMany({ where });
    await database().organizationSetting.deleteMany({ where });
    await database().organization.deleteMany({
      where: { id: where.organizationId },
    });
    await database().user.deleteMany({ where: { id: userId } });
  });

  afterAll(async () => {
    await db?.$disconnect();
    await prisma?.$disconnect();
  });

  async function asset(
    name: string,
    extra: Partial<Prisma.IngredientUncheckedCreateInput> = {},
  ) {
    await database().ingredient.create({
      data: {
        category: IngredientCategory.VIDEO,
        createdAt: at(0),
        id: idOf(name),
        organizationId: orgId,
        status: IngredientStatus.GENERATED,
        userId,
        ...extra,
      },
    });
  }

  async function activity(
    name: string,
    entityId: string,
    action: string,
    extra: Partial<Prisma.ActivityUncheckedCreateInput> = {},
  ) {
    await database().activity.create({
      data: {
        action,
        createdAt: at(0),
        entityId,
        entityModel: 'Ingredient',
        id: idOf(name),
        organizationId: orgId,
        userId,
        ...extra,
      },
    });
  }

  /** A video with its own row, named `<name>-row`. */
  async function video(
    name: string,
    extra: Partial<Prisma.IngredientUncheckedCreateInput> = {},
  ) {
    await asset(name, extra);
    await activity(`${name}-row`, idOf(name), ActivityKey.VIDEO_COMPLETED, {
      organizationId: extra.organizationId ?? orgId,
    });
  }

  /** A credit charge with its own row, both under the same id. */
  async function charge(
    name: string,
    extra: Partial<Prisma.CreditTransactionUncheckedCreateInput> = {},
    hold?: Hold,
  ) {
    if (hold)
      await database().creditReservation.create({
        data: {
          amount: 78,
          billingAccountId,
          expiresAt: at(DAY),
          id: idOf(`${name}-hold`),
          idempotencyKey: idOf(name),
          organizationId: orgId,
          ...hold,
        },
      });
    await database().creditTransaction.create({
      data: {
        amount: 78,
        category: CreditTransactionCategory.DEDUCT,
        createdAt: at(1),
        id: idOf(name),
        organizationId: orgId,
        ...(hold ? { reservationId: idOf(`${name}-hold`) } : {}),
        ...extra,
      },
    });
    await activity(name, idOf(name), ActivityKey.CREDITS_REMOVE, {
      createdAt: at(1),
      entityModel: 'CreditTransaction',
    });
  }

  const postEvent = (
    name: string,
    minutes: number,
    extra: Partial<Prisma.ActivityUncheckedCreateInput> = {},
  ) =>
    activity(name, idOf('post'), ActivityKey.POST_LIFECYCLE_TRANSITION, {
      createdAt: at(minutes),
      entityModel: 'Post',
      ...extra,
    });

  /** Runs the recording API's linking over every stored row. */
  const foldAll = () =>
    prisma.$transaction(
      async (transaction) =>
        foldActivities(
          transaction,
          await transaction.activity.findMany({ where: inBothOrgs() }),
        ),
      { timeout: 30_000 },
    );

  /** The folded rows by name, with the name of the row that stands for each. */
  const named = (rows: { foldedIntoId: string | null; id: string }[]) =>
    Object.fromEntries(
      rows.flatMap(({ foldedIntoId, id }) =>
        foldedIntoId
          ? [
              [
                id.replace(`-${suffix}`, ''),
                foldedIntoId.replace(`-${suffix}`, ''),
              ],
            ]
          : [],
      ),
    );
  const marks = async () =>
    named(await database().activity.findMany({ where: inBothOrgs() }));
  const ledger = () =>
    database().creditTransaction.findMany({
      orderBy: { id: 'asc' },
      where: inBothOrgs(),
    });

  /** Copies the rows into a schema of their own and runs the backfill there. */
  async function withBackfill(
    run: (backfill: {
      marks: () => Promise<Record<string, string>>;
      report: () => Promise<unknown>;
      run: () => Promise<void>;
      versions: () => Promise<unknown>;
    }) => Promise<void>,
  ) {
    const schema = `activity_folding_${suffix.replaceAll('-', '')}`;
    const pool = new Pool({
      connectionString,
      options: `-c search_path=${schema}`,
    });
    try {
      await pool.query(`CREATE SCHEMA ${schema}`);
      await pool.query(
        `CREATE TABLE data_backfills (LIKE public.data_backfills INCLUDING ALL)`,
      );
      for (const table of [
        'activities',
        'credit_transactions',
        'credit_reservations',
        'ingredients',
      ]) {
        await pool.query(
          `CREATE TABLE ${table} (LIKE public.${table} INCLUDING ALL)`,
        );
        await pool.query(
          `INSERT INTO ${table} SELECT * FROM public.${table} WHERE "organizationId" = ANY ($1)`,
          [[orgId, otherOrgId]],
        );
        // Statistics, as a table in use has: without them the planner reads
        // every charge once per row.
        await pool.query(`ANALYZE ${table}`);
      }
      await run({
        marks: async () =>
          named(
            (await pool.query('SELECT "id", "foldedIntoId" FROM activities'))
              .rows,
          ),
        report: async () =>
          (await pool.query('SELECT "report" FROM data_backfills')).rows,
        run: async () => {
          await pool.query(BACKFILL);
        },
        // `xmin` changes whenever a row is written, even with the same values.
        versions: async () =>
          (
            await pool.query(
              'SELECT "id", xmin::text AS version FROM activities ORDER BY "id"',
            )
          ).rows,
      });
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await pool.end();
    }
  }

  async function seedEveryCase() {
    const artifact = (name: string) => ({ ingredientId: idOf(name) });

    // Named outright, by the charge or its hold.
    await video('named');
    await charge('named-tx', { metadata: { assetId: ` ${idOf('named')} ` } });
    await charge('named-tx-again', { metadata: { assetId: idOf('named') } });
    await charge('named-tx-reference', {
      referenceId: idOf('named'),
      referenceType: 'agent-media:generation',
    });
    await charge('other-reference-tx', {
      referenceId: idOf('named'),
      referenceType: 'something-else',
    });
    await charge(
      'named-tx-hold',
      {},
      {
        workloadId: idOf('named'),
        workloadType: MEDIA_GENERATION_WORKLOAD_TYPE,
      },
    );

    // The newest row of the asset stands in, and a deleted one never does.
    await asset('reruns');
    const rerun = (name: string, minutes: number, isDeleted = false) =>
      activity(name, idOf('reruns'), ActivityKey.VIDEO_COMPLETED, {
        createdAt: at(minutes),
        isDeleted,
      });
    await rerun('reruns-old', 1);
    await rerun('reruns-new', 2);
    await rerun('reruns-deleted', 3, true);
    await charge('reruns-tx', { metadata: { assetId: idOf('reruns') } });

    // Listed outputs.
    await video('listed');
    await video('listed-too');
    await charge('listed-tx', {
      metadata: { completedArtifacts: [artifact('listed')] },
    });
    await charge(
      'listed-tx-hold',
      {},
      {
        metadata: { completedArtifacts: [artifact('listed')] },
        workloadType: MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
      },
    );
    await charge('several-tx', {
      metadata: {
        completedArtifacts: [artifact('listed'), artifact('listed-too')],
      },
    });

    // Workflow outputs, only for the operations this charge billed.
    const funding = {
      metadata: {
        workflowFunding: {
          operations: [
            { artifacts: [artifact('listed')], operationId: 'a' },
            { artifacts: [artifact('listed-too')], operationId: 'b' },
          ],
        },
      },
      workloadType: WORKFLOW_GENERATION_WORKLOAD_TYPE,
    };
    const billed = (...credits: [string, Prisma.InputJsonValue][]) => ({
      metadata: {
        workflowOperations: credits.map(([operationId, value]) => ({
          credits: value,
          operationId,
        })),
      },
    });
    await charge('workflow-tx', billed(['a', 0], ['b', 12.5]), funding);
    await charge('workflow-both-tx', billed(['a', 1], ['b', 1]), funding);
    await charge('workflow-byok-tx', billed(['a', 0], ['b', 'abc']), funding);

    // The action id the hold shares with its asset.
    await video('action', { sourceActionId: idOf('act') });
    await charge(
      'action-tx',
      {},
      {
        workloadId: idOf('act'),
        workloadType: MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
      },
    );
    await video('pair-1', { sourceActionId: idOf('pair') });
    await video('pair-2', { sourceActionId: idOf('pair') });
    await charge(
      'pair-tx',
      {},
      {
        workloadId: idOf('pair'),
        workloadType: MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
      },
    );

    // Brand and organization.
    await video('branded', { brandId });
    const forBranded = { assetId: idOf('branded') };
    await charge('brand-tx', { brandId, metadata: forBranded });
    await charge('no-brand-tx', { metadata: forBranded });
    await charge('other-brand-tx', {
      metadata: { ...forBranded, brandId: 'another-brand' },
    });
    await video('foreign', { organizationId: otherOrgId });
    await charge('foreign-tx', { metadata: { assetId: idOf('foreign') } });

    // Charges that stay on their own.
    const forNamed = { metadata: { assetId: idOf('named') } };
    await charge('week-tx', { ...forNamed, createdAt: at(7 * DAY) });
    await charge('late-tx', { ...forNamed, createdAt: at(7 * DAY + 1) });
    await charge('early-tx', { ...forNamed, createdAt: at(-DAY - 1) });
    await charge('free-tx', { ...forNamed, amount: 0 });
    await charge('byok-tx', {
      ...forNamed,
      category: CreditTransactionCategory.BYOK_USAGE,
    });
    await charge('deleted-tx', { ...forNamed, isDeleted: true });
    await charge('text-tx');
    await charge('odd-tx', {
      metadata: {
        assetId: 7,
        completedArtifacts: 'none',
        workflowOperations: {},
      },
    });
    await video('gone', { isDeleted: true });
    await charge('gone-tx', { metadata: { assetId: idOf('gone') } });
    await asset('rowless');
    await charge('rowless-tx', { metadata: { assetId: idOf('rowless') } });

    await postEvent('post-1', 1);
    await postEvent('post-2', 2, { action: ActivityKey.POST_PUBLISHED });
    await postEvent('post-3', 3);
    await postEvent('post-deleted', 4, { isDeleted: true });
    await postEvent('post-foreign', 5, { organizationId: otherOrgId });
    await postEvent('post-note', 6, { action: ActivityKey.POST_FAILED });
  }

  const EVERY_MARK = {
    'action-tx': 'action-row',
    'brand-tx': 'branded-row',
    'listed-tx': 'listed-row',
    'listed-tx-hold': 'listed-row',
    'named-tx': 'named-row',
    'named-tx-again': 'named-row',
    'named-tx-hold': 'named-row',
    'named-tx-reference': 'named-row',
    'no-brand-tx': 'branded-row',
    'post-1': 'post-3',
    'post-2': 'post-3',
    'reruns-tx': 'reruns-new',
    'week-tx': 'named-row',
    'workflow-tx': 'listed-too-row',
  };

  it('marks the same rows when recording and when backfilling', async () => {
    await seedEveryCase();
    const before = await ledger();

    await withBackfill(async (backfill) => {
      await foldAll();
      expect(await marks()).toEqual(EVERY_MARK);

      await backfill.run();
      expect(await backfill.marks()).toEqual(EVERY_MARK);
      expect(await backfill.report()).toEqual([
        { report: { chargesMarked: 12, postEventsMarked: 2 } },
      ]);

      // Safe to run twice: the second run writes no activity.
      const versions = await backfill.versions();
      await backfill.run();
      expect(await backfill.versions()).toEqual(versions);
      expect(await backfill.marks()).toEqual(EVERY_MARK);
    });

    await foldAll();
    expect(await marks()).toEqual(EVERY_MARK);
    expect(await ledger()).toEqual(before);
  });

  it('backfills past one batch and corrects a stale mark', async () => {
    await video('video');
    await postEvent('post-1', 1);
    // Marked before a newer event arrived, then left behind by a delete.
    await postEvent('post-2', 2, { foldedIntoId: idOf('post-1') });
    await database().creditTransaction.createMany({
      data: Array.from({ length: 2500 }, (_, index) => ({
        amount: 1,
        category: CreditTransactionCategory.DEDUCT,
        createdAt: at(1),
        id: idOf(`tx-${index}`),
        metadata: { assetId: idOf('video') },
        organizationId: orgId,
      })),
    });
    await database().activity.createMany({
      data: Array.from({ length: 2500 }, (_, index) => ({
        action: ActivityKey.CREDITS_REMOVE,
        entityId: idOf(`tx-${index}`),
        entityModel: 'CreditTransaction',
        id: idOf(`tx-${index}`),
        organizationId: orgId,
        userId,
      })),
    });

    await withBackfill(async (backfill) => {
      await backfill.run();

      const { 'post-1': post, ...charges } = await backfill.marks();
      expect(post).toBe('post-2');
      expect(Object.keys(charges)).toHaveLength(2500);
      expect(new Set(Object.values(charges))).toEqual(new Set(['video-row']));
    });
  });

  it('folds a charge and a generation recorded at the same time', async () => {
    const names = Array.from({ length: 10 }, (_, index) => `race-${index}`);
    const write = (data: Prisma.ActivityUncheckedCreateInput) =>
      prisma.$transaction(async (transaction) => {
        const row = await transaction.activity.create({ data });
        await foldActivities(transaction, [row]);
      });
    for (const name of names) {
      await asset(name);
      await database().creditTransaction.create({
        data: {
          amount: 78,
          category: CreditTransactionCategory.DEDUCT,
          createdAt: at(1),
          id: idOf(`${name}-tx`),
          metadata: { assetId: idOf(name) },
          organizationId: orgId,
        },
      });
      await Promise.all([
        write({
          action: ActivityKey.VIDEO_COMPLETED,
          entityId: idOf(name),
          entityModel: 'Ingredient',
          id: idOf(`${name}-row`),
          organizationId: orgId,
        }),
        write({
          action: ActivityKey.CREDITS_REMOVE,
          entityId: idOf(`${name}-tx`),
          entityModel: 'CreditTransaction',
          id: idOf(`${name}-tx`),
          organizationId: orgId,
        }),
      ]);
    }

    expect(await marks()).toEqual(
      Object.fromEntries(names.map((name) => [`${name}-tx`, `${name}-row`])),
    );
  });

  it('hands the rows over when the one standing for them is deleted', async () => {
    const service = new ActivitiesService(prisma, createMockLogger());
    const remove = (id: string) =>
      runWithTenantContext({ organizationId: orgId }, () =>
        service.patch(idOf(id), { isDeleted: true }),
      );
    await video('video');
    await activity('video-rerun', idOf('video'), ActivityKey.VIDEO_COMPLETED, {
      createdAt: at(5),
    });
    await charge('video-tx', { metadata: { assetId: idOf('video') } });
    await postEvent('post-1', 1);
    await postEvent('post-2', 2);
    await postEvent('post-3', 3);
    await foldAll();
    expect(await marks()).toEqual({
      'post-1': 'post-3',
      'post-2': 'post-3',
      'video-tx': 'video-rerun',
    });

    await remove('video-rerun');
    await remove('post-3');
    expect(await marks()).toEqual({
      'post-1': 'post-2',
      'video-tx': 'video-row',
    });
  });

  it('hands the rows over when the one standing for them changes group', async () => {
    const service = new ActivitiesService(prisma, createMockLogger());
    await asset('elsewhere');
    await video('video');
    await activity('video-rerun', idOf('video'), ActivityKey.VIDEO_COMPLETED, {
      createdAt: at(5),
    });
    await charge('video-tx', { metadata: { assetId: idOf('video') } });
    await postEvent('post-1', 1);
    await postEvent('post-2', 2);
    await postEvent('post-3', 3);
    await foldAll();

    await runWithTenantContext({ organizationId: orgId }, async () => {
      await service.patch(idOf('video-rerun'), { entityId: idOf('elsewhere') });
      await service.patch(idOf('post-3'), { key: ActivityKey.POST_FAILED });
      await service.patch(idOf('post-1'), { key: ActivityKey.POST_FAILED });
    });

    expect(await marks()).toEqual({ 'video-tx': 'video-row' });
  });

  describe('when a write fails halfway', () => {
    const inOrg = <T>(work: () => Promise<T>) =>
      runWithTenantContext({ organizationId: orgId }, work);
    const writer = () => ({ organizationId: orgId, userId });
    const stored = (name: string) =>
      database().activity.findUniqueOrThrow({ where: { id: idOf(name) } });
    const isRead = async (name: string) =>
      (await stored(name)).data as { isRead?: boolean } | null;

    /** Makes the database refuse updates of one row that match `condition`. */
    async function whileRefusing(
      name: string,
      condition: string,
      work: () => Promise<void>,
    ) {
      const refusal = `refuse_${suffix.replaceAll('-', '')}`;
      await database().$executeRawUnsafe(
        `CREATE FUNCTION ${refusal}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused by test'; END $$`,
      );
      try {
        await database().$executeRawUnsafe(
          `CREATE TRIGGER ${refusal} BEFORE UPDATE ON activities FOR EACH ROW WHEN (OLD."id" = '${idOf(name)}' AND ${condition}) EXECUTE FUNCTION ${refusal}()`,
        );
        await work();
      } finally {
        await database().$executeRawUnsafe(
          `DROP FUNCTION ${refusal}() CASCADE`,
        );
      }
    }
    const READ = `NEW."data" @> '{"isRead": true}'`;
    const REGROUPED = `NEW."foldedIntoId" IS DISTINCT FROM OLD."foldedIntoId"`;

    /** A video generated twice, whose newest row stands for its charge. */
    async function rerunVideo() {
      await video('video');
      await activity(
        'video-rerun',
        idOf('video'),
        ActivityKey.VIDEO_COMPLETED,
        { createdAt: at(5) },
      );
      await charge('video-tx', { metadata: { assetId: idOf('video') } });
      await foldAll();
    }

    const markRead = (service: ActivitiesService): Promise<unknown> =>
      service.patch(idOf('video-rerun'), { isRead: true });
    const markListRead = (service: ActivitiesService): Promise<unknown> =>
      service.bulkUpdateScoped({
        ids: [idOf('video-rerun')],
        isRead: true,
        ...writer(),
      });
    const remove = (service: ActivitiesService): Promise<unknown> =>
      service.patch(idOf('video-rerun'), { isDeleted: true });
    const removeList = (service: ActivitiesService): Promise<unknown> =>
      service.bulkUpdateScoped({
        ids: [idOf('video-rerun')],
        isDeleted: true,
        ...writer(),
      });

    it.each([
      ['one row', markRead],
      ['a list', markListRead],
    ])(
      'leaves %s unread when its charge cannot be marked',
      async (_, write) => {
        const service = new ActivitiesService(prisma, createMockLogger());
        await rerunVideo();

        await whileRefusing('video-tx', READ, async () => {
          await expect(inOrg(() => write(service))).rejects.toThrow(/refused/);
        });
        expect((await isRead('video-rerun'))?.isRead).toBeUndefined();

        await inOrg(() => write(service));
        expect((await isRead('video-rerun'))?.isRead).toBe(true);
        expect((await isRead('video-tx'))?.isRead).toBe(true);
      },
    );

    it.each([
      ['one row', remove],
      ['a list', removeList],
    ])('keeps %s when its charge cannot be regrouped', async (_, write) => {
      const service = new ActivitiesService(prisma, createMockLogger());
      await rerunVideo();

      await whileRefusing('video-tx', REGROUPED, async () => {
        await expect(inOrg(() => write(service))).rejects.toThrow(/refused/);
      });
      expect((await stored('video-rerun')).isDeleted).toBe(false);
      expect(await marks()).toEqual({ 'video-tx': 'video-rerun' });

      await inOrg(() => write(service));
      expect((await stored('video-rerun')).isDeleted).toBe(true);
      expect(await marks()).toEqual({ 'video-tx': 'video-row' });
    });

    it('keeps the rows of every organization when one cannot be regrouped', async () => {
      const service = new ActivitiesService(prisma, createMockLogger());
      await rerunVideo();
      await postEvent('post-1', 1, { organizationId: otherOrgId });
      await postEvent('post-2', 2, { organizationId: otherOrgId });
      await foldAll();
      const removeBoth = () =>
        inOrg(() =>
          service.bulkUpdateScoped({
            ids: [idOf('video-rerun'), idOf('post-2')],
            isDeleted: true,
            ...writer(),
          }),
        );

      await whileRefusing('post-1', REGROUPED, async () => {
        await expect(removeBoth()).rejects.toThrow(/refused/);
      });
      expect(await marks()).toEqual({
        'post-1': 'post-2',
        'video-tx': 'video-rerun',
      });

      await removeBoth();
      expect(await marks()).toEqual({ 'video-tx': 'video-row' });
    });
  });

  it("leaves other brands' charges unread for a limited member", async () => {
    const service = new ActivitiesService(prisma, createMockLogger());
    await video('video');
    for (const name of ['own-tx', 'other-tx'])
      await charge(name, { metadata: { assetId: idOf('video') } });
    await database().brand.create({
      data: {
        id: idOf('af-brand-2'),
        label: idOf('af-brand-2'),
        organizationId: orgId,
        slug: idOf('af-brand-2'),
        userId,
      },
    });
    for (const [name, brand] of [
      ['video-row', brandId],
      ['own-tx', brandId],
      ['other-tx', idOf('af-brand-2')],
    ])
      await database().activity.update({
        data: { brandId: brand },
        where: { id: idOf(name) },
      });
    await foldAll();
    const before = await database().activity.findUnique({
      where: { id: idOf('other-tx') },
    });

    await runWithTenantContext({ organizationId: orgId }, () =>
      service.patch(idOf('video-row'), { isRead: true }, [], [brandId]),
    );

    const after = await database().activity.findMany({
      where: { id: { in: [idOf('own-tx'), idOf('other-tx')] } },
    });
    expect(after.find(({ id }) => id === idOf('own-tx'))?.data).toMatchObject({
      isRead: true,
    });
    expect(after.find(({ id }) => id === idOf('other-tx'))).toEqual(before);
  });

  it('lets a new event arrive while the one standing in is deleted', async () => {
    const service = new ActivitiesService(prisma, createMockLogger());
    for (let round = 0; round < 15; round += 1) {
      const post = idOf(`post-${round}`);
      const event = (name: string, minutes: number) => ({
        action: ActivityKey.POST_LIFECYCLE_TRANSITION,
        createdAt: at(minutes),
        entityId: post,
        entityModel: 'Post',
        id: idOf(`${name}-${round}`),
        organizationId: orgId,
        userId,
      });
      await database().activity.createMany({
        data: [event('first', 1), event('second', 2)],
      });
      await foldAll();

      await Promise.all([
        runWithTenantContext({ organizationId: orgId }, () =>
          service.patch(idOf(`second-${round}`), { isDeleted: true }),
        ),
        prisma.$transaction(async (transaction) => {
          const row = await transaction.activity.create({
            data: event('third', 3),
          });
          await foldActivities(transaction, [row]);
        }),
      ]);
      expect((await marks())[`first-${round}`]).toBe(`third-${round}`);
    }
  });

  it("refuses a mark that names another organization's row", async () => {
    await postEvent('post-1', 1);
    await postEvent('post-foreign', 2, { organizationId: otherOrgId });

    await expect(
      database().activity.update({
        data: { foldedIntoId: idOf('post-foreign') },
        where: { id: idOf('post-1') },
      }),
    ).rejects.toThrow(/foreign key/i);
  });
});
