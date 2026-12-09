import { randomUUID } from 'node:crypto';
import { TrashPurgeService } from '@api/services/trash-purge/trash-purge.service';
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

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-09T12:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

/**
 * Real Postgres: proves the `deletedAt` trigger stamps every way a row reaches
 * the Trash, and that the purge deletes the files of items trashed 30+ days ago
 * (every category, exempt organizations too), keeps newer and live items and
 * items a pending post needs, and retries after a failed delete.
 */
describe.skipIf(!connectionString)(
  'TrashPurgeService PostgreSQL end-to-end',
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
    const deletedKeys: string[] = [];
    const files = { deleteStoredObject: vi.fn() };

    let sweepPrisma: PrismaService;
    let suffix: string;
    let userId: string;
    let orgId: string;
    let brandId: string;
    let service: TrashPurgeService;

    beforeAll(() => {
      sweepPrisma = new PrismaService({
        get: (key: string) =>
          ({ DATABASE_URL: connectionString, GENFEED_CLOUD: '1' })[
            key as 'DATABASE_URL' | 'GENFEED_CLOUD'
          ],
        mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
      } as never);
      service = new TrashPurgeService(
        sweepPrisma,
        files as never,
        logger as never,
      );
    });

    const id = (name: string) => `tp-${name}-${suffix}`;

    const item = (
      name: string,
      trashedDaysAgo: number | null,
      extra: Record<string, unknown> = {},
    ) =>
      database().ingredient.create({
        data: {
          category: IngredientCategory.IMAGE,
          deletedAt: trashedDaysAgo === null ? null : daysAgo(trashedDaysAgo),
          id: id(name),
          isDeleted: trashedDaysAgo !== null,
          organizationId: orgId,
          origin: IngredientOrigin.GENERATED,
          s3Key: `ingredients/images/${id(name)}`,
          status: IngredientStatus.GENERATED,
          userId,
          ...extra,
        },
      });

    const row = (name: string) =>
      database().ingredient.findUniqueOrThrow({
        select: { deletedAt: true, isDeleted: true, storagePurgedAt: true },
        where: { id: id(name) },
      });

    const post = (
      name: string,
      state: TargetExecutionState,
      ingredientId: string,
    ) =>
      database().post.create({
        data: {
          brandId,
          description: name,
          id: id(`post-${name}`),
          ingredientLinks: { create: { ingredientId, position: 0 } },
          organizationId: orgId,
          targetExecutionState: state,
          userId,
        },
      });

    beforeEach(async () => {
      // The unit config unstubs env between tests.
      vi.stubEnv('GENFEED_CLOUD', '1');
      suffix = randomUUID();
      deletedKeys.length = 0;
      // The unit config resets mock implementations between tests.
      files.deleteStoredObject
        .mockReset()
        .mockImplementation(async (key: string) => {
          deletedKeys.push(key);
        });
      userId = `tp-user-${suffix}`;
      orgId = `tp-org-${suffix}`;
      brandId = `tp-brand-${suffix}`;

      await database().user.create({ data: { handle: userId, id: userId } });
      await database().organization.create({
        data: { id: orgId, label: orgId, slug: orgId, userId },
      });
      await database().brand.create({
        data: { id: brandId, label: 'b', organizationId: orgId, slug: brandId },
      });
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      await database().postIngredient.deleteMany({
        where: { organizationId: orgId },
      });
      await database().post.deleteMany({ where: { organizationId: orgId } });
      await database().ingredient.deleteMany({
        where: { organizationId: orgId },
      });
      await database().organizationSetting.deleteMany({
        where: { organizationId: orgId },
      });
      await database().brand.deleteMany({ where: { organizationId: orgId } });
      await database().organization.deleteMany({ where: { id: orgId } });
      await database().user.deleteMany({ where: { id: userId } });
    });

    afterAll(async () => {
      await db?.$disconnect();
      await sweepPrisma?.$disconnect();
    });

    describe('deletedAt trigger', () => {
      it('stamps the row when it moves to the Trash and clears it on leaving', async () => {
        await item('live', null);
        expect((await row('live')).deletedAt).toBeNull();

        await database().ingredient.update({
          data: { isDeleted: true },
          where: { id: id('live') },
        });
        const trashed = await row('live');
        expect(trashed.deletedAt).toBeInstanceOf(Date);
        expect(
          Math.abs(Date.now() - (trashed.deletedAt?.getTime() ?? 0)),
        ).toBeLessThan(60_000);

        await database().ingredient.update({
          data: { isDeleted: false },
          where: { id: id('live') },
        });
        expect((await row('live')).deletedAt).toBeNull();
      });

      it('stamps a bulk soft delete and keeps the date across other edits', async () => {
        await item('a', null);
        await item('b', null);
        await database().ingredient.updateMany({
          data: { isDeleted: true },
          where: { id: { in: [id('a'), id('b')] } },
        });
        const first = (await row('a')).deletedAt;
        expect(first).toBeInstanceOf(Date);

        await database().ingredient.update({
          data: { label: undefined, isFavorite: true },
          where: { id: id('a') },
        });
        expect((await row('a')).deletedAt).toEqual(first);
      });

      it('stamps a row inserted already deleted', async () => {
        await item('born', 0, { deletedAt: null });
        expect((await row('born')).deletedAt).toBeInstanceOf(Date);
      });
    });

    describe('sweep', () => {
      it('deletes the files of an item trashed 31 days ago and stamps the row', async () => {
        await item('old', 31, {
          thumbnailKey: `ingredients/thumbnails/own-${suffix}`,
        });

        const totals = await service.sweep(NOW);

        expect(deletedKeys.sort()).toEqual(
          [
            `ingredients/images/${id('old')}`,
            `ingredients/thumbnails/${id('old')}`,
            `ingredients/thumbnails/own-${suffix}`,
          ].sort(),
        );
        expect((await row('old')).storagePurgedAt).toEqual(NOW);
        expect(totals).toEqual({ failed: 0, purged: 1 });
      });

      it('keeps an item trashed 29 days ago and a live item of any age', async () => {
        await item('recent', 29);
        await item('live', null, { createdAt: daysAgo(900) });

        const totals = await service.sweep(NOW);

        expect(deletedKeys).toEqual([]);
        expect(totals).toEqual({ failed: 0, purged: 0 });
        expect((await row('recent')).storagePurgedAt).toBeNull();
      });

      it('purges every category, not only videos', async () => {
        await item('video', 40, {
          category: IngredientCategory.VIDEO,
          s3Key: `ingredients/videos/${id('video')}`,
        });
        await item('music', 40, {
          category: IngredientCategory.MUSIC,
          s3Key: `ingredients/musics/${id('music')}`,
        });

        const totals = await service.sweep(NOW);

        expect(totals.purged).toBe(2);
        expect(deletedKeys).toContain(`ingredients/videos/${id('video')}`);
        expect(deletedKeys).toContain(`ingredients/musics/${id('music')}`);
      });

      it('purges the trash of an organization exempt from video expiry', async () => {
        await database().organizationSetting.create({
          data: { isStorageRetentionExempt: true, organizationId: orgId },
        });
        await item('exempt', 45);
        await item('exempt-live', null, { createdAt: daysAgo(900) });

        const totals = await service.sweep(NOW);

        expect(totals.purged).toBe(1);
        expect((await row('exempt')).storagePurgedAt).toEqual(NOW);
        expect((await row('exempt-live')).storagePurgedAt).toBeNull();
      });

      it('keeps an item a scheduled, paused, publishing or failed post still needs', async () => {
        const states = [
          TargetExecutionState.SCHEDULED,
          TargetExecutionState.PAUSED,
          TargetExecutionState.PUBLISHING,
          TargetExecutionState.FAILED,
        ];
        for (const state of states) {
          await item(`needed-${state}`, 60);
          await post(`needed-${state}`, state, id(`needed-${state}`));
        }

        const totals = await service.sweep(NOW);

        expect(deletedKeys).toEqual([]);
        expect(totals.purged).toBe(0);
      });

      it('purges an item whose only post is published', async () => {
        await item('published', 60);
        await post(
          'published',
          TargetExecutionState.PUBLISHED,
          id('published'),
        );

        const totals = await service.sweep(NOW);

        expect(totals.purged).toBe(1);
      });

      it('never deletes a key outside the ingredients folder', async () => {
        await item('odd', 60, {
          s3Key: `assets/shared/${id('odd')}`,
          thumbnailKey: `../outside/${id('odd')}`,
        });

        await service.sweep(NOW);

        expect(deletedKeys.every((key) => key.startsWith('ingredients/'))).toBe(
          true,
        );
        expect(deletedKeys).toContain(`ingredients/images/${id('odd')}`);
      });

      it('gives the claim back when a delete fails, and retries on the next run', async () => {
        await item('flaky', 40);
        files.deleteStoredObject.mockRejectedValueOnce(new Error('files down'));

        const first = await service.sweep(NOW);

        expect(first).toEqual({ failed: 1, purged: 0 });
        expect((await row('flaky')).storagePurgedAt).toBeNull();

        const second = await service.sweep(NOW);

        expect(second).toEqual({ failed: 0, purged: 1 });
        expect((await row('flaky')).storagePurgedAt).toEqual(NOW);
      });

      it('does not purge an item twice', async () => {
        await item('once', 40);

        await service.sweep(NOW);
        deletedKeys.length = 0;
        const again = await service.sweep(NOW);

        expect(again.purged).toBe(0);
        expect(deletedKeys).toEqual([]);
      });

      it('leaves an item that left the Trash after the batch was listed', async () => {
        await item('rescued', 40);
        const ingredient = sweepPrisma.ingredient;
        const claim = ingredient.updateMany.bind(ingredient);
        ingredient.updateMany = (async (args: Parameters<typeof claim>[0]) => {
          await database().ingredient.update({
            data: { isDeleted: false },
            where: { id: id('rescued') },
          });
          return claim(args);
        }) as never;
        try {
          const totals = await service.sweep(NOW);
          expect(totals.purged).toBe(0);
        } finally {
          ingredient.updateMany = claim;
        }
        expect(deletedKeys).toEqual([]);
      });

      it('keeps every file on a deployment without organization billing', async () => {
        vi.stubEnv('GENFEED_CLOUD', '0');
        await item('selfhost', 60);

        await service.sweep(NOW);

        expect(deletedKeys).toEqual([]);
      });
    });
  },
);
