import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import { AnalyticsController } from '@api/endpoints/analytics/analytics.controller';
import { AnalyticsService } from '@api/endpoints/analytics/analytics.service';
import { AnalyticsExportService } from '@api/endpoints/analytics/analytics-export.service';
import {
  ANALYTICS_TENANT_FORBIDDEN,
  buildTopContentAnalyticsCacheKey,
} from '@api/endpoints/analytics/analytics-tenant-scope';
import { BusinessAnalyticsService } from '@api/endpoints/analytics/business-analytics.service';
import {
  AnalyticsDateRangeDto,
  AnalyticsFilterQueryDto,
  GrowthQueryDto,
  TopContentQueryDto,
  ViralHooksQueryDto,
} from '@api/endpoints/analytics/dto/leaderboard-query.dto';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CacheService } from '@api/services/cache/cache.service';
import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import { TiktokService } from '@api/services/integrations/tiktok/services/tiktok.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { LoggerService } from '@libs/logger/logger.service';
import { ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from 'express';

describe('AnalyticsController', () => {
  type MockRequest = ExpressRequest & {
    user: {
      id: string;
      isSuperAdmin: boolean;
      organizationId: string;
    };
  };

  let controller: AnalyticsController;
  let analyticsService: vi.Mocked<AnalyticsService>;
  let analyticsExportService: vi.Mocked<AnalyticsExportService>;
  let businessAnalyticsService: vi.Mocked<BusinessAnalyticsService>;
  let tiktokService: vi.Mocked<TiktokService>;
  let twitterService: vi.Mocked<TwitterService>;
  let youtubeService: vi.Mocked<YoutubeService>;
  let instagramService: vi.Mocked<InstagramService>;
  let loggerService: vi.Mocked<LoggerService>;

  const mockRequest = {
    originalUrl: '/api/analytics',
    query: {},
    user: {
      id: 'user_123',
      isSuperAdmin: true,
      organizationId: 'org_123',
    },
  } as unknown as MockRequest;

  const mockResponse = {
    send: vi.fn(),
    setHeader: vi.fn(),
  } as unknown as ExpressResponse;

  beforeEach(async () => {
    loggerService = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    } as unknown as vi.Mocked<LoggerService>;

    analyticsService = {
      assertBrandInScope: vi.fn().mockResolvedValue(undefined),
      getEngagementBreakdown: vi.fn(),
      getGrowthTrends: vi.fn(),
      getOverview: vi.fn(),
      getPlatformComparison: vi.fn(),
      getTimeSeriesData: vi.fn(),
      getTopContent: vi.fn(),
      getViralHooks: vi.fn(),
    } as unknown as vi.Mocked<AnalyticsService>;
    analyticsExportService = {
      exportData: vi.fn(),
    } as unknown as vi.Mocked<AnalyticsExportService>;
    businessAnalyticsService = {
      getBusinessAnalytics: vi.fn(),
    } as unknown as vi.Mocked<BusinessAnalyticsService>;

    tiktokService = {
      getTrends: vi.fn(),
    } as unknown as vi.Mocked<TiktokService>;
    twitterService = {
      getTrends: vi.fn(),
    } as unknown as vi.Mocked<TwitterService>;
    youtubeService = {
      getTrends: vi.fn(),
    } as unknown as vi.Mocked<YoutubeService>;
    instagramService = {
      getTrends: vi.fn(),
    } as unknown as vi.Mocked<InstagramService>;

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AnalyticsController],
      providers: [
        {
          provide: CacheService,
          useValue: { get: vi.fn(), set: vi.fn() },
        },
        { provide: LoggerService, useValue: loggerService },
        { provide: AnalyticsService, useValue: analyticsService },
        {
          provide: AnalyticsExportService,
          useValue: analyticsExportService,
        },
        {
          provide: BusinessAnalyticsService,
          useValue: businessAnalyticsService,
        },
        { provide: TiktokService, useValue: tiktokService },
        { provide: TwitterService, useValue: twitterService },
        { provide: YoutubeService, useValue: youtubeService },
        { provide: InstagramService, useValue: instagramService },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<AnalyticsController>(AnalyticsController);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('exportData', () => {
    it('should export CSV data', async () => {
      analyticsExportService.exportData.mockResolvedValueOnce('csv-data');

      const mockUser = {
        isSuperAdmin: true,
        organizationId: 'org-1',
      } as never;
      await controller.exportData(
        mockUser,
        { fields: 'videoLabel,views', format: 'csv' },
        mockResponse,
      );

      expect(analyticsExportService.exportData).toHaveBeenCalledWith(
        'csv',
        ['videoLabel', 'views'],
        {
          brandId: undefined,
          endDate: undefined,
          organizationId: 'org-1',
          platform: undefined,
          postId: undefined,
          startDate: undefined,
        },
      );
      expect(mockResponse.setHeader).toHaveBeenCalledWith(
        'Content-Type',
        'text/csv',
      );
      expect(mockResponse.send).toHaveBeenCalledWith('csv-data');
    });

    it('should export XLSX data', async () => {
      analyticsExportService.exportData.mockResolvedValueOnce(
        Buffer.from('xlsx-data'),
      );

      const mockUser = {
        isSuperAdmin: true,
        organizationId: 'org-1',
      } as never;
      await controller.exportData(
        mockUser,
        { fields: '', format: 'xlsx' },
        mockResponse,
      );

      expect(analyticsExportService.exportData).toHaveBeenCalledWith(
        'xlsx',
        ['videoLabel', 'views', 'comments', 'likes', 'platform'],
        {
          brandId: undefined,
          endDate: undefined,
          organizationId: 'org-1',
          platform: undefined,
          postId: undefined,
          startDate: undefined,
        },
      );
      expect(mockResponse.setHeader).toHaveBeenCalledWith(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      expect(mockResponse.send).toHaveBeenCalledWith(Buffer.from('xlsx-data'));
    });
  });

  describe('getTrends', () => {
    it('should return trends when providers succeed', async () => {
      tiktokService.getTrends.mockResolvedValueOnce([{}] as never);
      twitterService.getTrends.mockResolvedValueOnce([{}] as never);
      youtubeService.getTrends.mockResolvedValueOnce([{}] as never);
      instagramService.getTrends.mockResolvedValueOnce([{}] as never);

      const result = await controller.getTrends(mockRequest);

      expect(tiktokService.getTrends).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should handle provider errors gracefully', async () => {
      tiktokService.getTrends.mockRejectedValueOnce(new Error('fail'));
      twitterService.getTrends.mockResolvedValueOnce([{}] as never);
      youtubeService.getTrends.mockResolvedValueOnce([{}] as never);
      instagramService.getTrends.mockResolvedValueOnce([{}] as never);

      const result = await controller.getTrends(mockRequest);

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('tiktok failed'),
        expect.any(Error),
      );
      expect(result).toBeDefined();
    });
  });

  it.each(OUTSIDE_CALLERS)(
    'gives %s the trends of every network but YouTube',
    async (_name, caller) => {
      for (const service of [
        tiktokService,
        twitterService,
        youtubeService,
        instagramService,
      ])
        service.getTrends.mockResolvedValueOnce([{ title: 'trend' }] as never);

      const result = JSON.stringify(
        await runWithActionOrigin(caller, () =>
          controller.getTrends(mockRequest),
        ),
      );

      for (const platform of ['tiktok', 'twitter', 'instagram'])
        expect(result).toContain(`"platform":"${platform}"`);
      expect(result).not.toContain('youtube');
      youtubeService.getTrends.mockReset();
    },
  );

  describe('time series and filters', () => {
    it('should default time series dates when missing', async () => {
      analyticsService.getTimeSeriesData.mockResolvedValueOnce([]);

      const result = await controller.getTimeSeries(
        mockRequest.user as never,
        mockRequest,
        {},
      );

      const [startDate, endDate] =
        analyticsService.getTimeSeriesData.mock.calls[0];

      expect(startDate).toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(endDate).toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(result).toBeDefined();
    });

    it('should return overview data', async () => {
      analyticsService.getOverview.mockResolvedValueOnce({ total: 1 });

      const query = {
        brandId: 'brand_1',
        endDate: '2025-01-31',
        startDate: '2025-01-01',
      } as unknown as AnalyticsDateRangeDto;

      const result = await controller.getOverview(
        mockRequest.user as never,
        mockRequest,
        query,
      );

      expect(analyticsService.getOverview).toHaveBeenCalledWith(
        '2025-01-01',
        '2025-01-31',
        'brand_1',
        undefined,
        query,
      );
      expect(result).toBeDefined();
    });

    it('forwards the exact persisted source independently of analytics ingestion', async () => {
      analyticsService.getTopContent.mockResolvedValueOnce([]);
      await controller.getTopContent(mockRequest.user as never, mockRequest, {
        brandId: 'brand_1',
        source: 'extension',
      } as TopContentQueryDto);
      expect(analyticsService.getTopContent.mock.calls[0][7]).toBe('extension');
    });

    it('keeps authenticated account, network and focused-post selection inside the owned organization', async () => {
      analyticsService.getTopContent.mockResolvedValue([]);
      const query = {
        brandId: 'brand_1',
        platform: 'twitter',
        credentialId: 'caccount000000000000000001',
        postId: 'cpost00000000000000000001',
      } as TopContentQueryDto;
      const request = {
        ...mockRequest,
        user: { ...mockRequest.user, organizationId: 'org-own' },
      };
      await controller.getTopContent(
        request.user as never,
        request as never,
        query,
      );
      expect(analyticsService.getTopContent.mock.calls[0][6]).toBe('org-own');
      expect(analyticsService.getTopContent.mock.calls[0][8]).toEqual(query);
      await expect(
        controller.getTopContent(
          request.user as never,
          { ...request, query: { organizationId: 'org-foreign' } } as never,
          query,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('should return top content', async () => {
      analyticsService.getTopContent.mockResolvedValueOnce([]);

      const query = {
        brandId: 'brand_1',
        endDate: '2025-01-31',
        limit: 5,
        metric: 'views',
        platform: 'twitter',
        startDate: '2025-01-01',
      } as unknown as TopContentQueryDto;

      const result = await controller.getTopContent(
        mockRequest.user as never,
        mockRequest,
        query,
      );

      expect(analyticsService.getTopContent).toHaveBeenCalledWith(
        '2025-01-01',
        '2025-01-31',
        5,
        'views',
        'brand_1',
        'twitter',
        'org_123',
        undefined,
        query,
      );
      expect(result).toBeDefined();
    });

    // #5404 (found while fixing #5381): this endpoint's own producer (`buildTopContent` in
    // `analytics-response.projection.ts`) emits brandName/total*/label, but
    // the controller used to reuse `AnalyticsTopContentSerializer` — a
    // serializer built for the unrelated organizations-relationships
    // top-content endpoint (title/views/likes/comments/shares). That
    // serializer's attribute allowlist silently dropped every field this
    // endpoint's client (`useTopPosts`/`AnalyticsPostsList`) actually reads,
    // so production always rendered a fallback brand name with zeroed
    // metrics regardless of the real underlying data.
    it('serializes the real producer fields, not the unrelated top-content shape', async () => {
      analyticsService.getTopContent.mockResolvedValueOnce([
        {
          brandLogo: null,
          brandName: 'Acme Brand',
          description: 'A launch day recap',
          engagementRate: 7.4,
          id: 'row-1',
          ingredientUrl: undefined,
          isVideo: false,
          label: 'Launch day recap',
          platform: 'tiktok',
          postId: 'post-1',
          thumbnailUrl: undefined,
          totalComments: 45,
          totalEngagement: 887,
          totalLikes: 800,
          totalSaves: 12,
          totalShares: 30,
          totalViews: 12000,
          visibility: 'private',
        },
      ]);

      const query = {
        brandId: 'brand_1',
        endDate: '2025-01-31',
        limit: 5,
        metric: 'views',
        startDate: '2025-01-01',
      } as unknown as TopContentQueryDto;

      const result = (await controller.getTopContent(
        mockRequest.user as never,
        mockRequest,
        query,
      )) as { data: Array<{ attributes: Record<string, unknown> }> };

      const [{ attributes }] = result.data;
      expect(attributes.brandName).toBe('Acme Brand');
      expect(attributes.totalViews).toBe(12000);
      expect(attributes.totalEngagement).toBe(887);
      expect(attributes.label).toBe('Launch day recap');
      expect(attributes.postId).toBe('post-1');
      expect(attributes.visibility).toBe('private');
      // The unrelated top-content serializer's fields must not leak in.
      expect(attributes.title).toBeUndefined();
      expect(attributes.views).toBeUndefined();
    });

    it('should return platform comparison', async () => {
      analyticsService.getPlatformComparison.mockResolvedValueOnce([]);

      const query = {
        brandId: 'brand_1',
        endDate: '2025-01-31',
        startDate: '2025-01-01',
      } as unknown as AnalyticsDateRangeDto;

      const result = await controller.getPlatformComparison(
        mockRequest.user as never,
        mockRequest,
        query,
      );

      expect(analyticsService.getPlatformComparison).toHaveBeenCalledWith(
        '2025-01-01',
        '2025-01-31',
        'brand_1',
        undefined,
      );
      expect(result).toBeDefined();
    });

    it('should return growth trends', async () => {
      analyticsService.getGrowthTrends.mockResolvedValueOnce({ total: 3 });

      const query = {
        brandId: 'brand_1',
        endDate: '2025-01-31',
        metric: 'views',
        startDate: '2025-01-01',
      } as unknown as GrowthQueryDto;

      const result = await controller.getGrowthTrends(
        mockRequest.user as never,
        mockRequest,
        query,
      );

      expect(analyticsService.getGrowthTrends).toHaveBeenCalledWith(
        '2025-01-01',
        '2025-01-31',
        'views',
        'brand_1',
        undefined,
      );
      expect(result).toBeDefined();
    });

    it('should return engagement breakdown', async () => {
      analyticsService.getEngagementBreakdown.mockResolvedValueOnce({
        rows: [],
      });

      const query = {
        brandId: 'brand_1',
        endDate: '2025-01-31',
        platform: 'twitter',
        startDate: '2025-01-01',
      } as unknown as AnalyticsFilterQueryDto;

      const result = await controller.getEngagement(
        mockRequest.user as never,
        mockRequest,
        query,
      );

      expect(analyticsService.getEngagementBreakdown).toHaveBeenCalledWith(
        '2025-01-01',
        '2025-01-31',
        'brand_1',
        'twitter',
        undefined,
      );
      expect(result).toBeDefined();
    });

    it('binds superadmin viral hooks to their own organization', async () => {
      analyticsService.getViralHooks.mockResolvedValueOnce({
        analysis: {
          hookEffectiveness: [],
          topHooks: [],
          topPlatforms: [],
          totalVideos: 0,
        },
        videos: [],
      } as never);

      const query = {
        brandId: 'brand_1',
        endDate: '2025-01-31',
        startDate: '2025-01-01',
      } as unknown as ViralHooksQueryDto;

      const result = await controller.getViralHooks(
        mockRequest.user as never,
        mockRequest,
        query,
      );

      expect(analyticsService.getViralHooks).toHaveBeenCalledWith(
        '2025-01-01',
        '2025-01-31',
        'brand_1',
        'org_123',
        undefined,
        undefined,
      );
      expect(result).toBeDefined();
    });

    it('refuses a superadmin reading another organization viral hooks', async () => {
      const foreignRequest = {
        ...mockRequest,
        query: { organizationId: 'org_foreign' },
      } as unknown as typeof mockRequest;

      await expect(
        controller.getViralHooks(
          mockRequest.user as never,
          foreignRequest,
          {} as unknown as ViralHooksQueryDto,
        ),
      ).rejects.toEqual(new ForbiddenException(ANALYTICS_TENANT_FORBIDDEN));
      expect(analyticsService.getViralHooks).not.toHaveBeenCalled();
    });

    it('refuses a superadmin reading another organization top content', async () => {
      const foreignRequest = {
        ...mockRequest,
        query: { organizationId: 'org_foreign' },
      } as unknown as typeof mockRequest;

      await expect(
        controller.getTopContent(
          mockRequest.user as never,
          foreignRequest,
          {} as unknown as TopContentQueryDto,
        ),
      ).rejects.toEqual(new ForbiddenException(ANALYTICS_TENANT_FORBIDDEN));
      expect(analyticsService.getTopContent).not.toHaveBeenCalled();
    });

    it('refuses a superadmin exporting another organization', async () => {
      await expect(
        controller.exportData(
          { isSuperAdmin: true, organizationId: 'org-1' } as never,
          { organizationId: 'org-foreign' } as never,
          mockResponse,
        ),
      ).rejects.toEqual(new ForbiddenException(ANALYTICS_TENANT_FORBIDDEN));
      expect(analyticsExportService.exportData).not.toHaveBeenCalled();
    });

    it('ignores a foreign organizationId in the query for non-superadmin users', async () => {
      analyticsService.getViralHooks.mockResolvedValueOnce({
        analysis: {
          hookEffectiveness: [],
          topHooks: [],
          topPlatforms: [],
          totalVideos: 0,
        },
        videos: [],
      } as never);

      const nonSuperAdmin = {
        id: 'user_456',
        isSuperAdmin: false,
        organizationId: 'org-own',
      } as never;
      const query = {
        brandId: 'brand_1',
        endDate: '2025-01-31',
        organizationId: 'org-foreign',
        startDate: '2025-01-01',
      } as unknown as ViralHooksQueryDto;

      await controller.getViralHooks(nonSuperAdmin, mockRequest, query);

      expect(analyticsService.getViralHooks).toHaveBeenCalledWith(
        '2025-01-01',
        '2025-01-31',
        'brand_1',
        'org-own',
        undefined,
        undefined,
      );
    });

    it('forwards viral hook outlier and post filters', async () => {
      analyticsService.getViralHooks.mockResolvedValueOnce({
        analysis: {
          hookEffectiveness: [],
          topHooks: [],
          topPlatforms: [],
          totalVideos: 0,
        },
        videos: [],
      } as never);

      const query = {
        brandId: 'brand_1',
        endDate: '2025-01-31',
        minOutlierTier: 'breakout',
        postId: 'post_1',
        startDate: '2025-01-01',
      } as unknown as ViralHooksQueryDto;

      await controller.getViralHooks(
        mockRequest.user as never,
        mockRequest,
        query,
      );

      expect(analyticsService.getViralHooks).toHaveBeenCalledWith(
        '2025-01-01',
        '2025-01-31',
        'brand_1',
        'org_123',
        'breakout',
        'post_1',
      );
    });
  });

  describe('tenant isolation', () => {
    const member = {
      id: 'user_456',
      isSuperAdmin: false,
      organizationId: 'org-own',
    } as never;
    const query = {
      brandId: 'brand_1',
      endDate: '2025-01-31',
      startDate: '2025-01-01',
    };

    it('scopes platform, growth, and engagement reads to the session organization', async () => {
      analyticsService.getPlatformComparison.mockResolvedValueOnce([]);
      analyticsService.getGrowthTrends.mockResolvedValueOnce({ total: 0 });
      analyticsService.getEngagementBreakdown.mockResolvedValueOnce({
        rows: [],
      });

      await controller.getPlatformComparison(
        member,
        mockRequest,
        query as unknown as AnalyticsDateRangeDto,
      );
      await controller.getGrowthTrends(member, mockRequest, {
        ...query,
        metric: 'views',
      } as unknown as GrowthQueryDto);
      await controller.getEngagement(member, mockRequest, {
        ...query,
        platform: 'twitter',
      } as unknown as AnalyticsFilterQueryDto);

      expect(analyticsService.getPlatformComparison).toHaveBeenCalledWith(
        '2025-01-01',
        '2025-01-31',
        'brand_1',
        'org-own',
      );
      expect(analyticsService.getGrowthTrends).toHaveBeenCalledWith(
        '2025-01-01',
        '2025-01-31',
        'views',
        'brand_1',
        'org-own',
      );
      expect(analyticsService.getEngagementBreakdown).toHaveBeenCalledWith(
        '2025-01-01',
        '2025-01-31',
        'brand_1',
        'twitter',
        'org-own',
      );
    });

    it('rejects a brand outside the authorized organization before aggregation', async () => {
      analyticsService.assertBrandInScope.mockRejectedValueOnce(
        new ForbiddenException(ANALYTICS_TENANT_FORBIDDEN),
      );

      await expect(
        controller.getOverview(
          member,
          mockRequest,
          query as unknown as AnalyticsDateRangeDto,
        ),
      ).rejects.toEqual(new ForbiddenException(ANALYTICS_TENANT_FORBIDDEN));
      expect(analyticsService.getOverview).not.toHaveBeenCalled();
    });

    it('rejects a foreign organization export without revealing the target', async () => {
      await expect(
        controller.exportData(
          member,
          {
            organizationId: 'org-foreign',
          } as never,
          mockResponse,
        ),
      ).rejects.toEqual(new ForbiddenException(ANALYTICS_TENANT_FORBIDDEN));
      expect(analyticsExportService.exportData).not.toHaveBeenCalled();
    });
  });
});

it('uses the exact extracted top-content key in actual Cache metadata', () => {
  expect(
    Reflect.getMetadata('cache', AnalyticsController.prototype.getTopContent),
  ).toMatchObject({
    keyGenerator: buildTopContentAnalyticsCacheKey,
    tags: ['analytics', 'top-content'],
    ttl: 300,
  });
});

it('separates hook evidence by owner and filters and retires prior cache entries', () => {
  const cache = Reflect.getMetadata(
    'cache',
    AnalyticsController.prototype.getViralHooks,
  ) as {
    keyGenerator(request: {
      user: { organizationId: string };
      query: Record<string, string>;
    }): string;
  };
  const key = (organizationId: string, query: Record<string, string>) =>
    cache.keyGenerator({ user: { organizationId }, query });
  const query = { brandId: 'brand', postId: 'post', minOutlierTier: 'outlier' };
  const current = key('org', query);
  expect(current).not.toBe(
    'analytics:hooks:owned:org:default:default:brand:outlier:post',
  );
  expect(current).not.toBe(key('other', query));
  for (const field of [
    'brandId',
    'postId',
    'minOutlierTier',
    'startDate',
    'endDate',
  ]) {
    expect(current).not.toBe(key('org', { ...query, [field]: 'other' }));
  }
});
