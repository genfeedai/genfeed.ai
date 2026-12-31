import { AccountAnalyticsService } from '@api/endpoints/analytics/account-analytics.service';
import { AnalyticsService } from '@api/endpoints/analytics/analytics.service';
import {
  analyticsAccountPeriodSeriesSql,
  analyticsAccountTopPostsSql,
  analyticsEntityCurrentSql,
  analyticsPeriodEngagementSql,
  analyticsPeriodGrowthSeriesSql,
  analyticsPeriodPlatformComparisonSql,
  analyticsPeriodSeriesSql,
  analyticsPeriodTotalsSql,
} from '@api/endpoints/analytics/analytics-period-sql';
import { AnalyticsMetric, CredentialPlatform } from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { Client } from 'pg';

vi.unmock('@genfeedai/prisma');

const connectionString = process.env.ENTITY_LEADERBOARD_TEST_DATABASE_URL;
if (
  connectionString &&
  !['localhost', '127.0.0.1'].includes(new URL(connectionString).hostname)
) {
  throw new Error('Analytics fixtures require a local disposable database');
}

describe.skipIf(!connectionString)('period measurements on PostgreSQL', () => {
  const client = new Client({ connectionString });
  const dates = {
    startDate: new Date('2026-01-02'),
    endDate: new Date('2026-01-04T23:59:59.999Z'),
  };
  const scope = {
    ...dates,
    brandFilter: Prisma.sql`AND "brandId" = ${'brand'}`,
    orgFilter: Prisma.sql`AND "organizationId" = ${'org'}`,
  };
  const account = {
    ...dates,
    organizationId: 'org',
    credentialId: 'account',
    limit: 20,
  };
  const run = async (query: Prisma.Sql) =>
    (await client.query(query.text, query.values)).rows;

  beforeAll(async () => {
    await client.connect();
    await client.query(`CREATE TEMP TABLE posts (
      id text PRIMARY KEY, "organizationId" text, "brandId" text, "credentialId" text,
      "externalId" text, "originalPostId" text, "parentId" text, source text DEFAULT 'native',
      platform text, label text, description text, url text, "publishedAt" timestamp,
      visibility text, "targetExecutionState" text DEFAULT 'published', "isAnalyticsEnabled" boolean DEFAULT true,
      "entityIngredientId" text, "isDeleted" boolean DEFAULT false
    ); CREATE TEMP TABLE brands (id text, "organizationId" text, label text, "isDeleted" boolean DEFAULT false);
    INSERT INTO brands VALUES ('brand','org','Brand',false);
    CREATE TEMP TABLE ingredients (id text, "organizationId" text, category text, "isDeleted" boolean DEFAULT false);
    CREATE TEMP TABLE post_analytics (
      "postId" text, platform text, date timestamp, "organizationId" text, "brandId" text,
      "totalViews" integer, "videoViews" integer, impressions integer,
      "metricAvailability" jsonb DEFAULT '{}', "totalLikes" integer DEFAULT 0,
      "totalComments" integer DEFAULT 0, "totalShares" integer DEFAULT 0,
      "totalSaves" integer DEFAULT 0, "isDeleted" boolean DEFAULT false
    );`);
  });
  afterAll(async () => {
    await client.end();
  });
  beforeEach(async () => {
    await client.query('TRUNCATE posts, post_analytics');
  });

  async function post(
    id: string,
    publishedAt = '2025-12-01',
    organizationId = 'org',
    credentialId = 'account',
  ) {
    await client.query(
      `INSERT INTO posts (id,"publishedAt","organizationId","brandId","credentialId",platform) VALUES ($1,$2,$3,'brand',$4,'twitter')`,
      [id, publishedAt, organizationId, credentialId],
    );
  }
  async function snapshot(
    id: string,
    day: number,
    views: number | null,
    impressions: number | null,
    organizationId = 'org',
  ) {
    await client.query(
      `INSERT INTO post_analytics ("postId",platform,date,"organizationId","brandId","totalViews",impressions,"metricAvailability") VALUES ($1,'TWITTER',$2,$3,'brand',$4,$5,$6)`,
      [
        id,
        `2026-01-0${day}`,
        organizationId,
        views ?? 0,
        impressions,
        JSON.stringify({ views: views === null ? 'unavailable' : 'observed' }),
      ],
    );
  }

  it('keeps impression deltas separate from video gaps in brand and account series', async () => {
    await post('video');
    await snapshot('video', 1, 50, 1000);
    await snapshot('video', 2, null, 1100);
    await snapshot('video', 3, 80, 1200);
    const brand = await run(analyticsPeriodSeriesSql(scope));
    const credential = await run(analyticsAccountPeriodSeriesSql(account));
    for (const series of [brand, credential]) {
      expect(
        series.map((row) => [
          row.day,
          row.views == null ? null : Number(row.views),
          Number(row.impressions),
        ]),
      ).toEqual([
        ['2026-01-02', null, 100],
        ['2026-01-03', 30, 100],
      ]);
    }
  });

  it('distinguishes observed zero, first measured count, and text impressions', async () => {
    await post('zero');
    await post('first');
    await post('text');
    await snapshot('zero', 1, 0, 1000);
    await snapshot('zero', 2, 0, 1100);
    await snapshot('zero', 3, 50, 1200);
    await snapshot('first', 1, null, 1000);
    await snapshot('first', 2, 50, 1100);
    await snapshot('first', 3, 80, 1200);
    await snapshot('text', 1, null, 1000);
    await snapshot('text', 2, null, 1100);
    await snapshot('text', 3, null, 1200);
    const series = await run(analyticsPeriodSeriesSql(scope));
    expect(
      series.map((row) => [Number(row.views), Number(row.impressions)]),
    ).toEqual([
      [0, 300],
      [80, 300],
    ]);
  });

  it('reconciles gains across totals, series and ranking with old posts and resets', async () => {
    await post('old');
    await post('reset');
    await post('new', '2026-01-02T12:00:00');
    await snapshot('old', 1, 100, 1000);
    await snapshot('old', 2, 110, 1100);
    await snapshot('reset', 1, 100, 1000);
    await snapshot('reset', 2, 10, 1100);
    await snapshot('reset', 3, 20, 1200);
    await snapshot('new', 2, 90, null);
    const [totals] = await run(analyticsPeriodTotalsSql(scope));
    const series = await run(analyticsAccountPeriodSeriesSql(account));
    const ranking = await run(analyticsAccountTopPostsSql(account));
    expect(Number(totals.total_views)).toBe(110);
    expect(Number(totals.total_posts)).toBe(1);
    expect(series.reduce((sum, row) => sum + Number(row.views), 0)).toBe(110);
    expect(ranking.reduce((sum, row) => sum + Number(row.views), 0)).toBe(110);
    expect(ranking.map((row) => [row.post_id, Number(row.views)])).toEqual([
      ['new', 90],
      ['old', 10],
      ['reset', 10],
    ]);
  });

  it('excludes other organizations and credentials and leaves missing old baselines unavailable', async () => {
    await post('missing');
    await snapshot('missing', 2, 500, null);
    await post('foreign', '2026-01-02', 'other');
    await snapshot('foreign', 2, 900, null, 'other');
    await post('second', '2026-01-02', 'org', 'second-account');
    await snapshot('second', 2, 20, null);
    const ranking = await run(analyticsAccountTopPostsSql(account));
    expect(ranking.map((row) => [row.post_id, row.views])).toEqual([
      ['missing', null],
    ]);
    const [totals] = await run(analyticsPeriodTotalsSql(scope));
    expect(Number(totals.total_views)).toBe(20);
    expect(Number(totals.covered_destinations)).toBe(2);
    expect(Number(totals.view_destinations)).toBe(1);
  });
  it('counts one original, two destinations and partial coverage without duplicate imports', async () => {
    await post('original', '2026-01-02');
    await post('delivery', '2026-01-02', 'org', 'second-account');
    await post('import', '2026-01-02');
    await client.query(`UPDATE posts SET "externalId" = 'same-provider-id' WHERE id IN ('original','import');
      UPDATE posts SET source = 'extension' WHERE id = 'import';
      UPDATE posts SET "originalPostId" = 'original' WHERE id = 'delivery'`);
    await snapshot('original', 2, 120, 800);
    await snapshot('import', 2, 120, 800);
    let [totals] = await run(analyticsPeriodTotalsSql(scope));
    expect(Number(totals.total_posts)).toBe(1);
    expect(Number(totals.published_destinations)).toBe(2);
    expect(Number(totals.eligible_destinations)).toBe(2);
    expect(Number(totals.view_destinations)).toBe(1);
    expect(Number(totals.total_views)).toBe(120);
    await snapshot('delivery', 2, 90, null);
    [totals] = await run(analyticsPeriodTotalsSql(scope));
    expect(Number(totals.total_views)).toBe(210);
    expect(Number(totals.view_destinations)).toBe(2);
    const ranking = await run(analyticsAccountTopPostsSql(account));
    expect(ranking.map((row) => row.post_id)).toEqual(['original']);
  });

  function analyticsService() {
    const prisma = {
      $queryRaw: async (
        first: Prisma.Sql | TemplateStringsArray,
        ...values: unknown[]
      ) => {
        const query = Array.isArray(first)
          ? Prisma.sql(first as TemplateStringsArray, ...values)
          : (first as Prisma.Sql);
        return run(query);
      },
    };
    const logger = {
      log: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      warn: vi.fn(),
    };
    return new AnalyticsService(prisma as never, {} as never, logger as never);
  }

  it('matches Top Content gains at the 5,000-post export limit and leaves unmeasured posts blank', async () => {
    await client.query(`INSERT INTO posts (id,"publishedAt","organizationId","brandId",platform)
      SELECT 'export-' || n, '2026-01-02'::timestamp, 'org', 'brand', 'twitter' FROM generate_series(1,5000) n;
      INSERT INTO post_analytics ("postId", platform, date, "organizationId", "brandId", "totalViews")
      SELECT 'export-' || n, 'TWITTER', '2026-01-03'::timestamp, 'org', 'brand', n FROM generate_series(1,4999) n;
      INSERT INTO post_analytics ("postId", platform, date, "organizationId", "brandId", "totalViews")
      VALUES ('export-1', 'INSTAGRAM', '2026-01-03', 'org', 'brand', 500);
      ANALYZE posts; ANALYZE post_analytics;`);
    const service = analyticsService();
    const destinations = new Map<string, string>();
    for (let i = 1; i <= 5000; i++) destinations.set(`export-${i}`, 'TWITTER');
    const gains = await service.getPostPeriodGains({
      ...dates,
      organizationId: 'org',
      destinations,
    });

    expect(gains.size).toBe(4999);
    expect(gains.get('export-1')?.views).toBe(1);
    expect(gains.has('export-5000')).toBe(false);
    const top = await service.getTopContent(
      '2026-01-02',
      '2026-01-04',
      1,
      AnalyticsMetric.VIEWS,
      'brand',
      CredentialPlatform.TWITTER,
      'org',
    );
    expect(top[0]).toMatchObject({
      postId: 'export-4999',
      totalViews: gains.get('export-4999')?.views,
    });
  });

  it('counts only measured posts owned by the snapshot tenant as hook evidence', async () => {
    for (const id of ['measured', 'zero', 'missing', 'foreign', 'deleted']) {
      await post(id);
    }
    await post('other-org', '2025-12-01', 'other');
    await client.query(`UPDATE posts SET description = 'Why now?';
      UPDATE posts SET "brandId" = 'other' WHERE id = 'foreign';
      UPDATE posts SET "isDeleted" = true WHERE id = 'deleted';`);
    await snapshot('measured', 2, 10, null);
    await snapshot('measured', 3, 60, null);
    await snapshot('zero', 3, 0, null);
    for (const id of ['foreign', 'other-org', 'deleted']) {
      await snapshot(id, 3, 900, null);
    }

    const { analysis, videos } = await analyticsService().getViralHooks(
      '2026-01-02',
      '2026-01-04',
      'brand',
      'org',
    );
    expect(videos.map(({ id }) => id).sort()).toEqual(['measured', 'zero']);
    expect(analysis.hookEffectiveness).toEqual([
      { hook: 'why now?', postCount: 2, avgViews: 30, avgEngagement: 0 },
    ]);
    expect(analysis.topPlatforms).toMatchObject([
      { postCount: 2, totalViews: 60 },
    ]);
  });

  it('rates X posts by impressions everywhere and gives YouTube no rate', async () => {
    for (const id of ['x-video', 'x-text', 'youtube']) {
      await post(id, '2026-01-02');
    }
    await snapshot('x-video', 2, 12, 80);
    await snapshot('x-text', 2, null, 20);
    await snapshot('youtube', 2, 100, 900);
    await client.query(`UPDATE posts SET platform = 'youtube' WHERE id = 'youtube';
      UPDATE post_analytics SET platform = 'YOUTUBE' WHERE "postId" = 'youtube';
      UPDATE post_analytics SET "totalLikes" = CASE "postId"
        WHEN 'x-video' THEN 4 WHEN 'x-text' THEN 4 ELSE 10 END`);
    const service = analyticsService();
    const rates = (rows: Record<string, unknown>[], key: string) =>
      Object.fromEntries(
        rows.map((row) => [
          row[key],
          Number(row.engagement_rate ?? row.avg_engagement_rate),
        ]),
      );
    const expected = { 'x-text': 20, 'x-video': 5, youtube: 0 };

    expect(
      rates(await run(analyticsAccountTopPostsSql(account)), 'post_id'),
    ).toEqual(expected);
    const top = await service.getTopContent(
      '2026-01-02',
      '2026-01-04',
      20,
      AnalyticsMetric.VIEWS,
      'brand',
      undefined,
      'org',
    );
    const topPosts = top as { engagementRate: number; postId: string }[];
    expect(
      Object.fromEntries(
        topPosts.map((row) => [row.postId, row.engagementRate]),
      ),
    ).toEqual(expected);
    expect(
      rates(await run(analyticsPeriodPlatformComparisonSql(scope)), 'platform'),
    ).toEqual({ TWITTER: 8, YOUTUBE: 0 });
    const [brand] = await run(
      analyticsEntityCurrentSql({
        ...dates,
        column: Prisma.sql`"brandId"`,
        entityIds: ['brand'],
        includePlatforms: false,
      }),
    );
    expect(Number(brand.avg_engagement_rate)).toBe(8);
    const [totals] = await run(analyticsPeriodTotalsSql(scope));
    expect(Number(totals.rate_exposures)).toBe(100);
    expect(Number(totals.total_views)).toBe(112);
  });

  it('counts matches beyond fifty without ranking other brands for a limited member', async () => {
    await client.query(`INSERT INTO posts (id,"publishedAt","organizationId","brandId",platform,label)
      SELECT 'candidate-' || n, '2026-01-02'::timestamp, 'org', 'brand', 'twitter', CASE WHEN n > 50 THEN '<b>Launch_100%</b>' ELSE 'LaunchX1000' END FROM generate_series(1,52) n;
      INSERT INTO post_analytics ("postId", platform, date, "organizationId","brandId","totalViews")
      SELECT 'candidate-' || n, 'TWITTER', '2026-01-02', 'org','brand',100-n FROM generate_series(1,51) n;
      INSERT INTO brands VALUES ('outside','org','Private',false);
      INSERT INTO posts(id,"publishedAt","organizationId","brandId",platform,label) VALUES ('other','2026-01-02','org','outside','twitter','Launch_100%'),('unmeasured','2026-01-02','org','outside','twitter','Launch_100%');
      INSERT INTO post_analytics ("postId",platform,date,"organizationId","brandId","totalViews") VALUES ('other','TWITTER','2026-01-02','org','outside',999);`);
    const service = analyticsService();
    const read = (page: number) =>
      runWithBrandLimit(['brand'], () =>
        service.getTopContent(
          '2026-01-02',
          '2026-01-04',
          1,
          AnalyticsMetric.VIEWS,
          undefined,
          undefined,
          'org',
          undefined,
          { page, search: 'launch_100%' },
        ),
      );
    expect(await read(1)).toEqual([
      expect.objectContaining({
        postId: 'candidate-51',
        matchCount: 2,
        rank: 51,
      }),
    ]);
    expect(await read(2)).toEqual([
      expect.objectContaining({
        postId: 'candidate-52',
        matchCount: 2,
        rank: 52,
      }),
    ]);
  });
  it('executes the real ranked-post endpoint query with the same account and date scope', async () => {
    await post('old');
    await post('other', '2026-01-02', 'org', 'second-account');
    await snapshot('old', 1, 100, 1000);
    await snapshot('old', 2, 110, 1100);
    await snapshot('other', 2, 900, null);
    const service = analyticsService();
    const result = await service.getTopContent(
      '2026-01-02',
      '2026-01-04',
      20,
      AnalyticsMetric.VIEWS,
      'brand',
      CredentialPlatform.TWITTER,
      'org',
      undefined,
      { credentialId: 'account' },
    );
    expect(result).toEqual([
      expect.objectContaining({
        postId: 'old',
        totalViews: 10,
        totalImpressions: 100,
        measurementBasis: 'period-gain',
      }),
    ]);
    const unknownAccount = await service.getTopContent(
      '2026-01-02',
      '2026-01-04',
      20,
      AnalyticsMetric.VIEWS,
      'brand',
      CredentialPlatform.TWITTER,
      'org',
      undefined,
      { credentialId: 'missing-account' },
    );
    expect(unknownAccount).toEqual([]);
  });
  it('resolves a focused variant to all scoped destinations before ranking and excludes foreign selections', async () => {
    await post('original', '2026-01-02');
    await post('variant', '2026-01-02', 'org', 'second-account');
    await client.query(
      `UPDATE posts SET "originalPostId" = 'original' WHERE id = 'variant'`,
    );
    await post('stale', '2025-12-01', 'org', 'third-account');
    await client.query(
      `UPDATE posts SET "originalPostId" = 'original' WHERE id = 'stale'`,
    );
    await snapshot('original', 2, 20, 200);
    await snapshot('variant', 2, 30, 300);
    await post('foreign', '2026-01-02', 'other');
    await snapshot('foreign', 2, 900, null, 'other');
    await client.query(`INSERT INTO posts (id,"publishedAt","organizationId","brandId","credentialId",platform)
      SELECT 'rank-' || n, '2026-01-02'::timestamp, 'org', 'brand', 'account', 'twitter' FROM generate_series(1,60) n;
      INSERT INTO post_analytics ("postId", platform, date, "organizationId", "brandId", "totalViews", "metricAvailability")
      SELECT 'rank-' || n, 'TWITTER', '2026-01-02'::timestamp, 'org', 'brand', 1000+n, '{"views":"observed"}'::jsonb FROM generate_series(1,60) n;`);
    const prisma = {
      $queryRaw: async (
        first: Prisma.Sql | TemplateStringsArray,
        ...values: unknown[]
      ) =>
        run(
          Array.isArray(first)
            ? Prisma.sql(first as TemplateStringsArray, ...values)
            : (first as Prisma.Sql),
        ),
      organization: { count: async () => 1 },
      brand: { count: async () => 1 },
    };
    const logger = {
      log: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      warn: vi.fn(),
    };
    const service = new AnalyticsService(
      prisma as never,
      {} as never,
      logger as never,
    );
    const top = await service.getTopContent(
      '2026-01-02',
      '2026-01-04',
      50,
      AnalyticsMetric.VIEWS,
      'brand',
      CredentialPlatform.TWITTER,
      'org',
    );
    expect(top).toHaveLength(50);
    expect(top).not.toContainEqual(
      expect.objectContaining({ postId: 'variant' }),
    );
    const selection = { postId: 'variant', platform: 'twitter' };
    const focused = await service.getTopContent(
      '2026-01-02',
      '2026-01-04',
      50,
      AnalyticsMetric.VIEWS,
      'brand',
      CredentialPlatform.TWITTER,
      'org',
      undefined,
      selection,
    );
    expect(focused).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          postId: 'original',
          contentPostId: 'original',
          credentialId: 'account',
          totalViews: 20,
        }),
        expect.objectContaining({
          postId: 'variant',
          contentPostId: 'original',
          credentialId: 'second-account',
          totalViews: 30,
        }),
      ]),
    );
    expect(focused).toHaveLength(3);
    expect(focused).toContainEqual(
      expect.objectContaining({
        postId: 'stale',
        totalViews: null,
        metricsStatus: 'pending',
        measuredAt: null,
      }),
    );
    expect(
      await service.getOverview(
        '2026-01-02',
        '2026-01-04',
        'brand',
        'org',
        selection,
      ),
    ).toMatchObject({ totalViews: 50, eligibleDestinations: 3, totalPosts: 1 });
    expect(
      await service.getOverview('2026-01-02', '2026-01-04', 'brand', 'org', {
        ...selection,
        credentialId: 'account',
      }),
    ).toMatchObject({ totalViews: 20, eligibleDestinations: 1 });
    expect(
      await service.getTopContent(
        '2026-01-02',
        '2026-01-04',
        50,
        AnalyticsMetric.VIEWS,
        'brand',
        CredentialPlatform.TWITTER,
        'org',
        undefined,
        { postId: 'foreign' },
      ),
    ).toEqual([]);
    expect(
      await service.getOverview('2026-01-02', '2026-01-04', 'brand', 'org', {
        postId: 'foreign',
      }),
    ).toMatchObject({ totalViews: 0, eligibleDestinations: 0 });
  });

  describe('history across gaps, baselines, destinations and platforms', () => {
    interface Counters {
      comments?: number;
      impressions?: number | null;
      likes?: number;
      platform?: string;
      saves?: number;
      shares?: number;
      views?: number | null;
    }

    async function measure(id: string, date: string, counters: Counters) {
      const { views = null } = counters;
      await client.query(
        `INSERT INTO post_analytics ("postId",platform,date,"organizationId","brandId","totalViews",impressions,"metricAvailability","totalLikes","totalComments","totalShares","totalSaves")
         VALUES ($1,$2,$3,'org','brand',$4,$5,$6,$7,$8,$9,$10)`,
        [
          id,
          counters.platform ?? 'TWITTER',
          date,
          views ?? 0,
          counters.impressions ?? null,
          JSON.stringify({
            views: views === null ? 'unavailable' : 'observed',
          }),
          counters.likes ?? 0,
          counters.comments ?? 0,
          counters.shares ?? 0,
          counters.saves ?? 0,
        ],
      );
    }

    /** Native post plus extension import of the same platform publication. */
    async function duplicatedPost(native: string, imported: string) {
      await post(native);
      await post(imported);
      await client.query(
        `UPDATE posts SET "externalId" = 'same' WHERE id = ANY($1)`,
        [[native, imported]],
      );
      await client.query(
        `UPDATE posts SET source = 'extension' WHERE id = $1`,
        [imported],
      );
    }

    const numeric = (value: unknown) => (value == null ? null : Number(value));
    const seriesRows = async () =>
      (await run(analyticsPeriodSeriesSql(scope)))
        .map((row) => [
          row.day,
          row.platform,
          ...[row.views, row.impressions, row.likes].map(numeric),
        ])
        .sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`));

    it('carries each metric from its own last measurement, through the window and before it', async () => {
      await post('gap');
      // Each metric's baseline is a different pre-window row.
      await measure('gap', '2025-12-10', { impressions: 900, views: 40 });
      await measure('gap', '2025-12-20', { impressions: 1000, likes: 5 });
      await measure('gap', '2025-12-30', { likes: 7 });
      await measure('gap', '2026-01-02', { impressions: 1100, likes: 8 });
      await measure('gap', '2026-01-03', { likes: 6, views: 70 });
      await measure('gap', '2026-01-04', {
        impressions: 1150,
        likes: 10,
        views: 75,
      });
      expect(await seriesRows()).toEqual([
        ['2026-01-02', 'TWITTER', null, 100, 1],
        ['2026-01-03', 'TWITTER', 30, null, 0],
        ['2026-01-04', 'TWITTER', 5, 50, 4],
      ]);
    });

    it('uses the last measurement, not the highest, after a counter reset', async () => {
      await post('reset');
      await measure('reset', '2025-12-10', { impressions: 5000, views: 900 });
      await measure('reset', '2025-12-30', { impressions: 100, views: 10 });
      await measure('reset', '2026-01-02', { impressions: 50, views: 4 });
      await measure('reset', '2026-01-03', {});
      await measure('reset', '2026-01-04', { impressions: 80, views: 9 });
      expect(await seriesRows()).toEqual([
        ['2026-01-02', 'TWITTER', 0, 0, 0],
        ['2026-01-03', 'TWITTER', null, null, 0],
        ['2026-01-04', 'TWITTER', 5, 30, 0],
      ]);
    });

    it('merges a duplicated destination, preferring the native row on shared days', async () => {
      await duplicatedPost('z-native', 'a-import');
      await measure('z-native', '2025-12-20', { likes: 10, views: 100 });
      // The import alone holds the newest baseline.
      await measure('a-import', '2025-12-30', { likes: 12, views: 120 });
      // Shared day: the native row wins even though its views are missing.
      await measure('z-native', '2026-01-02', { likes: 15 });
      await measure('a-import', '2026-01-02', { likes: 99, views: 999 });
      await measure('a-import', '2026-01-03', { likes: 20, views: 150 });
      expect(await seriesRows()).toEqual([
        ['2026-01-02', 'TWITTER', null, null, 3],
        ['2026-01-03', 'TWITTER', 30, null, 5],
      ]);
      const ranking = await run(analyticsAccountTopPostsSql(account));
      expect(ranking.map((row) => [row.post_id, numeric(row.views)])).toEqual([
        ['z-native', 30],
      ]);
    });

    it('reads a baseline from a duplicate that has no rows in the window', async () => {
      await duplicatedPost('native', 'import');
      await measure('import', '2025-12-30', { impressions: 300, views: 60 });
      await measure('native', '2026-01-03', { impressions: 340, views: 80 });
      expect(await seriesRows()).toEqual([
        ['2026-01-03', 'TWITTER', 20, 40, 0],
      ]);
    });

    it('attributes an import to its unmeasured native post and ignores deleted duplicates', async () => {
      await duplicatedPost('native', 'import');
      await duplicatedPost('gone', 'kept');
      await client.query(`UPDATE posts SET "externalId" = 'other' WHERE id IN ('gone','kept');
        UPDATE posts SET "isDeleted" = true WHERE id = 'gone'`);
      await measure('import', '2025-12-30', { views: 10 });
      await measure('import', '2026-01-02', { views: 15 });
      await measure('gone', '2025-12-31', { views: 1 });
      await measure('gone', '2026-01-02', { views: 500 });
      await measure('kept', '2025-12-30', { views: 10 });
      await measure('kept', '2026-01-02', { views: 17 });
      const ranking = await run(analyticsAccountTopPostsSql(account));
      expect(ranking.map((row) => [row.post_id, numeric(row.views)])).toEqual([
        ['kept', 7],
        ['native', 5],
      ]);
    });

    it('keeps the same external id on another account as its own destination', async () => {
      await post('first');
      await post('second', '2025-12-01', 'org', 'second-account');
      await client.query(`UPDATE posts SET "externalId" = 'same'`);
      for (const id of ['first', 'second']) {
        await measure(id, '2025-12-30', { views: 10 });
        await measure(id, '2026-01-02', { views: 15 });
      }
      const [totals] = await run(analyticsPeriodTotalsSql(scope));
      expect(numeric(totals.total_views)).toBe(10);
      expect(numeric(totals.covered_destinations)).toBe(2);
    });

    it('keeps platforms of one post apart in every period query', async () => {
      await post('multi');
      await measure('multi', '2025-12-30', { likes: 5, views: 100 });
      await measure('multi', '2026-01-02', {
        comments: 2,
        likes: 9,
        shares: 1,
        views: 130,
      });
      const instagram = { platform: 'INSTAGRAM' };
      await measure('multi', '2025-12-25', {
        ...instagram,
        impressions: 700,
        likes: 50,
        views: 1000,
      });
      await measure('multi', '2026-01-02', { ...instagram, likes: 50 });
      await measure('multi', '2026-01-04', {
        ...instagram,
        impressions: 760,
        likes: 58,
        saves: 3,
        views: 1200,
      });
      expect(await seriesRows()).toEqual([
        ['2026-01-02', 'INSTAGRAM', null, null, 0],
        ['2026-01-02', 'TWITTER', 30, null, 4],
        ['2026-01-04', 'INSTAGRAM', 200, 60, 8],
      ]);
      const [totals] = await run(analyticsPeriodTotalsSql(scope));
      expect(totals).toMatchObject({
        covered_destinations: '2',
        total_comments: '2',
        total_impressions: '60',
        total_likes: '12',
        total_saves: '3',
        total_shares: '1',
        total_views: '230',
        view_destinations: '2',
      });
      const platforms = await run(analyticsPeriodPlatformComparisonSql(scope));
      expect(
        platforms.map((row) => [
          row.platform,
          row.total_views,
          row.total_engagement,
        ]),
      ).toEqual([
        ['INSTAGRAM', '200', '11'],
        ['TWITTER', '30', '7'],
      ]);
      const [engagement] = await run(analyticsPeriodEngagementSql(scope));
      expect(engagement).toEqual({
        total_comments: '2',
        total_likes: '12',
        total_saves: '3',
        total_shares: '1',
      });
      const growth = await run(analyticsPeriodGrowthSeriesSql(scope));
      expect(
        growth.map((row) => [
          row.day,
          row.views,
          row.impressions,
          row.engagement,
        ]),
      ).toEqual([
        ['2026-01-02', '30', null, '7'],
        ['2026-01-04', '200', '60', '11'],
      ]);
    });

    it('lists an account with the newest counters of each post and platform', async () => {
      await post('fallen');
      await measure('fallen', '2025-12-30', { likes: 5, views: 100 });
      await measure('fallen', '2026-01-02', { likes: 9, views: 150 });
      await measure('fallen', '2026-01-04', { likes: 7, views: 120 });
      const instagram = { platform: 'INSTAGRAM' };
      await measure('fallen', '2025-12-30', { ...instagram, views: 1000 });
      await measure('fallen', '2026-01-03', {
        ...instagram,
        likes: 2,
        views: 1030,
      });
      await post('foreign', '2025-12-01', 'org', 'second-account');
      await measure('foreign', '2026-01-03', { views: 9000 });
      const service = new AccountAnalyticsService({
        $queryRaw: async (first: Prisma.Sql | TemplateStringsArray) =>
          // The other raw reads are follower snapshots, passed as templates.
          Array.isArray(first) ? [] : run(first as Prisma.Sql),
        credential: {
          findMany: async () => [
            {
              brand: null,
              createdAt: new Date('2025-01-01'),
              id: 'account',
              platform: 'TWITTER',
            },
          ],
        },
        organizationSetting: { findFirst: async () => null },
        post: { count: async () => 0, groupBy: async () => [] },
      } as never);
      const { accounts } = await service.listAccounts('org', {
        endDate: '2026-01-04',
        startDate: '2026-01-02',
      });
      const metric = (name: AnalyticsMetric) =>
        accounts[0]?.metrics.find((item) => item.metric === name);
      expect(metric(AnalyticsMetric.VIEWS)).toMatchObject({
        change: 80,
        lifetime: 1150,
      });
      expect(metric(AnalyticsMetric.LIKES)).toMatchObject({
        change: 6,
        lifetime: 9,
      });
    });
  });
});
