import { AnalyticsService } from '@api/endpoints/analytics/analytics.service';
import {
  analyticsAccountPeriodSeriesSql,
  analyticsAccountTopPostsSql,
  analyticsPeriodSeriesSql,
  analyticsPeriodTotalsSql,
} from '@api/endpoints/analytics/analytics-period-sql';
import { AnalyticsMetric, CredentialPlatform } from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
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
  it('executes the real ranked-post endpoint query with the same account and date scope', async () => {
    await post('old');
    await post('other', '2026-01-02', 'org', 'second-account');
    await snapshot('old', 1, 100, 1000);
    await snapshot('old', 2, 110, 1100);
    await snapshot('other', 2, 900, null);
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
    const service = new AnalyticsService(
      prisma as never,
      {} as never,
      logger as never,
    );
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
});
