import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { startOfReadWeek } from '@api/collections/outlier-library/outlier-library-weekly-read.constants';
import { OutlierBrandNicheService } from '@api/collections/outlier-library/services/outlier-brand-niche.service';
import { OutlierCreatorNicheService } from '@api/collections/outlier-library/services/outlier-creator-niche.service';
import { OutlierLibraryService } from '@api/collections/outlier-library/services/outlier-library.service';
import { OutlierReadClaimService } from '@api/collections/outlier-library/services/outlier-read-claim.service';
import { OutlierWeeklyReadService } from '@api/collections/outlier-library/services/outlier-weekly-read.service';
import { Platform } from '@genfeedai/contracts';
import type { OutlierLibraryPostInput } from '@genfeedai/contracts/interfaces';
import { PrismaClient } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
// Share CI's explicitly provisioned verification DB; isolate the fixture in its
// own schema built from the real migrations. Never use DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

const WEDNESDAY = new Date('2026-11-25T10:00:00.000Z');
const NEXT_TUESDAY = new Date('2026-12-01T10:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const LEASE_MS = 20 * 60 * 1000;

function posts(prefix: string, now: Date, winnerViews?: number) {
  const list: OutlierLibraryPostInput[] = Array.from(
    { length: 20 },
    (_, index) => ({
      externalId: `${prefix}-n${index}`,
      likes: 50,
      publishedAt: new Date(now.getTime() - (6 + index) * DAY_MS),
      url: `https://example.test/${prefix}-n${index}`,
      views: 1_000,
    }),
  );
  if (winnerViews) {
    list.push({
      externalId: `${prefix}-win`,
      likes: Math.round(winnerViews * 0.05),
      publishedAt: new Date(now.getTime() - 3 * DAY_MS),
      url: `https://example.test/${prefix}-win`,
      views: winnerViews,
    });
  }
  return list;
}

describe.skipIf(!connectionString)(
  'outlier library weekly read PostgreSQL (#11642)',
  () => {
    const schema = `outlier_read_${randomUUID().replaceAll('-', '')}`;
    let pool: Pool;
    let prisma: PrismaClient;
    let library: OutlierLibraryService;
    let claims: OutlierReadClaimService;
    const reads = new Map<string, () => OutlierLibraryPostInput[]>();
    const readCalls: string[] = [];
    const listBrandNiches = vi.fn<OutlierBrandNicheService['listNiches']>();
    const watchVideos = vi.fn();
    const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
    let weeklyRead: OutlierWeeklyReadService;
    let modelAnswer = 'none, creator';

    beforeEach(() => {
      listBrandNiches.mockReset().mockResolvedValue([]);
    });

    beforeAll(async () => {
      if (!connectionString) {
        throw new Error('Explicit disposable database required');
      }
      const url = new URL(connectionString);
      if (
        !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
        url.pathname !== '/billing_scope_test'
      ) {
        throw new Error('Disposable local database required');
      }
      pool = new Pool({ connectionString });
      await pool.query(`CREATE SCHEMA "${schema}"`);
      const client = await pool.connect();
      try {
        await client.query(`SET search_path TO "${schema}"`);
        for (const name of [
          '20261128000000_outlier_library_store',
          '20261128010000_outlier_library_weekly_read',
          '20261128020000_outlier_library_retention',
          '20261205200000_outlier_posts_rank_ratio',
          '20261205210000_outlier_creators_niche_source',
          '20261214110000_outlier_library_x_platform',
          '20261215100000_outlier_post_cover_link',
          '20261224190000_outlier_creator_posted_by',
          '20261228120000_outlier_video_analyses',
          '20261229230000_outlier_creator_avatar_copy',
        ]) {
          let sql = readFileSync(
            path.resolve(
              __dirname,
              `../../../../../../../packages/prisma/prisma/migrations/${name}/migration.sql`,
            ),
            'utf8',
          );
          if (name.endsWith('weekly_read')) {
            // platform_settings is not part of this fixture.
            sql = sql.slice(0, sql.indexOf('ALTER TABLE "platform_settings"'));
          }
          await client.query(sql);
        }
      } finally {
        client.release();
      }
      url.searchParams.set('options', `-c search_path=${schema}`);
      prisma = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url.toString() }, { schema }),
      });
      const db = asPrismaService(prisma);
      library = new OutlierLibraryService(db, {
        deleteFiles: async () => undefined,
        store: async () => undefined,
      } as never);
      claims = new OutlierReadClaimService(db);
      weeklyRead = new OutlierWeeklyReadService(
        claims,
        library,
        {
          canRead: async (platform: string) => platform === Platform.TIKTOK,
          read: async (creator: { handle: string }) => {
            readCalls.push(creator.handle);
            const read = reads.get(creator.handle);
            if (!read) throw new Error('scraper failed');
            return read();
          },
        } as never,
        {
          seedFromNicheList: async () => 0,
          seedFromTrendingVideos: async () => 0,
        } as never,
        new OutlierCreatorNicheService(
          db,
          {
            chatCompletion: async () => ({
              choices: [{ message: { content: modelAnswer } }],
            }),
          } as never,
          logger as never,
        ),
        { listNiches: listBrandNiches } as never,
        { run: watchVideos } as never,
        logger as never,
      );
    });

    afterAll(async () => {
      await prisma?.$disconnect();
      if (pool) {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await pool.end();
      }
    });

    async function track(handle: string): Promise<string> {
      return library.trackCreator({
        externalId: handle,
        handle,
        platform: Platform.TIKTOK,
      });
    }

    it('reads each tracked creator once a week, however often the job runs', async () => {
      await track('weekly-a');
      await track('weekly-b');
      reads.set('weekly-a', () => posts('weekly-a', WEDNESDAY));
      reads.set('weekly-b', () => posts('weekly-b', WEDNESDAY));
      readCalls.length = 0;

      const first = await weeklyRead.run(WEDNESDAY);
      const second = await weeklyRead.run(
        new Date(WEDNESDAY.getTime() + DAY_MS),
      );
      expect(first[0]).toMatchObject({ attempted: 2, read: 2 });
      expect(second[0]).toMatchObject({ attempted: 0, read: 0 });
      expect(readCalls.sort()).toEqual(['weekly-a', 'weekly-b']);

      const nextWeek = await weeklyRead.run(NEXT_TUESDAY);
      expect(nextWeek[0]).toMatchObject({ attempted: 2, read: 2 });
      expect(readCalls).toHaveLength(4);
    });

    it('hands the posts of a read to the video analysis, and a failure there loses no read', async () => {
      await track('watched');
      reads.set('watched', () => posts('watched', WEDNESDAY, 9_000));
      watchVideos.mockRejectedValueOnce(new Error('analysis is down'));

      const totals = await weeklyRead.run(WEDNESDAY);

      expect(totals[0]).toMatchObject({ attempted: 1, read: 1 });
      const [videos] = watchVideos.mock.lastCall ?? [];
      expect(videos).toContainEqual({
        platform: Platform.TIKTOK,
        post: expect.objectContaining({ externalId: 'watched-win' }),
      });
    });

    it('keeps the last good numbers when a later read comes back empty, and says so', async () => {
      const id = await track('empty-later');
      reads.set('empty-later', () => posts('empty-later', WEDNESDAY, 9_000));
      await weeklyRead.run(WEDNESDAY);
      const listed = await library.listOutliers(
        { platform: Platform.TIKTOK },
        NEXT_TUESDAY,
      );
      expect(
        listed.some((row) => row.creator.id === id && row.views === 9_000),
      ).toBe(true);

      reads.set('empty-later', () => []);
      logger.error.mockClear();
      await weeklyRead.run(NEXT_TUESDAY);

      const still = await library.listOutliers(
        { platform: Platform.TIKTOK },
        NEXT_TUESDAY,
      );
      expect(
        still.some((row) => row.creator.id === id && row.views === 9_000),
      ).toBe(true);
      const creator = await prisma.outlierCreator.findUniqueOrThrow({
        where: { id },
      });
      expect(creator.missedReads).toBe(1);
      expect(creator.lastReadAt?.getTime()).toBe(WEDNESDAY.getTime());
    });

    it('counts a failed read as a miss and still reads the others', async () => {
      const failing = await track('fails-once');
      const fine = await track('reads-fine');
      reads.delete('fails-once');
      reads.set('reads-fine', () => posts('reads-fine', NEXT_TUESDAY));

      const totals = await weeklyRead.run(
        new Date(NEXT_TUESDAY.getTime() + 8 * DAY_MS),
      );

      expect(totals[0]?.missed).toBeGreaterThanOrEqual(1);
      const failed = await prisma.outlierCreator.findUniqueOrThrow({
        where: { id: failing },
      });
      const succeeded = await prisma.outlierCreator.findUniqueOrThrow({
        where: { id: fine },
      });
      expect(failed.missedReads).toBe(1);
      expect(failed.readClaimId).toBeNull();
      expect(succeeded.missedReads).toBe(0);
      expect(succeeded.lastReadAt).not.toBeNull();
    });

    it('gives a niche to a creator already on the list who is not read that day', async () => {
      const day = new Date('2027-02-03T10:00:00.000Z');
      const id = await track('listed-before');
      await library.recordRead(
        id,
        posts('listed-before', day, 9_000).map((post) => ({
          ...post,
          caption: 'A drink for your next coffee run',
        })),
        day,
      );
      await prisma.outlierCreator.update({
        data: { lastReadAttemptAt: day },
        where: { id },
      });
      reads.set('listed-before', () => {
        throw new Error('must not be read again this week');
      });
      modelAnswer = 'food, brand';
      try {
        await weeklyRead.run(day);
      } finally {
        modelAnswer = 'none, creator';
      }

      const listed = await library.listOutliers(
        { niche: ['food'], postedBy: 'brand' },
        day,
      );
      expect(listed.map((post) => post.externalId)).toEqual([
        'listed-before-win',
      ]);
    });

    it('stops at the weekly budget and leaves the rest due, oldest first', async () => {
      const ids = [
        await track('cap-1'),
        await track('cap-2'),
        await track('cap-3'),
      ];
      const week = new Date('2027-01-13T10:00:00.000Z');
      await prisma.outlierCreator.updateMany({
        data: { lastReadAttemptAt: week },
        where: { id: { notIn: ids } },
      });
      const claim = (index: number) =>
        claims.claimNext(Platform.TIKTOK, {
          cap: 2,
          claimId: `claim-${index}`,
          leaseMs: LEASE_MS,
          now: week,
        });
      const first = await claim(0);
      const second = await claim(1);
      const third = await claim(2);
      const taken = [first?.id, second?.id];

      expect(third).toBeNull();
      expect(new Set(taken).size).toBe(2);
      const budget = await prisma.outlierReadBudget.findFirstOrThrow({
        where: { platform: Platform.TIKTOK, weekStart: startOfReadWeek(week) },
      });
      expect(budget.claimed).toBe(2);
      const left = await prisma.outlierCreator.findFirstOrThrow({
        where: { id: { in: ids.filter((id) => !taken.includes(id)) } },
      });
      expect(left.readClaimId).toBeNull();
      expect(left.lastReadAttemptAt).toBeNull();
    });

    it('spends the budget on the niches brands are in first, then on the rest', async () => {
      const week = new Date('2027-01-27T10:00:00.000Z');
      await prisma.outlierCreator.updateMany({
        data: { lastReadAttemptAt: week },
        where: { platform: Platform.TIKTOK },
      });
      for (const [handle, nicheTags] of [
        ['niche-none', []],
        ['niche-pets', ['pets']],
        ['niche-fitness', ['fitness']],
      ] as const) {
        const id = await library.trackCreator({
          externalId: handle,
          handle,
          nicheTags: [...nicheTags],
          platform: Platform.TIKTOK,
        });
        // The creator in a brand's niche was tried last, so age alone puts it last.
        await prisma.outlierCreator.update({
          data: {
            lastReadAttemptAt:
              handle === 'niche-fitness'
                ? new Date('2027-01-20T10:00:00.000Z')
                : null,
          },
          where: { id },
        });
        reads.set(handle, () => posts(handle, week));
      }
      listBrandNiches.mockResolvedValue(['fitness']);
      readCalls.length = 0;

      await weeklyRead.run(week);

      expect(readCalls[0]).toBe('niche-fitness');
      expect([...readCalls].sort()).toEqual([
        'niche-fitness',
        'niche-none',
        'niche-pets',
      ]);
    });

    it('still reads when the brand niches cannot be read', async () => {
      const week = new Date('2027-02-03T10:00:00.000Z');
      await prisma.outlierCreator.updateMany({
        data: { lastReadAttemptAt: week },
        where: { platform: Platform.TIKTOK },
      });
      await track('niches-down');
      reads.set('niches-down', () => posts('niches-down', week));
      listBrandNiches.mockRejectedValue(new Error('database is busy'));
      logger.warn.mockClear();
      readCalls.length = 0;

      await weeklyRead.run(week);

      expect(readCalls).toEqual(['niches-down']);
      expect(logger.warn).toHaveBeenCalledWith(
        'Outlier brand niches could not be read',
        { error: 'database is busy' },
      );
    });

    it('never gives a creator whose claim ran out to a second worker in the same week', async () => {
      const id = await track('lease-lapsed');
      const week = new Date('2027-02-10T10:00:00.000Z');
      await prisma.outlierCreator.updateMany({
        data: { lastReadAttemptAt: week },
        where: { id: { not: id } },
      });
      const first = await claims.claimNext(Platform.TIKTOK, {
        cap: 5,
        claimId: 'worker-1',
        leaseMs: LEASE_MS,
        now: week,
      });
      const after = await claims.claimNext(Platform.TIKTOK, {
        cap: 5,
        claimId: 'worker-2',
        leaseMs: LEASE_MS,
        now: new Date(week.getTime() + LEASE_MS + 1),
      });
      await prisma.outlierCreator.updateMany({
        data: { lastReadAttemptAt: new Date('2027-02-17T09:00:00.000Z') },
        where: { id: { not: id } },
      });
      const nextWeek = await claims.claimNext(Platform.TIKTOK, {
        cap: 5,
        claimId: 'worker-3',
        leaseMs: LEASE_MS,
        now: new Date('2027-02-17T10:00:00.000Z'),
      });

      expect(first?.id).toBe(id);
      expect(after).toBeNull();
      expect(nextWeek?.id).toBe(id);
      expect(await claims.complete(id, 'worker-1', { missed: false })).toBe(
        false,
      );
      expect(await claims.complete(id, 'worker-3', { missed: false })).toBe(
        true,
      );
    });

    it('gives the reserved unit back when no creator is due', async () => {
      const week = new Date('2027-03-10T10:00:00.000Z');
      await prisma.outlierCreator.updateMany({
        data: { lastReadAttemptAt: week },
        where: { platform: Platform.TIKTOK },
      });

      const none = await claims.claimNext(Platform.TIKTOK, {
        cap: 3,
        claimId: 'worker-1',
        leaseMs: LEASE_MS,
        now: week,
      });

      expect(none).toBeNull();
      const budget = await prisma.outlierReadBudget.findFirstOrThrow({
        where: { platform: Platform.TIKTOK, weekStart: startOfReadWeek(week) },
      });
      expect(budget.claimed).toBe(0);
    });

    it('never reads a creator who was removed, and a seed cannot bring them back', async () => {
      await track('asked-out');
      reads.set('asked-out', () => posts('asked-out', WEDNESDAY));
      await library.removeCreator({
        handle: 'Asked-Out',
        platform: Platform.TIKTOK,
      });
      await library.trackCreator({
        externalId: 'asked-out',
        handle: 'asked-out',
        platform: Platform.TIKTOK,
      });
      readCalls.length = 0;

      await weeklyRead.run(new Date('2027-03-10T10:00:00.000Z'));

      expect(readCalls).not.toContain('asked-out');
    });
  },
);
