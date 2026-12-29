import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { AnalyticsAggregationService } from '@api/collections/posts/services/analytics-aggregation.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { AnalyticsMetric } from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';

describe('AnalyticsAggregationService', () => {
  it('scopes PostAnalytics queries to active organization rows', async () => {
    const postAnalyticsAggregate = vi.fn().mockResolvedValue({
      _avg: { engagementRate: null },
      _count: { _all: 0 },
      _sum: {},
    });
    const postAnalyticsGroupBy = vi.fn().mockResolvedValue([]);
    const postsCount = vi.fn().mockResolvedValue(0);
    const brandCount = vi.fn().mockResolvedValue(0);
    const service = new AnalyticsAggregationService(
      asPrismaService({
        $queryRaw: vi.fn().mockResolvedValue([]),
        brand: {
          count: brandCount,
        },
        postAnalytics: {
          aggregate: postAnalyticsAggregate,
          groupBy: postAnalyticsGroupBy,
        },
      }),
      {
        count: postsCount,
      } as unknown as PostsService,
    );

    await service.getOverviewMetrics(
      'org_1',
      'brand_1',
      '2026-04-01',
      '2026-04-14',
    );
    await service.getTimeSeriesDataWithPlatforms(
      'org_1',
      'brand_1',
      '2026-04-01',
      '2026-04-14',
    );

    const postAnalyticsCalls = [
      ...postAnalyticsAggregate.mock.calls,
      ...postAnalyticsGroupBy.mock.calls,
    ];

    expect(postAnalyticsCalls.length).toBeGreaterThan(0);
    for (const [query] of postAnalyticsCalls) {
      expect(query.where).toMatchObject({
        brandId: 'brand_1',
        organizationId: 'org_1',
      });
      expect(query.where).toHaveProperty('isDeleted', false);
    }
    expect(postsCount).toHaveBeenCalledWith('org_1', {
      brandId: 'brand_1',
    });
    expect(brandCount).toHaveBeenCalledWith({
      where: { isDeleted: false, organizationId: 'org_1' },
    });
  });

  it('counts brands org-scoped, ignoring the brand filter', async () => {
    const postAnalyticsAggregate = vi.fn().mockResolvedValue({
      _avg: { engagementRate: null },
      _count: { _all: 0 },
      _sum: {},
    });
    const postAnalyticsGroupBy = vi.fn().mockResolvedValue([]);
    const postsCount = vi.fn().mockResolvedValue(0);
    const brandCount = vi.fn().mockResolvedValue(3);
    const service = new AnalyticsAggregationService(
      asPrismaService({
        $queryRaw: vi.fn().mockResolvedValue([]),
        brand: {
          count: brandCount,
        },
        postAnalytics: {
          aggregate: postAnalyticsAggregate,
          groupBy: postAnalyticsGroupBy,
        },
      }),
      {
        count: postsCount,
      } as unknown as PostsService,
    );

    const metrics = await service.getOverviewMetrics(
      'org_1',
      undefined,
      '2026-04-01',
      '2026-04-14',
    );

    expect(metrics.totalBrands).toBe(3);
    expect(brandCount).toHaveBeenCalledWith({
      where: { isDeleted: false, organizationId: 'org_1' },
    });
  });

  // genfeedai/genfeed.ai#5427: total engagement and the engagement rate share
  // one definition (likes + comments + shares + saves), as the overview
  // labels it.
  it('includes saves in overview engagement, its rate, and its growth', async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([
        {
          total_comments: 96,
          total_likes: 640,
          total_posts: 18,
          total_saves: 28,
          total_shares: 60,
          rate_exposures: 20600,
          total_views: 12450,
        },
      ])
      .mockResolvedValueOnce([
        {
          total_comments: 40,
          total_likes: 300,
          total_saves: 10,
          total_shares: 50,
          total_views: 10000,
        },
      ]);
    const service = new AnalyticsAggregationService(
      asPrismaService({
        $queryRaw: queryRaw,
        brand: { count: vi.fn().mockResolvedValue(1) },
        postAnalytics: {
          groupBy: vi
            .fn()
            .mockResolvedValue([
              { platform: 'INSTAGRAM' },
              { platform: 'TIKTOK' },
            ]),
        },
      }),
      { count: vi.fn().mockResolvedValue(18) } as unknown as PostsService,
    );

    const metrics = await service.getOverviewMetrics(
      'org_1',
      undefined,
      '2026-04-01',
      '2026-04-14',
    );

    expect(metrics.totalEngagement).toBe(824);
    expect(metrics.avgEngagementRate).toBe((824 / 20600) * 100);
    expect(metrics.engagementGrowth).toBe(((824 - 400) / 400) * 100);
    expect(metrics.totalViews).toBe(12450);
    expect(metrics.viewsGrowth).toBe(((12450 - 10000) / 10000) * 100);
    expect(metrics.activePlatforms).toEqual(['instagram', 'tiktok']);
    expect(metrics.bestPerformingPlatform).toBe('instagram');
  });
  // genfeedai/genfeed.ai#5449: saves are engagement in per-post time series
  // and top content, matching the overview.
  it('includes saves in time-series total engagement', async () => {
    const groupBy = vi.fn().mockResolvedValue([
      {
        _avg: { engagementRate: 10 },
        _sum: {
          totalComments: 2,
          totalLikes: 4,
          totalSaves: 8,
          totalShares: 1,
          totalViews: 20,
        },
        date: new Date('2026-04-01T00:00:00.000Z'),
      },
    ]);
    const service = new AnalyticsAggregationService(
      asPrismaService({ postAnalytics: { groupBy } }),
      {} as unknown as PostsService,
    );

    const points = await service.getTimeSeriesData(
      'org_1',
      undefined,
      new Date('2026-04-01T00:00:00.000Z'),
      new Date('2026-04-02T00:00:00.000Z'),
    );

    expect(points).toEqual([
      expect.objectContaining({ saves: 8, totalEngagement: 15 }),
    ]);
  });

  it('ranks top content by engagement including saves', async () => {
    const queryRaw = vi.fn().mockResolvedValue([
      {
        avg_engagement_rate: 2,
        max_comments: 0,
        max_likes: 10,
        max_saves: 90,
        max_shares: 0,
        max_views: 100,
        platform: 'INSTAGRAM',
        post_id: 'post_saves',
      },
      {
        avg_engagement_rate: 1,
        max_comments: 5,
        max_likes: 50,
        max_saves: 0,
        max_shares: 5,
        max_views: 500,
        platform: 'TIKTOK',
        post_id: 'post_likes',
      },
    ]);
    const postFindMany = vi.fn().mockResolvedValue([
      { description: '', id: 'post_saves', label: 'Saved a lot' },
      { description: '', id: 'post_likes', label: 'Liked a lot' },
    ]);
    const service = new AnalyticsAggregationService(
      asPrismaService({
        $queryRaw: queryRaw,
        post: { findMany: postFindMany },
      }),
      {} as unknown as PostsService,
    );

    const top = await service.getTopPerformingContent(
      'org_1',
      'brand_1',
      2,
      AnalyticsMetric.ENGAGEMENT,
      '2026-04-01',
      '2026-04-14',
    );

    const [query] = queryRaw.mock.calls[0] ?? [];
    expect(query.sql).toContain(
      'ORDER BY (MAX("totalLikes") + MAX("totalComments") + MAX("totalShares") + MAX("totalSaves")) DESC',
    );
    expect(query.sql).toContain('"isDeleted" = false');
    expect(query.values).toContain('org_1');
    expect(query.values).toContain('brand_1');
    expect(
      top.map((item) => [item.postId, item.saves, item.totalEngagement]),
    ).toEqual([
      ['post_saves', 90, 100],
      ['post_likes', 0, 60],
    ]);
    expect(top.map((item) => item.platform)).toEqual(['instagram', 'tiktok']);
  });

  describe('YouTube is available only in the Genfeed app', () => {
    const range = ['2026-04-01', '2026-04-14'] as const;
    const start = new Date('2026-04-01T00:00:00.000Z');
    const end = new Date('2026-04-14T00:00:00.000Z');

    const build = () => {
      const aggregate = vi.fn().mockResolvedValue({
        _avg: { engagementRate: null },
        _count: { _all: 0 },
        _sum: {},
      });
      const groupBy = vi.fn().mockResolvedValue([]);
      const queryRaw = vi.fn().mockResolvedValue([]);
      const postsCount = vi.fn().mockResolvedValue(0);
      const service = new AnalyticsAggregationService(
        asPrismaService({
          $queryRaw: queryRaw,
          brand: { count: vi.fn().mockResolvedValue(0) },
          post: { findMany: vi.fn().mockResolvedValue([]) },
          postAnalytics: { aggregate, groupBy },
        }),
        { count: postsCount } as unknown as PostsService,
      );
      return { aggregate, groupBy, postsCount, queryRaw, service };
    };

    const readEverything = async (
      service: AnalyticsAggregationService,
    ): Promise<void> => {
      await service.getOverviewMetrics('org_1', 'brand_1', ...range);
      await service.getTimeSeriesData('org_1', 'brand_1', start, end);
      await service.getTimeSeriesDataWithPlatforms(
        'org_1',
        'brand_1',
        ...range,
      );
      await service.getPlatformComparison('org_1', 'brand_1', ...range);
      await service.getTopPerformingContent(
        'org_1',
        'brand_1',
        5,
        AnalyticsMetric.VIEWS,
        ...range,
      );
      await service.getGrowthTrends('org_1', 'brand_1', ...range);
      await service.getEngagementBreakdown('org_1', 'brand_1', ...range);
    };

    it.each(OUTSIDE_CALLERS)(
      'leaves YouTube out of every analytics read for %s',
      async (_caller, context) => {
        const { aggregate, groupBy, postsCount, queryRaw, service } = build();

        await runWithActionOrigin(context, () => readEverything(service));

        const prismaCalls = [...aggregate.mock.calls, ...groupBy.mock.calls];
        expect(prismaCalls.length).toBeGreaterThan(0);
        for (const [query] of prismaCalls) {
          expect(query.where.platform).toEqual({ not: 'YOUTUBE' });
        }
        expect(queryRaw.mock.calls.length).toBeGreaterThan(0);
        for (const [query] of queryRaw.mock.calls) {
          expect(query.sql).toContain(`<> 'youtube'`);
        }
        // A post with no platform yet is not YouTube, so it stays counted.
        expect(postsCount).toHaveBeenCalledWith('org_1', {
          brandId: 'brand_1',
          OR: [{ platform: null }, { platform: { not: 'youtube' } }],
        });
      },
    );

    it.each(IN_APP_CALLERS)(
      'still reads YouTube for %s',
      async (_caller, context) => {
        const { aggregate, groupBy, postsCount, queryRaw, service } = build();

        await runWithActionOrigin(context, () => readEverything(service));

        for (const [query] of [
          ...aggregate.mock.calls,
          ...groupBy.mock.calls,
        ]) {
          expect(query.where).not.toHaveProperty('platform');
        }
        for (const [query] of queryRaw.mock.calls) {
          expect(query.sql).not.toContain(`'youtube'`);
        }
        expect(postsCount).toHaveBeenCalledWith('org_1', {
          brandId: 'brand_1',
        });
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'refuses an explicit YouTube platform request for %s',
      async (_caller, context) => {
        const { aggregate, groupBy, service } = build();

        await expect(
          runWithActionOrigin(context, () =>
            service.getPlatformAnalytics('org_1', 'youtube', 'brand_1'),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(aggregate).not.toHaveBeenCalled();
        expect(groupBy).not.toHaveBeenCalled();
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'still answers a platform that is not YouTube for %s',
      async (_caller, context) => {
        const { aggregate, service } = build();

        await runWithActionOrigin(context, () =>
          service.getPlatformAnalytics('org_1', 'instagram', 'brand_1'),
        );

        expect(aggregate.mock.calls[0][0].where.platform).toBe('INSTAGRAM');
      },
    );
  });
});
