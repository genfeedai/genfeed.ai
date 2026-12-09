import { randomUUID } from 'node:crypto';
import { BrokenVideoPurgeService } from '@api/services/video-retention/broken-video-purge.service';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { PrismaService } from '@libs/prisma/prisma.service';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: use an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-12-09T12:00:00.000Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * HOUR);

/**
 * Real Postgres: proves which videos the broken-video purge selects (a FAILED
 * generation past its age, a stored video whose file is gone), which it never
 * touches, that a dry run changes nothing, and that it stays inside one
 * organization.
 */
describe.skipIf(!connectionString)(
  'BrokenVideoPurgeService PostgreSQL end-to-end',
  () => {
    const db = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!db)
        throw new Error('BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL is required');
      return db;
    };

    const logger = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };
    const presentKeys = new Set<string>();
    const files = {
      storedObjectExists: vi.fn(async (key: string) => presentKeys.has(key)),
    };

    let purgePrisma: PrismaService;
    let service: BrokenVideoPurgeService;
    let suffix: string;
    let userId: string;
    let orgId: string;
    let otherOrgId: string;
    let brandId: string;

    beforeAll(() => {
      purgePrisma = new PrismaService({
        get: (key: string) =>
          ({ DATABASE_URL: connectionString, GENFEED_CLOUD: '1' })[
            key as 'DATABASE_URL' | 'GENFEED_CLOUD'
          ],
        mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
      } as never);
      service = new BrokenVideoPurgeService(
        purgePrisma,
        files as never,
        logger as never,
      );
    });

    const video = (
      name: string,
      org: string,
      status: IngredientStatus,
      ageHours: number,
      extra: Record<string, unknown> = {},
    ) =>
      database().ingredient.create({
        data: {
          category: IngredientCategory.VIDEO,
          createdAt: hoursAgo(ageHours),
          id: `bv-${name}-${suffix}`,
          organizationId: org,
          origin: IngredientOrigin.GENERATED,
          s3Key: `ingredients/videos/bv-${name}-${suffix}`,
          status,
          userId,
          ...extra,
        },
      });

    const isDeleted = async (name: string) =>
      (
        await database().ingredient.findUniqueOrThrow({
          select: { isDeleted: true },
          where: { id: `bv-${name}-${suffix}` },
        })
      ).isDeleted;

    const options = { dryRun: false, failedOlderThanHours: 24, limit: 100 };

    beforeEach(async () => {
      suffix = randomUUID();
      presentKeys.clear();
      files.storedObjectExists.mockClear();
      userId = `bv-user-${suffix}`;
      orgId = `bv-org-${suffix}`;
      otherOrgId = `bv-other-${suffix}`;
      brandId = `bv-brand-${suffix}`;
      await database().user.create({ data: { handle: userId, id: userId } });
      for (const id of [orgId, otherOrgId]) {
        await database().organization.create({
          data: { id, label: id, slug: id, userId },
        });
      }
      await database().brand.create({
        data: { id: brandId, label: 'b', organizationId: orgId, slug: brandId },
      });
    });

    afterEach(async () => {
      const orgs = { in: [orgId, otherOrgId] };
      await database().postIngredient.deleteMany({
        where: { organizationId: orgs },
      });
      await database().post.deleteMany({ where: { organizationId: orgs } });
      await database().ingredient.deleteMany({
        where: { organizationId: orgs },
      });
      await database().organizationSetting.deleteMany({
        where: { organizationId: orgs },
      });
      await database().brand.deleteMany({ where: { organizationId: orgs } });
      await database().organization.deleteMany({ where: { id: orgs } });
      await database().user.deleteMany({ where: { id: userId } });
    });

    afterAll(async () => {
      await db?.$disconnect();
      await purgePrisma?.$disconnect();
    });

    it('removes an old FAILED video and keeps a recent one', async () => {
      await video('failed-old', orgId, IngredientStatus.FAILED, 30);
      await video('failed-new', orgId, IngredientStatus.FAILED, 2);

      const result = await service.purge(orgId, options, NOW);

      expect(result).toMatchObject({ failed: 1, missingFile: 0, purged: 1 });
      expect(await isDeleted('failed-old')).toBe(true);
      expect(await isDeleted('failed-new')).toBe(false);
    });

    it('removes a stored video whose file is gone and keeps one that has it', async () => {
      await video('gone', orgId, IngredientStatus.GENERATED, 48);
      await video('here', orgId, IngredientStatus.GENERATED, 48);
      presentKeys.add(`ingredients/videos/bv-here-${suffix}`);

      const result = await service.purge(orgId, options, NOW);

      expect(result).toMatchObject({ failed: 0, missingFile: 1, purged: 1 });
      expect(await isDeleted('gone')).toBe(true);
      expect(await isDeleted('here')).toBe(false);
    });

    it('checks the saved key of an uploaded video edit, not a video key', async () => {
      await video('edit', orgId, IngredientStatus.UPLOADED, 48, {
        category: IngredientCategory.VIDEO_EDIT,
        origin: IngredientOrigin.UPLOADED,
        s3Key: `ingredients/video_edits/bv-edit-${suffix}`,
      });
      presentKeys.add(`ingredients/video_edits/bv-edit-${suffix}`);

      const result = await service.purge(orgId, options, NOW);

      expect(result.purged).toBe(0);
      expect(files.storedObjectExists).toHaveBeenCalledWith(
        `ingredients/video_edits/bv-edit-${suffix}`,
      );
      expect(await isDeleted('edit')).toBe(false);
    });

    it('leaves a FAILED video alone when it was retried after selection', async () => {
      await video('retried', orgId, IngredientStatus.FAILED, 30);
      await video('gone', orgId, IngredientStatus.GENERATED, 48);
      // The storage check runs after the FAILED candidates were selected.
      files.storedObjectExists.mockImplementationOnce(async () => {
        await database().ingredient.update({
          data: { status: IngredientStatus.PROCESSING },
          where: { id: `bv-retried-${suffix}` },
        });
        return false;
      });

      const result = await service.purge(orgId, options, NOW);

      expect(result.purged).toBe(1);
      expect(await isDeleted('retried')).toBe(false);
      expect(await isDeleted('gone')).toBe(true);
    });

    it('hands back a cursor when the scan stops early and resumes from it', async () => {
      await video('a', orgId, IngredientStatus.GENERATED, 48);
      await video('b', orgId, IngredientStatus.GENERATED, 48);
      const first = await service.purge(orgId, { ...options, limit: 1 }, NOW);

      expect(first.videos).toHaveLength(1);
      expect(first.nextAfterId).not.toBeNull();

      const second = await service.purge(
        orgId,
        { ...options, afterId: first.nextAfterId ?? undefined, limit: 1 },
        NOW,
      );

      expect(second.videos).toHaveLength(1);
      expect(second.videos[0]?.id).not.toBe(first.videos[0]?.id);
      expect(await isDeleted('a')).toBe(true);
      expect(await isDeleted('b')).toBe(true);
    });

    it('reports no cursor once the scan reached the end', async () => {
      await video('a', orgId, IngredientStatus.GENERATED, 48);
      presentKeys.add(`ingredients/videos/bv-a-${suffix}`);

      const result = await service.purge(orgId, options, NOW);

      expect(result.nextAfterId).toBeNull();
    });

    it('never checks storage for a video younger than a day', async () => {
      await video('young', orgId, IngredientStatus.GENERATED, 3);

      const result = await service.purge(orgId, options, NOW);

      expect(result.purged).toBe(0);
      expect(files.storedObjectExists).not.toHaveBeenCalled();
    });

    it('skips a video the retention sweep already expired', async () => {
      await video('expired', orgId, IngredientStatus.GENERATED, 400, {
        storageExpiredAt: hoursAgo(10),
      });

      const result = await service.purge(orgId, options, NOW);

      expect(result.purged).toBe(0);
      expect(await isDeleted('expired')).toBe(false);
    });

    it('keeps a broken-looking video that is scheduled or posted', async () => {
      const failed = await video(
        'failed-sched',
        orgId,
        IngredientStatus.FAILED,
        30,
      );
      await database().post.create({
        data: {
          brandId,
          description: 'p',
          entityIngredientId: failed.id,
          id: `bv-post-${suffix}`,
          organizationId: orgId,
          targetExecutionState: TargetExecutionState.SCHEDULED,
          userId,
        },
      });
      await video('posted', orgId, IngredientStatus.GENERATED, 48, {
        postedTo: ['instagram'],
      });

      const result = await service.purge(orgId, options, NOW);

      expect(result.purged).toBe(0);
      expect(await isDeleted('failed-sched')).toBe(false);
      expect(await isDeleted('posted')).toBe(false);
    });

    it('lists what it would remove on a dry run and changes nothing', async () => {
      await video('failed-old', orgId, IngredientStatus.FAILED, 30);

      const result = await service.purge(
        orgId,
        { ...options, dryRun: true },
        NOW,
      );

      expect(result).toMatchObject({ dryRun: true, failed: 1, purged: 0 });
      expect(result.videos).toEqual([
        { id: `bv-failed-old-${suffix}`, reason: 'failed' },
      ]);
      expect(await isDeleted('failed-old')).toBe(false);
    });

    it('stays inside the organization it is called for', async () => {
      await video('theirs', otherOrgId, IngredientStatus.FAILED, 30);
      await video('mine', orgId, IngredientStatus.FAILED, 30);

      await service.purge(orgId, options, NOW);

      expect(await isDeleted('mine')).toBe(true);
      expect(await isDeleted('theirs')).toBe(false);
    });

    it('purges a broken video of an organization exempt from retention', async () => {
      await database().organizationSetting.create({
        data: { isStorageRetentionExempt: true, organizationId: orgId },
      });
      await video('failed-old', orgId, IngredientStatus.FAILED, 30);

      const result = await service.purge(orgId, options, NOW);

      expect(result.purged).toBe(1);
    });

    it('removes at most `limit` videos', async () => {
      for (const name of ['a', 'b', 'c']) {
        await video(`f-${name}`, orgId, IngredientStatus.FAILED, 30);
      }

      const result = await service.purge(orgId, { ...options, limit: 2 }, NOW);

      expect(result.purged).toBe(2);
    });

    it('stops without deleting when the storage check errors', async () => {
      await video('gone', orgId, IngredientStatus.GENERATED, 48);
      files.storedObjectExists.mockRejectedValueOnce(new Error('files down'));

      await expect(service.purge(orgId, options, NOW)).rejects.toThrow(
        'files down',
      );
      expect(await isDeleted('gone')).toBe(false);
    });
  },
);
