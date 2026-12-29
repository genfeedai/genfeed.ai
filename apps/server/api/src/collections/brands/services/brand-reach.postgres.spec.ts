import { randomUUID } from 'node:crypto';
import { BrandReachService } from '@api/collections/brands/services/brand-reach.service';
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
// own schema. Never use DATABASE_URL or production configuration.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'BrandReachService against PostgreSQL',
  () => {
    const schema = `public_reach_${randomUUID().replaceAll('-', '')}`;
    let pool: Pool;
    let prisma: PrismaClient;
    let service: BrandReachService;

    function snapshot(row: {
      date: string;
      impressions?: number | null;
      isDeleted?: boolean;
      organizationId?: string;
      platform: string;
      postId: string;
      brandId?: string;
      views: number;
      likes?: number;
      comments?: number;
      shares?: number;
      saves?: number;
    }) {
      return pool.query(
        `INSERT INTO "${schema}"."post_analytics" ("id","postId","organizationId","brandId","platform","date","totalViews","totalLikes","totalComments","totalShares","totalSaves","impressions","isDeleted") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          randomUUID(),
          row.postId,
          row.organizationId ?? 'org-1',
          row.brandId ?? 'brand-1',
          row.platform,
          row.date,
          row.views,
          row.likes ?? 0,
          row.comments ?? 0,
          row.shares ?? 0,
          row.saves ?? 0,
          row.impressions ?? null,
          row.isDeleted ?? false,
        ],
      );
    }

    /** Which network each seeded credential belongs to. */
    const CREDENTIAL_PLATFORM: Record<string, string> = {
      'c-ig': 'INSTAGRAM',
      'c-yt': 'YOUTUBE',
      'c-x': 'TWITTER',
    };

    function audience(row: {
      brandId?: string;
      credentialId: string;
      date: string;
      followers?: number | null;
      isDeleted?: boolean;
      organizationId?: string;
      subscribers?: number | null;
    }) {
      return pool.query(
        `INSERT INTO "${schema}"."account_analytics_snapshots" ("id","credentialId","platform","organizationId","brandId","date","followers","subscribers","isDeleted") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          randomUUID(),
          row.credentialId,
          CREDENTIAL_PLATFORM[row.credentialId] ?? 'INSTAGRAM',
          row.organizationId ?? 'org-1',
          row.brandId ?? 'brand-1',
          row.date,
          row.followers ?? null,
          row.subscribers ?? null,
          row.isDeleted ?? false,
        ],
      );
    }

    beforeAll(async () => {
      if (!connectionString)
        throw new Error('Explicit disposable database required');
      const url = new URL(connectionString);
      if (
        !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
        !['/billing_scope_test', '/genfeed_6507_disposable'].includes(
          url.pathname,
        )
      )
        throw new Error('Disposable local database required');
      pool = new Pool({ connectionString });
      await pool.query(`CREATE SCHEMA "${schema}"`);
      await pool.query(
        `CREATE TABLE "${schema}"."posts" ("id" text PRIMARY KEY, "isDeleted" boolean NOT NULL DEFAULT false, "removedFromPlatformAt" timestamp(3))`,
      );
      await pool.query(
        `CREATE TABLE "${schema}"."post_analytics" ("id" text PRIMARY KEY, "postId" text NOT NULL, "organizationId" text NOT NULL, "brandId" text NOT NULL, "platform" text NOT NULL, "date" timestamp(3) NOT NULL, "totalViews" integer NOT NULL DEFAULT 0, "totalLikes" integer NOT NULL DEFAULT 0, "totalComments" integer NOT NULL DEFAULT 0, "totalShares" integer NOT NULL DEFAULT 0, "totalSaves" integer NOT NULL DEFAULT 0, "impressions" integer, "isDeleted" boolean NOT NULL DEFAULT false)`,
      );
      await pool.query(
        `CREATE TABLE "${schema}"."credentials" ("id" text PRIMARY KEY, "brandId" text, "isDeleted" boolean NOT NULL DEFAULT false, "isConnected" boolean NOT NULL DEFAULT false)`,
      );
      await pool.query(
        `CREATE TABLE "${schema}"."account_analytics_snapshots" ("id" text PRIMARY KEY, "credentialId" text NOT NULL, "platform" text NOT NULL, "organizationId" text NOT NULL, "brandId" text NOT NULL, "date" timestamp(3) NOT NULL, "followers" integer, "subscribers" integer, "isDeleted" boolean NOT NULL DEFAULT false)`,
      );
      await pool.query(
        `INSERT INTO "${schema}"."credentials" ("id","brandId","isDeleted","isConnected") VALUES ('c-ig','brand-1',false,true),('c-yt','brand-1',false,true),('c-x','brand-1',false,true),('c-off','brand-1',false,false),('c-gone','brand-1',true,true),('c-moved','brand-2',false,true)`,
      );
      await pool.query(
        `INSERT INTO "${schema}"."posts" ("id","isDeleted") VALUES ('p1',false),('p2',false),('p-gone',true)`,
      );
      await pool.query(
        `INSERT INTO "${schema}"."posts" ("id","removedFromPlatformAt") VALUES ('p-removed','2026-11-04')`,
      );
      url.searchParams.set('options', `-c search_path=${schema}`);
      prisma = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url.toString() }, { schema }),
      });
      service = new BrandReachService(asPrismaService(prisma));
    });

    afterAll(async () => {
      await prisma?.$disconnect();
      await pool?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool?.end();
    });

    it('answers nothing to show for a brand without analytics', async () => {
      expect(await service.findForBrand('brand-1', 'org-1')).toEqual({
        engagements: 0,
        followers: null,
        views: 0,
      });
    });

    it('counts each post and platform once, at its latest snapshot', async () => {
      // p1 on instagram grew over three days: only day 3 counts.
      await snapshot({
        date: '2026-11-01',
        platform: 'INSTAGRAM',
        postId: 'p1',
        views: 100,
        likes: 5,
        impressions: 400,
      });
      await snapshot({
        date: '2026-11-02',
        platform: 'INSTAGRAM',
        postId: 'p1',
        views: 250,
        likes: 9,
        impressions: 900,
      });
      await snapshot({
        date: '2026-11-03',
        platform: 'INSTAGRAM',
        postId: 'p1',
        views: 300,
        likes: 10,
        comments: 2,
        shares: 3,
        saves: 5,
        impressions: 1000,
      });
      // The same post cross-posted to tiktok adds its own total, which has no impressions to compare.
      await snapshot({
        date: '2026-11-03',
        platform: 'TIKTOK',
        postId: 'p1',
        views: 700,
        likes: 40,
      });
      // A second post.
      await snapshot({
        date: '2026-11-03',
        platform: 'INSTAGRAM',
        postId: 'p2',
        views: 50,
        likes: 1,
        impressions: 200,
      });

      expect(await service.findForBrand('brand-1', 'org-1')).toEqual({
        // 10+2+3+5 + 40 + 1
        engagements: 61,
        followers: null,
        // The larger of views and impressions per post and platform:
        // 1000 + 700 + 200.
        views: 1900,
      });
    });

    it('takes a post removed from its network out of the public totals only', async () => {
      const totals = await service.findAnalyticsForBrand('brand-1', 'org-1');
      const owner = await service.findForBrand('brand-1', 'org-1');
      await snapshot({
        date: '2026-11-03',
        platform: 'INSTAGRAM',
        postId: 'p-removed',
        views: 9999,
        likes: 999,
      });

      expect(await service.findAnalyticsForBrand('brand-1', 'org-1')).toEqual(
        totals,
      );
      expect(await service.findPublicForBrand('brand-1', 'org-1')).toEqual(
        totals.totals,
      );
      expect(await service.findForBrand('brand-1', 'org-1')).toEqual({
        engagements: (owner.engagements ?? 0) + 999,
        followers: null,
        views: (owner.views ?? 0) + 9999,
      });
      await pool.query(
        `DELETE FROM "${schema}"."post_analytics" WHERE "postId" = 'p-removed'`,
      );
    });

    it('leaves out deleted posts, deleted snapshots and other brands or organizations', async () => {
      await snapshot({
        date: '2026-11-03',
        platform: 'INSTAGRAM',
        postId: 'p-gone',
        views: 9999,
        likes: 999,
        impressions: 9999,
      });
      await snapshot({
        date: '2026-11-04',
        isDeleted: true,
        platform: 'INSTAGRAM',
        postId: 'p1',
        views: 77777,
      });
      await snapshot({
        brandId: 'brand-2',
        date: '2026-11-03',
        platform: 'INSTAGRAM',
        postId: 'p1',
        views: 5555,
      });
      await snapshot({
        date: '2026-11-03',
        organizationId: 'org-2',
        platform: 'INSTAGRAM',
        postId: 'p1',
        views: 4444,
      });

      expect(await service.findForBrand('brand-1', 'org-1')).toEqual({
        engagements: 61,
        followers: null,
        // The larger of views and impressions per post and platform:
        // 1000 + 700 + 200.
        views: 1900,
      });
    });

    /** One brand-1 audience of 1,250: Instagram 1,000 + X 200 + YouTube 50. */
    async function seedAudience() {
      // Instagram grew over three days: only day 3 counts.
      await audience({
        credentialId: 'c-ig',
        date: '2026-11-01',
        followers: 900,
      });
      await audience({
        credentialId: 'c-ig',
        date: '2026-11-03',
        followers: 1000,
      });
      // The newest snapshot has no count: the last known one still stands.
      await audience({
        credentialId: 'c-x',
        date: '2026-11-02',
        followers: 200,
      });
      await audience({ credentialId: 'c-x', date: '2026-11-03' });
      // YouTube reports subscribers instead of followers.
      await audience({
        credentialId: 'c-yt',
        date: '2026-11-03',
        subscribers: 50,
      });
    }

    beforeEach(async () => {
      await pool.query(`DELETE FROM "${schema}"."account_analytics_snapshots"`);
    });

    it('sums each connected account once, at its latest count', async () => {
      await seedAudience();

      expect(await service.findForBrand('brand-1', 'org-1')).toMatchObject({
        followers: 1250,
      });
    });

    it('leaves out disconnected and deleted accounts, reassigned credentials, deleted snapshots and other brands or organizations', async () => {
      await seedAudience();
      // A credential moved to brand-2 keeps its old brand-1 snapshots: they no longer count.
      await audience({
        credentialId: 'c-moved',
        date: '2026-11-03',
        followers: 6000,
      });
      await audience({
        credentialId: 'c-off',
        date: '2026-11-03',
        followers: 7000,
      });
      await audience({
        credentialId: 'c-gone',
        date: '2026-11-03',
        followers: 8000,
      });
      await audience({
        credentialId: 'c-ig',
        date: '2026-11-04',
        followers: 99999,
        isDeleted: true,
      });
      await audience({
        brandId: 'brand-2',
        credentialId: 'c-ig',
        date: '2026-11-05',
        followers: 5555,
      });
      await audience({
        credentialId: 'c-ig',
        date: '2026-11-05',
        followers: 4444,
        organizationId: 'org-2',
      });

      expect(await service.findForBrand('brand-1', 'org-1')).toMatchObject({
        followers: 1250,
      });
    });

    describe('findAnalyticsForBrand', () => {
      beforeEach(async () => {
        await pool.query(
          `DELETE FROM "${schema}"."account_analytics_snapshots"`,
        );
      });

      it('splits views, engagements, posts and audience by platform, most viewed first', async () => {
        await seedAudience();

        const analytics = await service.findAnalyticsForBrand(
          'brand-1',
          'org-1',
        );

        // The totals are the ones findForBrand answers.
        expect(analytics.totals).toEqual(
          await service.findForBrand('brand-1', 'org-1'),
        );
        // Instagram: p1 1000 (larger of 300 and 1000) + p2 200, 20 + 1 engagements.
        // TikTok: p1 700, 40 engagements. TikTok has no connected account here.
        expect(analytics.platforms).toEqual([
          {
            engagements: 21,
            followers: 1000,
            platform: 'instagram',
            posts: 2,
            views: 1200,
          },
          {
            engagements: 40,
            followers: null,
            platform: 'tiktok',
            posts: 1,
            views: 700,
          },
          {
            engagements: 0,
            followers: 200,
            platform: 'twitter',
            posts: 0,
            views: 0,
          },
          {
            engagements: 0,
            followers: 50,
            platform: 'youtube',
            posts: 0,
            views: 0,
          },
        ]);
      });
    });
  },
);
