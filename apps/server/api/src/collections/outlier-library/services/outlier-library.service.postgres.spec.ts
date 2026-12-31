import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { OUTLIER_NICHE_MODEL_DAILY_CAP } from '@api/collections/outlier-library/outlier-library-weekly-read.constants';
import { OutlierCreatorAvatarService } from '@api/collections/outlier-library/services/outlier-creator-avatar.service';
import {
  OutlierCreatorNicheService,
  readCreatorAnswer,
} from '@api/collections/outlier-library/services/outlier-creator-niche.service';
import { OutlierLibraryService } from '@api/collections/outlier-library/services/outlier-library.service';
import { Platform } from '@genfeedai/contracts';
import type { OutlierLibraryPostInput } from '@genfeedai/contracts/interfaces';
import { PrismaClient } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
// Share CI's explicitly provisioned verification DB; isolate the fixture in its
// own schema built from the real migration. Never use DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

const NOW = new Date('2026-11-28T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

function post(
  id: string,
  days: number,
  views: number,
  overrides: Partial<OutlierLibraryPostInput> = {},
): OutlierLibraryPostInput {
  return {
    externalId: id,
    // A normal post earns 5% of its views in likes.
    likes: Math.round(views * 0.05),
    publishedAt: daysAgo(days),
    url: `https://example.test/${id}`,
    views,
    ...overrides,
  };
}

function daysAfterNow(days: number): Date {
  return new Date(NOW.getTime() + days * DAY_MS);
}

/** Twenty ordinary posts of 1,000 views: the creator's typical post. */
function ordinaryPosts(prefix: string): OutlierLibraryPostInput[] {
  return Array.from({ length: 20 }, (_, index) =>
    post(`${prefix}-n${index}`, 6 + index, 1_000),
  );
}

function readMigration(name: string): string {
  return readFileSync(
    path.resolve(
      __dirname,
      `../../../../../../../packages/prisma/prisma/migrations/${name}/migration.sql`,
    ),
    'utf8',
  );
}

describe.skipIf(!connectionString)(
  'outlier library store PostgreSQL (#11641)',
  () => {
    const schema = `outlier_library_${randomUUID().replaceAll('-', '')}`;
    let pool: Pool;
    let prisma: PrismaClient;
    let service: OutlierLibraryService;
    const storedFiles = new Set<string>();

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
          const sql = readMigration(name);
          // platform_settings is not part of this fixture.
          const cut = sql.indexOf('ALTER TABLE "platform_settings"');
          await client.query(cut === -1 ? sql : sql.slice(0, cut));
        }
      } finally {
        client.release();
      }
      url.searchParams.set('options', `-c search_path=${schema}`);
      prisma = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url.toString() }, { schema }),
      });
      const db = asPrismaService(prisma);
      service = new OutlierLibraryService(
        db,
        new OutlierCreatorAvatarService(
          db,
          {
            deleteStoredObject: async (name: string) => {
              storedFiles.delete(name);
            },
            uploadToS3: async (name: string, type: string) => {
              const s3Key = `ingredients/${type}/${name}`;
              storedFiles.add(s3Key);
              return { publicUrl: `https://cdn.test/${s3Key}`, s3Key };
            },
          } as never,
          { warn: () => undefined } as never,
        ),
      );
    });

    async function runInSchema(sql: string): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query(`SET search_path TO "${schema}"`);
        await client.query(sql);
      } finally {
        client.release(true);
      }
    }

    afterAll(async () => {
      await prisma?.$disconnect();
      if (pool) {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await pool.end();
      }
    });

    it('keeps one creator row when two organizations ask for the same creator at once', async () => {
      const ids = await Promise.all(
        ['org-a', 'org-b'].map(() =>
          service.trackCreator({
            externalId: 'UC-shared',
            handle: 'shared',
            nicheTags: ['fitness'],
            platform: Platform.YOUTUBE,
          }),
        ),
      );
      await service.trackCreator({
        externalId: 'UC-shared',
        handle: 'shared',
        nicheTags: ['cooking'],
        platform: Platform.YOUTUBE,
      });

      expect(new Set(ids).size).toBe(1);
      const rows = await prisma.outlierCreator.findMany({
        where: { externalId: 'UC-shared', platform: Platform.YOUTUBE },
      });
      expect(rows).toHaveLength(1);
      expect([...rows[0].nicheTags].sort()).toEqual(['cooking', 'fitness']);
    });

    it('lists the outliers of two creators by multiple and leaves bought reach out', async () => {
      const first = await service.trackCreator({
        externalId: 'ig-first',
        handle: 'first',
        platform: Platform.INSTAGRAM,
      });
      const second = await service.trackCreator({
        externalId: 'tt-second',
        handle: 'second',
        platform: Platform.TIKTOK,
      });

      const firstRead = await service.recordRead(
        first,
        [
          ...ordinaryPosts('first'),
          post('first-big', 3, 12_000),
          post('first-mid', 4, 4_000),
          post('first-near', 5, 1_500),
          // Paid for: the platform says so.
          post('first-promoted', 3, 90_000, { isPromoted: true }),
          // Paid for, unflagged: 30,000 views with 20 likes.
          post('first-bought', 4, 30_000, { likes: 20 }),
        ],
        NOW,
      );
      const secondRead = await service.recordRead(
        second,
        [...ordinaryPosts('second'), post('second-win', 3, 7_000)],
        NOW,
      );

      expect(firstRead).toMatchObject({
        listedCount: 2,
        medianViews: 1_000,
        status: 'ready',
      });
      expect(secondRead.listedCount).toBe(1);

      const listed = await service.listOutliers({}, NOW);
      expect(
        listed.map((row) => [
          row.externalId,
          row.outlierRatio,
          row.outlierTier,
        ]),
      ).toEqual([
        ['first-big', 12, 'breakout'],
        ['second-win', 7, 'outlier'],
        ['first-mid', 4, 'outlier'],
      ]);
      expect(listed[0]).toMatchObject({
        countsReadAt: NOW,
        creator: { handle: 'first' },
        medianViews: 1_000,
        platform: Platform.INSTAGRAM,
        url: 'https://example.test/first-big',
        views: 12_000,
      });

      expect(
        (await service.listOutliers({ platform: Platform.TIKTOK }, NOW)).map(
          (row) => row.externalId,
        ),
      ).toEqual(['second-win']);
      expect(
        (await service.listOutliers({ tier: 'breakout' }, NOW)).map(
          (row) => row.externalId,
        ),
      ).toEqual(['first-big']);

      const secondPage = await service.listOutlierPage(
        { limit: 2, page: 2 },
        NOW,
      );
      expect(secondPage).toMatchObject({ limit: 2, page: 2, totalDocs: 3 });
      expect(secondPage.docs.map((row) => row.externalId)).toEqual([
        'first-mid',
      ]);
      expect(
        await service.listOutlierPage(
          {
            platform: Platform.TIKTOK,
            tier: 'outlier',
          },
          NOW,
        ),
      ).toMatchObject({ page: 1, totalDocs: 1 });
      const searched = await service.listOutlierPage({ search: 'SECOND' }, NOW);
      expect(searched.docs.map((row) => row.externalId)).toEqual([
        'second-win',
      ]);
      expect(searched.totalDocs).toBe(1);
    });

    it('lists X posts and judges bought reach there by the lower like rate of a text feed (#13149)', async () => {
      const id = await service.trackCreator({
        externalId: 'writer',
        handle: 'writer',
        platform: Platform.TWITTER,
      });
      const read = await service.recordRead(
        id,
        [
          ...ordinaryPosts('x'),
          // 0.3% of impressions liked: normal on X, bought on a video feed.
          post('x-win', 3, 10_000, { format: 'post', likes: 30 }),
          post('x-bought', 4, 30_000, { format: 'post', likes: 20 }),
        ],
        NOW,
      );

      expect(read).toMatchObject({ listedCount: 1, status: 'ready' });
      const listed = await service.listOutliers(
        { platform: Platform.TWITTER },
        NOW,
      );
      expect(listed.map((row) => row.externalId)).toEqual(['x-win']);
      await service.removeCreator({
        handle: 'writer',
        platform: Platform.TWITTER,
      });
    });

    it('lists only the recent post of a creator whose old post is a far bigger multiple (#12355)', async () => {
      const creator = await service.trackCreator({
        externalId: 'tt-old-hit',
        handle: 'oldhit',
        platform: Platform.TIKTOK,
      });
      await service.recordRead(
        creator,
        [
          // Ten ordinary posts: the old post is inside the baseline window.
          ...Array.from({ length: 10 }, (_, index) =>
            post(`old-n${index}`, 6 + index, 1_000),
          ),
          post('old-hit', 3 * 365, 5_000_000),
          post('old-recent', 10, 12_000),
          post('old-edge', 46, 9_000),
        ],
        NOW,
      );

      const listed = await service.listOutliers({ limit: 100 }, NOW);
      expect(
        listed
          .filter((row) => row.creator.id === creator)
          .map((row) => row.externalId),
      ).toEqual(['old-recent']);
      expect(
        (await service.listOutlierPage({ limit: 100 }, NOW)).docs.some(
          (row) => row.externalId === 'old-hit',
        ),
      ).toBe(false);
      // A listed post ages out of the list on its own, with no new read.
      expect(
        (await service.listOutliers({ limit: 100 }, daysAfterNow(30))).some(
          (row) => row.externalId === 'old-recent',
        ),
      ).toBe(true);
      expect(
        (await service.listOutliers({ limit: 100 }, daysAfterNow(40))).some(
          (row) => row.externalId === 'old-recent',
        ),
      ).toBe(false);
    });

    it('does not list the posts of a creator whose typical post is under the minimum views (#12355)', async () => {
      const tiny = await service.trackCreator({
        externalId: 'tt-tiny',
        handle: 'tiny',
        platform: Platform.TIKTOK,
      });
      await service.recordRead(
        tiny,
        [
          ...Array.from({ length: 20 }, (_, index) =>
            post(`tiny-n${index}`, 6 + index, 102),
          ),
          post('tiny-win', 3, 9_000),
        ],
        NOW,
      );
      const read = await prisma.outlierCreator.findUniqueOrThrow({
        where: { id: tiny },
      });
      expect(read.medianViews).toBe(102);

      expect(
        (await service.listOutliers({ limit: 100 }, NOW)).some(
          (row) => row.creator.id === tiny,
        ),
      ).toBe(false);
      expect(
        (await service.listOutlierPage({ limit: 100 }, NOW)).docs.some(
          (row) => row.creator.id === tiny,
        ),
      ).toBe(false);
    });

    it('stops listing a retained post once its creator’s typical post falls under the minimum (#12355)', async () => {
      const creator = await service.trackCreator({
        externalId: 'tt-fell',
        handle: 'fell',
        platform: Platform.TIKTOK,
      });
      await service.recordRead(
        creator,
        [
          ...Array.from({ length: 20 }, (_, index) =>
            post(`fell-n${index}`, 6 + index, 2_000),
          ),
          post('fell-win', 3, 40_000),
        ],
        NOW,
      );
      expect(
        (await service.listOutliers({ limit: 100 }, NOW)).some(
          (row) => row.externalId === 'fell-win',
        ),
      ).toBe(true);

      // The next read drops the audience and does not return the win: the
      // first miss keeps the stored post, with the median it was listed under.
      await service.recordRead(
        creator,
        Array.from({ length: 20 }, (_, index) =>
          post(`fell-m${index}`, 6 + index, 102),
        ),
        NOW,
      );
      const kept = await prisma.outlierPost.findFirstOrThrow({
        where: { externalId: 'fell-win' },
      });
      expect(kept).toMatchObject({ isDeleted: false, medianViews: 2_000 });
      expect(
        (await service.listOutliers({ limit: 100 }, NOW)).some(
          (row) => row.externalId === 'fell-win',
        ),
      ).toBe(false);
    });

    it('ranks by the multiple only up to the cap, then by views, and keeps the real multiple (#12355)', async () => {
      const small = await service.trackCreator({
        externalId: 'tt-rank-small',
        handle: 'ranksmall',
        platform: Platform.INSTAGRAM,
      });
      const large = await service.trackCreator({
        externalId: 'tt-rank-large',
        handle: 'ranklarge',
        platform: Platform.INSTAGRAM,
      });
      await service.recordRead(
        small,
        [...ordinaryPosts('rs'), post('rank-huge-multiple', 3, 500_000)],
        NOW,
      );
      await service.recordRead(
        large,
        [
          ...Array.from({ length: 20 }, (_, index) =>
            post(`rl-n${index}`, 6 + index, 20_000),
          ),
          post('rank-big-views', 3, 2_000_000),
          post('rank-lower', 3, 400_000),
        ],
        NOW,
      );

      const ranked = (await service.listOutliers({ limit: 100 }, NOW)).filter(
        (row) => row.creator.id === small || row.creator.id === large,
      );
      expect(ranked.map((row) => [row.externalId, row.outlierRatio])).toEqual([
        ['rank-big-views', 100],
        ['rank-huge-multiple', 500],
        ['rank-lower', 20],
      ]);
    });

    it('gives rows an older release wrote the rank the current writer stores, however often it runs (#12378)', async () => {
      const creatorId = await service.trackCreator({
        externalId: 'ig-reconcile',
        handle: 'reconcile',
        platform: Platform.INSTAGRAM,
      });
      await service.recordRead(
        creatorId,
        [
          ...ordinaryPosts('rc'),
          post('reconcile-capped', 3, 500_000),
          post('reconcile-never-ranked', 3, 60_000),
          post('reconcile-stale-high', 3, 40_000),
          post('reconcile-current', 3, 20_000),
        ],
        NOW,
      );
      const readRows = async () => ({
        order: (await service.listOutliers({ limit: 100 }, NOW))
          .filter((row) => row.creator.id === creatorId)
          .map((row) => row.externalId),
        ranks: await prisma.outlierPost.findMany({
          orderBy: { externalId: 'asc' },
          select: { externalId: true, rankRatio: true },
          where: { creatorId },
        }),
      });
      const written = await readRows();
      expect(written.order).toEqual([
        'reconcile-capped',
        'reconcile-never-ranked',
        'reconcile-stale-high',
        'reconcile-current',
      ]);

      // The older release inserts without a rank, or changes the ratio only.
      for (const [externalId, rankRatio] of [
        ['reconcile-capped', 12],
        ['reconcile-never-ranked', 0],
        ['reconcile-stale-high', 90],
      ] as const) {
        await prisma.outlierPost.updateMany({
          data: { rankRatio },
          where: { creatorId, externalId },
        });
      }
      expect((await readRows()).order).not.toEqual(written.order);

      const reconcile = readMigration(
        '20261219100000_reconcile_outlier_rank_ratio',
      );
      for (let run = 0; run < 2; run += 1) {
        await runInSchema(reconcile);
        expect(await readRows()).toEqual(written);
      }
    });

    it('filters the list by niche, post type, account size and who posts, and says which creators have no niche (#12356)', async () => {
      const dogs = await service.trackCreator({
        externalId: 'tt-dogs',
        followersCount: 4_000,
        handle: 'dogs',
        nicheTags: ['pets'],
        platform: Platform.TIKTOK,
        postedBy: 'creator',
      });
      const chef = await service.trackCreator({
        externalId: 'ig-chef',
        followersCount: 250_000,
        handle: 'chef',
        nicheTags: ['food'],
        platform: Platform.INSTAGRAM,
        postedBy: 'brand',
      });
      const unknown = await service.trackCreator({
        externalId: 'tt-unknown',
        followersCount: 2_000_000,
        handle: 'unknown',
        platform: Platform.TIKTOK,
      });
      await service.recordRead(
        dogs,
        [...ordinaryPosts('fd'), post('f-dog', 3, 8_000, { format: 'video' })],
        NOW,
      );
      await service.recordRead(
        chef,
        [...ordinaryPosts('fc'), post('f-chef', 3, 9_000, { format: 'reel' })],
        NOW,
      );
      await service.recordRead(
        unknown,
        [
          ...ordinaryPosts('fu'),
          post('f-unknown', 3, 7_000, { format: 'post' }),
        ],
        NOW,
      );
      const ids = async (query: Parameters<typeof service.listOutliers>[0]) =>
        (await service.listOutliers({ limit: 100, ...query }, NOW))
          .filter((row) => row.externalId.startsWith('f-'))
          .map((row) => row.externalId)
          .sort();

      expect(await ids({})).toEqual(['f-chef', 'f-dog', 'f-unknown']);
      expect(await ids({ niche: ['pets'] })).toEqual(['f-dog']);
      expect(await ids({ niche: ['pets', 'food'] })).toEqual([
        'f-chef',
        'f-dog',
      ]);
      expect(await ids({ type: ['reel', 'post'] })).toEqual([
        'f-chef',
        'f-unknown',
      ]);
      expect(await ids({ accountSize: ['nano'] })).toEqual(['f-dog']);
      expect(await ids({ accountSize: ['mid'] })).toEqual(['f-chef']);
      expect(await ids({ accountSize: ['macro', 'nano'] })).toEqual([
        'f-dog',
        'f-unknown',
      ]);
      expect(await ids({ postedBy: 'creator' })).toEqual(['f-dog']);
      expect(await ids({ postedBy: 'brand' })).toEqual(['f-chef']);
      expect(await ids({ niche: ['pets'], postedBy: 'brand' })).toEqual([]);
      expect(await ids({ accountSize: ['mid'], niche: ['pets'] })).toEqual([]);
      expect(
        (
          await service.listOutlierPage(
            { accountSize: ['nano'], limit: 100, niche: ['pets'] },
            NOW,
          )
        ).totalDocs,
      ).toBe(1);
      const listedDog = (
        await service.listOutliers({ niche: ['pets'] }, NOW)
      )[0];
      expect(listedDog.creator.nicheTags).toEqual(['pets']);

      const coverage = await service.countCreatorsWithoutNiche();
      expect(coverage.withoutNiche).toBeGreaterThanOrEqual(1);
      expect(coverage.withNiche).toBeGreaterThanOrEqual(2);
    });

    describe('creator niche (#12356)', () => {
      const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
      const chatCompletion = vi.fn();
      let niches: OutlierCreatorNicheService;

      beforeAll(() => {
        niches = new OutlierCreatorNicheService(
          asPrismaService(prisma),
          { chatCompletion } as never,
          logger as never,
        );
      });

      function nichePosts(
        hashtags: string[][],
        caption = 'Our morning with the puppy',
      ): OutlierLibraryPostInput[] {
        return hashtags.map((tags, index) =>
          post(`np-${index}`, 6 + index, 1_000, { caption, hashtags: tags }),
        );
      }

      async function creatorRow(id: string) {
        return prisma.outlierCreator.findUniqueOrThrow({ where: { id } });
      }

      it('takes the niche from the hashtags over the model’s, and never asks once a creator has one', async () => {
        chatCompletion.mockReset();
        chatCompletion.mockResolvedValue({
          choices: [{ message: { content: 'health, brand' } }],
        });
        const id = await service.trackCreator({
          externalId: 'n-rules',
          handle: 'nrules',
          platform: Platform.TIKTOK,
        });
        const gym = nichePosts([['gym', 'workout'], ['fitness'], ['viral']]);

        expect(await niches.assign(id, gym, NOW)).toBe('rules');
        expect(await creatorRow(id)).toMatchObject({
          nicheSource: 'rules',
          nicheTags: ['fitness'],
          postedBy: 'brand',
        });

        // The hashtags move on: the niche follows them with no second call.
        const dogs = nichePosts([['dog', 'puppy'], ['pets']]);
        expect(await niches.assign(id, dogs, daysAfterNow(7))).toBe('rules');
        expect(await creatorRow(id)).toMatchObject({
          nicheTags: ['pets'],
          postedBy: 'brand',
        });
        expect(chatCompletion).toHaveBeenCalledTimes(1);
      });

      it('keeps the hashtag niche when the model gives no answer', async () => {
        chatCompletion.mockReset();
        chatCompletion.mockRejectedValue(new Error('provider down'));
        const id = await service.trackCreator({
          externalId: 'n-rules-down',
          handle: 'nrulesdown',
          platform: Platform.TIKTOK,
        });
        const day = new Date('2027-01-05T10:00:00.000Z');

        expect(
          await niches.assign(
            id,
            nichePosts([['gym', 'workout', 'yoga']]),
            day,
          ),
        ).toBe('rules');
        expect(await creatorRow(id)).toMatchObject({
          nicheTags: ['fitness'],
          postedBy: null,
        });
      });

      it.each([
        ['cut off before its first word', null],
        ['cut off after the niche', 'gaming'],
      ])('never keeps an answer that was %s', async (label, content) => {
        chatCompletion.mockReset();
        chatCompletion.mockResolvedValue({
          choices: [{ message: { content } }],
        });
        const id = await service.trackCreator({
          externalId: `n-cut-${label}`,
          handle: 'ncut',
          platform: Platform.TIKTOK,
        });
        const day = new Date('2027-01-04T10:00:00.000Z');

        expect(await niches.assign(id, nichePosts([['fyp']]), day)).toBe(
          'none',
        );
        expect(await creatorRow(id)).toMatchObject({
          nicheSource: null,
          nicheTags: [],
        });
      });

      it('asks the model once for a creator the rules give nothing for, and never again', async () => {
        chatCompletion.mockReset();
        chatCompletion.mockResolvedValue({
          choices: [{ message: { content: ' Pets, brand. ' } }],
        });
        const id = await service.trackCreator({
          externalId: 'n-model',
          handle: 'nmodel',
          platform: Platform.TIKTOK,
        });
        const posts = nichePosts([['fyp'], ['viral'], ['foryou']]);

        expect(await niches.assign(id, posts, NOW)).toBe('model');
        expect(await niches.assign(id, posts, daysAfterNow(7))).toBe('model');
        expect(await niches.assign(id, posts, daysAfterNow(14))).toBe('model');

        expect(chatCompletion).toHaveBeenCalledTimes(1);
        expect(await creatorRow(id)).toMatchObject({
          nicheSource: 'model',
          nicheTags: ['pets'],
          postedBy: 'brand',
        });
        expect(logger.log).toHaveBeenCalledWith(
          'Outlier niche from model',
          expect.objectContaining({ creatorId: id, niche: 'pets' }),
        );
      });

      it('keeps "no niche" as the model’s answer for good', async () => {
        chatCompletion.mockReset();
        chatCompletion.mockResolvedValue({
          choices: [{ message: { content: 'none, creator' } }],
        });
        const id = await service.trackCreator({
          externalId: 'n-none',
          handle: 'nnone',
          platform: Platform.TIKTOK,
        });
        const posts = nichePosts([['fyp']]);

        await niches.assign(id, posts, NOW);
        await niches.assign(id, posts, daysAfterNow(7));

        expect(chatCompletion).toHaveBeenCalledTimes(1);
        expect(await creatorRow(id)).toMatchObject({
          nicheSource: 'model',
          nicheTags: [],
        });
      });

      it('never lets a model answer replace a hand-listed niche, and makes no call for it', async () => {
        chatCompletion.mockReset();
        const id = await service.trackCreator({
          externalId: 'n-seed',
          handle: 'nseed',
          nicheTags: ['finance'],
          platform: Platform.TIKTOK,
        });

        expect(
          await niches.assign(
            id,
            nichePosts([['gym', 'workout', 'fitness']]),
            NOW,
          ),
        ).toBe('seed');
        expect(chatCompletion).not.toHaveBeenCalled();
        expect(await creatorRow(id)).toMatchObject({
          nicheSource: 'seed',
          nicheTags: ['finance'],
        });
      });

      it('stops asking the model for the rest of the day once the daily cap is reached, and tries again the next day', async () => {
        chatCompletion.mockReset();
        chatCompletion.mockResolvedValue({
          choices: [{ message: { content: 'travel, creator' } }],
        });
        const day = new Date('2027-03-01T10:00:00.000Z');
        const next = new Date('2027-03-02T10:00:00.000Z');
        const ids: string[] = [];
        for (
          let index = 0;
          index < OUTLIER_NICHE_MODEL_DAILY_CAP + 2;
          index += 1
        ) {
          ids.push(
            await service.trackCreator({
              externalId: `n-cap-${index}`,
              handle: `ncap${index}`,
              platform: Platform.TIKTOK,
            }),
          );
        }
        const posts = nichePosts([['fyp']]);
        for (const id of ids) {
          await niches.assign(id, posts, day);
        }
        expect(chatCompletion).toHaveBeenCalledTimes(
          OUTLIER_NICHE_MODEL_DAILY_CAP,
        );

        const left = ids.slice(OUTLIER_NICHE_MODEL_DAILY_CAP);
        for (const id of left) {
          await niches.assign(id, posts, next);
        }
        expect(chatCompletion).toHaveBeenCalledTimes(
          OUTLIER_NICHE_MODEL_DAILY_CAP + left.length,
        );
      });

      it('counts failed calls against the daily cap', async () => {
        chatCompletion.mockReset();
        chatCompletion.mockRejectedValue(new Error('provider down'));
        const day = new Date('2027-03-15T10:00:00.000Z');
        for (
          let index = 0;
          index < OUTLIER_NICHE_MODEL_DAILY_CAP + 2;
          index += 1
        ) {
          const id = await service.trackCreator({
            externalId: `n-down-${index}`,
            handle: `ndown${index}`,
            platform: Platform.TIKTOK,
          });
          await niches.assign(id, nichePosts([['fyp']]), day);
        }
        expect(chatCompletion).toHaveBeenCalledTimes(
          OUTLIER_NICHE_MODEL_DAILY_CAP,
        );
      });

      it('keeps a failed call out of the cache so the next read tries again', async () => {
        chatCompletion.mockReset();
        chatCompletion.mockRejectedValueOnce(new Error('provider down'));
        chatCompletion.mockResolvedValueOnce({
          choices: [{ message: { content: 'gaming, creator' } }],
        });
        const id = await service.trackCreator({
          externalId: 'n-fail',
          handle: 'nfail',
          platform: Platform.TIKTOK,
        });
        const posts = nichePosts([['fyp']]);

        // A day no other test asks the model on: the daily cap counts per day.
        const day = new Date('2027-06-01T10:00:00.000Z');
        expect(await niches.assign(id, posts, day)).toBe('none');
        expect((await creatorRow(id)).nicheSource).toBeNull();
        expect(
          await niches.assign(id, posts, new Date(day.getTime() + 7 * DAY_MS)),
        ).toBe('model');
        expect(await creatorRow(id)).toMatchObject({ nicheTags: ['gaming'] });
      });

      it('reads only a full answer made of listed words', () => {
        expect(readCreatorAnswer('Fitness, Brand.')).toEqual({
          niche: 'fitness',
          postedBy: 'brand',
        });
        expect(readCreatorAnswer('none, creator')).toEqual({
          niche: null,
          postedBy: 'creator',
        });
        for (const answer of [
          'fitness',
          'none',
          'astrology, brand',
          'fitness, shop',
          'I think fitness, brand',
          '',
          undefined,
        ]) {
          expect(readCreatorAnswer(answer)).toBeNull();
        }
      });

      it('clears only the blank model answers older releases stored, so those creators are asked again', async () => {
        const rows = [
          { nicheSource: 'model', nicheTags: [] },
          { nicheSource: 'model', nicheTags: ['pets'] },
          { nicheSource: 'seed', nicheTags: ['ai'] },
        ];
        const ids: string[] = [];
        for (const [index, data] of rows.entries()) {
          const id = await service.trackCreator({
            externalId: `n-old-${index}`,
            handle: `nold${index}`,
            platform: Platform.TIKTOK,
          });
          await prisma.outlierCreator.update({
            data: { ...data, nicheCheckedAt: NOW },
            where: { id },
          });
          ids.push(id);
        }

        await runInSchema(
          readMigration('20261224190000_outlier_creator_posted_by'),
        );

        const after = await Promise.all(ids.map(creatorRow));
        expect(after.map((row) => row.nicheSource)).toEqual([
          null,
          'model',
          'seed',
        ]);
        expect(after.map((row) => row.nicheTags)).toEqual([
          [],
          ['pets'],
          ['ai'],
        ]);
        expect(after[0].nicheCheckedAt).toBeNull();
      });
    });

    it('names the listed creators still without a niche, with the tags in their stored captions', async () => {
      const day = new Date('2028-01-10T10:00:00.000Z');
      const at = (days: number) => new Date(day.getTime() - days * DAY_MS);
      const read = async (handle: string, nicheTags?: string[]) => {
        const id = await service.trackCreator({
          externalId: handle,
          handle,
          nicheTags,
          platform: Platform.TIKTOK,
        });
        await service.recordRead(
          id,
          [
            ...ordinaryPosts(handle).map((item, index) => ({
              ...item,
              publishedAt: at(6 + index),
            })),
            post(`${handle}-win`, 0, 9_000, {
              caption: `Match day #football #goal ${'x'.repeat(110)} #cutofftag`,
              publishedAt: at(3),
            }),
          ],
          day,
        );
        return id;
      };
      const plain = await read('sweep-plain');
      await read('sweep-tagged', ['pets']);
      const unlisted = await service.trackCreator({
        externalId: 'sweep-unlisted',
        handle: 'sweep-unlisted',
        platform: Platform.TIKTOK,
      });

      const found = await service.listCreatorsToNiche(20, day);

      expect(found.map((row) => row.id)).toEqual([plain]);
      expect(found[0].id).not.toBe(unlisted);
      expect(found[0].posts).toEqual([
        expect.objectContaining({
          externalId: 'sweep-plain-win',
          hashtags: ['football', 'goal'],
        }),
      ]);
    });

    it('drops a post from the list when a later read no longer ranks it', async () => {
      const creator = await service.trackCreator({
        externalId: 'tt-drop',
        handle: 'drop',
        platform: Platform.TIKTOK,
      });
      await service.recordRead(
        creator,
        [...ordinaryPosts('drop'), post('drop-win', 3, 5_000)],
        NOW,
      );
      const listedOf = async () =>
        (await service.listOutliers({ platform: Platform.TIKTOK }, NOW))
          .filter((row) => row.creator.id === creator)
          .map((row) => row.externalId);
      expect(await listedOf()).toEqual(['drop-win']);

      await service.recordRead(
        creator,
        [...ordinaryPosts('drop'), post('drop-win', 3, 1_100)],
        daysAgo(-1),
      );

      expect(await listedOf()).toEqual([]);
    });

    it('keeps the last good list when a read returns too few posts to know a typical one', async () => {
      const creator = await service.trackCreator({
        externalId: 'tt-thin',
        handle: 'thin',
        platform: Platform.TIKTOK,
      });
      await service.recordRead(
        creator,
        [...ordinaryPosts('thin'), post('thin-win', 3, 6_000)],
        NOW,
      );

      const thin = await service.recordRead(creator, [], daysAgo(-7));

      expect(thin).toMatchObject({
        listedCount: 1,
        status: 'insufficient_data',
      });
      expect(
        (await service.listOutliers({ platform: Platform.TIKTOK }, NOW)).map(
          (row) => row.externalId,
        ),
      ).toContain('thin-win');
      const row = await prisma.outlierCreator.findUniqueOrThrow({
        where: { id: creator },
      });
      expect(row.medianViews).toBe(1_000);
      expect(row.lastReadAt).toEqual(daysAgo(-7));
    });

    it('never lists or reads a creator who asked to be removed, and does not reactivate them', async () => {
      const creator = await service.trackCreator({
        externalId: 'tt-gone',
        handle: 'gone',
        platform: Platform.TIKTOK,
      });
      await service.recordRead(
        creator,
        [...ordinaryPosts('gone'), post('gone-win', 3, 9_000)],
        NOW,
      );
      await service.removeCreator({
        handle: 'gone',
        platform: Platform.TIKTOK,
      });

      const again = await service.trackCreator({
        externalId: 'tt-gone',
        handle: 'gone',
        platform: Platform.TIKTOK,
      });

      expect(again).toBe(creator);
      expect(
        (await service.listOutliers({}, NOW)).some(
          (row) => row.creator.id === creator,
        ),
      ).toBe(false);
      await expect(
        service.recordRead(creator, ordinaryPosts('gone'), NOW),
      ).rejects.toThrow('not tracked');
    });

    it('scrubs a removed creator to a block that holds no name, and blocks a creator never tracked', async () => {
      const creator = await service.trackCreator({
        displayName: 'Scrub Me',
        externalId: 'scrub-me',
        followersCount: 12_000,
        handle: 'Scrub_Me',
        platform: Platform.TIKTOK,
      });
      await service.recordRead(
        creator,
        [
          ...ordinaryPosts('scrub'),
          {
            ...post('scrub-win', 3, 9_000),
            authorAvatarUrl: 'https://platform.test/scrub.jpeg',
          },
        ],
        NOW,
      );
      const listed = (await service.listOutliers({}, NOW)).find(
        (item) => item.creator.id === creator,
      );
      expect(listed?.creator.avatarUrl).toContain('/social-avatars/');
      expect(storedFiles.size).toBe(1);

      await service.removeCreator({
        handle: '@scrub_me',
        platform: Platform.TIKTOK,
      });
      await service.removeCreator({
        handle: 'never-seen',
        platform: Platform.TIKTOK,
      });

      const row = await prisma.outlierCreator.findUniqueOrThrow({
        where: { id: creator },
      });
      expect(storedFiles.size).toBe(0);
      expect(row).toMatchObject({
        avatarStorageKey: null,
        avatarUrl: null,
        displayName: null,
        followersCount: null,
        handle: 'removed',
        isDeleted: true,
        status: 'removed',
      });
      expect(JSON.stringify(row).toLowerCase()).not.toContain('scrub');
      expect(
        await prisma.outlierPost.count({ where: { creatorId: creator } }),
      ).toBe(0);
      const blockedAgain = await service.trackCreator({
        externalId: 'never-seen',
        handle: 'Never-Seen',
        platform: Platform.TIKTOK,
      });
      const blocked = await prisma.outlierCreator.findUniqueOrThrow({
        where: { id: blockedAgain },
      });
      expect(blocked.status).toBe('removed');
      expect(
        await prisma.outlierCreator.count({
          where: { externalId: 'never-seen' },
        }),
      ).toBe(0);
    });

    it('keeps a post one read misses and drops it when two reads in a row miss it', async () => {
      const creator = await service.trackCreator({
        externalId: 'misses',
        handle: 'misses',
        platform: Platform.TIKTOK,
      });
      const withWin = [
        ...ordinaryPosts('misses'),
        post('misses-win', 3, 9_000),
      ];
      await service.recordRead(creator, withWin, NOW);
      const listed = async () =>
        (await service.listOutliers({ platform: Platform.TIKTOK }, NOW)).some(
          (row) => row.externalId === 'misses-win',
        );
      expect(await listed()).toBe(true);

      const without = ordinaryPosts('misses');
      await service.recordRead(creator, without, daysAgo(-7));
      expect(await listed()).toBe(true);
      await service.recordRead(creator, withWin, daysAgo(-14));
      expect(await listed()).toBe(true);

      await service.recordRead(creator, without, daysAgo(-21));
      await service.recordRead(creator, without, daysAgo(-28));
      expect(await listed()).toBe(false);
    });

    it('drops counts older than 30 days, hides a creator missed twice and deletes dropped posts for good', async () => {
      const stale = await service.trackCreator({
        externalId: 'retention-stale',
        handle: 'retention-stale',
        platform: Platform.TIKTOK,
      });
      const lost = await service.trackCreator({
        externalId: 'retention-lost',
        handle: 'retention-lost',
        platform: Platform.TIKTOK,
      });
      await service.recordRead(
        stale,
        [...ordinaryPosts('rs'), post('rs-win', 3, 9_000)],
        NOW,
      );
      await service.recordRead(
        lost,
        [...ordinaryPosts('rl'), post('rl-win', 3, 9_000)],
        daysAgo(-29),
      );
      await prisma.outlierCreator.update({
        data: { missedReads: 2 },
        where: { id: lost },
      });
      const listedIds = async () =>
        (await service.listOutliers({ platform: Platform.TIKTOK }, NOW)).map(
          (row) => row.externalId,
        );

      const first = await service.enforceRetention(daysAgo(-31));
      expect(first).toMatchObject({ hiddenCreators: 1 });
      expect(first.staleCounts).toBeGreaterThanOrEqual(1);
      expect(await listedIds()).not.toContain('rs-win');
      expect(await listedIds()).not.toContain('rl-win');
      const hidden = await prisma.outlierCreator.findUniqueOrThrow({
        where: { id: lost },
      });
      expect(hidden.status).toBe('unreadable');

      const later = await service.enforceRetention(daysAgo(-40));
      expect(first.deletedPosts + later.deletedPosts).toBeGreaterThanOrEqual(2);
      expect(
        await prisma.outlierPost.count({
          where: { externalId: { in: ['rs-win', 'rl-win'] } },
        }),
      ).toBe(0);
    });

    it('never lists a YouTube post or a post whose link is not http(s)', async () => {
      const youtube = await service.trackCreator({
        externalId: 'yt-hidden',
        handle: 'hidden',
        platform: Platform.YOUTUBE,
      });
      const tiktok = await service.trackCreator({
        externalId: 'tt-links',
        handle: 'links',
        platform: Platform.TIKTOK,
      });
      await expect(
        service.recordRead(
          youtube,
          [...ordinaryPosts('yth'), post('yth-win', 3, 20_000)],
          NOW,
        ),
      ).rejects.toThrow('Outlier baselines are not available');
      // A row stored before the gate stays hidden too.
      await prisma.outlierPost.create({
        data: {
          countsReadAt: NOW,
          creatorId: youtube,
          externalId: 'yth-stored',
          medianViews: 1_000,
          outlierRatio: 20,
          outlierTier: 'breakout',
          platform: Platform.YOUTUBE,
          publishedAt: daysAgo(3),
          rankRatio: 20,
          sampleSize: 20,
          url: 'https://www.youtube.com/watch?v=yth-stored',
          views: 20_000,
        },
      });
      await service.recordRead(
        tiktok,
        [
          ...ordinaryPosts('lnk'),
          post('lnk-ok', 3, 9_000),
          post('lnk-script', 3, 9_500, { url: 'javascript:alert(1)' }),
          post('lnk-bare', 3, 9_600, { url: 'not a url' }),
        ],
        NOW,
      );

      const listedOf = async (creatorId: string) =>
        (await service.listOutliers({ limit: 100 }, NOW))
          .filter((row) => row.creator.id === creatorId)
          .map((row) => row.externalId);
      expect(await listedOf(tiktok)).toEqual(['lnk-ok']);
      expect(await listedOf(youtube)).toEqual([]);
      expect(
        await service.listOutliers({ platform: Platform.YOUTUBE }, NOW),
      ).toEqual([]);
      expect(
        await service.listOutlierPage({ platform: Platform.YOUTUBE }, NOW),
      ).toMatchObject({ docs: [], totalDocs: 0 });
    });

    it('ranks the full niche before pagination and summarizes the same evidence on every page', async () => {
      for (const [handle, caption, age, multiple] of [
        ['opening-off', 'Why offer free help?', 0, 250],
        ['opening-old', 'Why use AI?', 23, 100],
        ['opening-new', 'What is AI?', 7, 4],
        ['opening-top', 'Which AI tools?', 1, 8],
        ['opening-expired', 'Why use AI?', 31, 40],
      ] as const) {
        const creator = await service.trackCreator({
          externalId: handle,
          handle,
          nicheTags: ['ai'],
          platform: Platform.TIKTOK,
        });
        const read = daysAgo(age);
        await service.recordRead(
          creator,
          [
            ...ordinaryPosts(handle).map((entry, index) => ({
              ...entry,
              publishedAt: daysAgo(age + 6 + index),
            })),
            post(handle, age + 3, multiple * 1_000, { caption }),
          ],
          read,
        );
      }
      const page = (number: number) =>
        service.listOutlierPage(
          {
            limit: 2,
            niche: ['ai'],
            page: number,
            search: 'opening-',
          },
          NOW,
        );
      const first = await page(1);
      const second = await page(2);
      expect(first.totalDocs).toBe(4);
      expect(first.docs.map((row) => row.externalId)).toEqual([
        'opening-top',
        'opening-new',
      ]);
      expect(second.docs).toMatchObject([
        { externalId: 'opening-old', nicheMatch: 'post' },
        { externalId: 'opening-off', nicheMatch: 'creator' },
      ]);
      expect(first.captionOpenings).toMatchObject({
        groups: [
          {
            creatorCount: 3,
            medianMultiple: 8,
            type: 'question',
            oldestCountsReadAt: daysAgo(23).toISOString(),
            newestCountsReadAt: daysAgo(1).toISOString(),
          },
        ],
        niche: 'ai',
      });
      expect(second.captionOpenings).toEqual(first.captionOpenings);
      const all = await service.listOutlierPage(
        { limit: 2, page: 2, search: 'opening-' },
        NOW,
      );
      expect(all.docs.map((row) => row.externalId)).toEqual([
        'opening-new',
        'opening-old',
      ]);
      expect(all.captionOpenings).toBeNull();
      const filtered = await service.listOutlierPage(
        {
          niche: ['ai'],
          search: 'opening-',
          tier: 'outlier',
        },
        NOW,
      );
      expect(filtered.captionOpenings?.groups).toEqual([]);
    });
  },
);
