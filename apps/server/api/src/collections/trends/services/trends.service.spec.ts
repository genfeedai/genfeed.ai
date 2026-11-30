import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { OutlierCreatorSeedService } from '@api/collections/outlier-library/services/outlier-creator-seed.service';
import { TrendEntity } from '@api/collections/trends/entities/trend.entity';
import type { TrendSourceItem } from '@api/collections/trends/interfaces/trend.interfaces';
import { TrendAnalysisService } from '@api/collections/trends/services/modules/trend-analysis.service';
import { TrendBrandDigestService } from '@api/collections/trends/services/modules/trend-brand-digest.service';
import { TrendBrandNicheVideoService } from '@api/collections/trends/services/modules/trend-brand-niche-video.service';
import { TrendBrandReadService } from '@api/collections/trends/services/modules/trend-brand-read.service';
import { TrendContentIdeasService } from '@api/collections/trends/services/modules/trend-content-ideas.service';
import { TrendFetchService } from '@api/collections/trends/services/modules/trend-fetch.service';
import { TrendFilteringService } from '@api/collections/trends/services/modules/trend-filtering.service';
import { TrendPlaybackService } from '@api/collections/trends/services/modules/trend-playback.service';
import { TrendQueryService } from '@api/collections/trends/services/modules/trend-query.service';
import { TrendRefreshHealthService } from '@api/collections/trends/services/modules/trend-refresh-health.service';
import { TrendSourceItemsService } from '@api/collections/trends/services/modules/trend-source-items.service';
import { TrendSourcePreviewService } from '@api/collections/trends/services/modules/trend-source-preview.service';
import { TrendVideoService } from '@api/collections/trends/services/modules/trend-video.service';
import { TrendPreferencesService } from '@api/collections/trends/services/trend-preferences.service';
import { TrendReferenceCorpusService } from '@api/collections/trends/services/trend-reference-corpus.service';
import { TrendsService } from '@api/collections/trends/services/trends.service';
import { MARKET_MIN_TREND_MENTIONS } from '@api/collections/trends/utils/trend-read-filter.util';
import { CacheService } from '@api/services/cache/cache.service';
import { ApifyService } from '@api/services/integrations/apify/services/apify.service';
import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import { PinterestService } from '@api/services/integrations/pinterest/services/pinterest.service';
import { RedditService } from '@api/services/integrations/reddit/services/reddit.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { TiktokService } from '@api/services/integrations/tiktok/services/tiktok.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { XaiService } from '@api/services/integrations/xai/services/xai.service';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { Timeframe } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';

type MockTrendReferenceCorpusService = {
  getCorpusFreshnessHealth: ReturnType<typeof vi.fn>;
  syncTrendReferences: ReturnType<typeof vi.fn>;
};

describe('TrendsService', () => {
  let service: TrendsService;
  let trendContentIdeasService: TrendContentIdeasService;
  let trendReferenceCorpusService: MockTrendReferenceCorpusService;
  let prisma: {
    trend: {
      create: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
  };

  const mockOrganizationId = testId('org');
  const mockBrandId = testId('brand');

  // A Prisma-style trend doc (with data blob containing the rich fields)
  const makePrismaTrendDoc = (
    overrides: Partial<Record<string, unknown>> = {},
  ) => ({
    brandId: mockBrandId,
    createdAt: new Date(),
    data: {
      expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      growthRate: 85,
      isCurrent: true,
      isDeleted: false,
      mentions: 1000000,
      metadata: {
        hashtags: ['#AI', '#tech'],
        sampleContent: 'Sample content',
        urls: [],
      },
      platform: 'tiktok',
      requiresAuth: false,
      topic: 'AI trends',
      viralityScore: 75,
      ...overrides,
    },
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    id: 'trend-id-1',
    isCurrent: true,
    isDeleted: false,
    organizationId: mockOrganizationId,
    platform: overrides.platform ?? 'tiktok',
    updatedAt: new Date(),
    viralityScore: 75,
  });

  // A flattened trend: the row's columns plus the fields stored in its data JSON.
  const mockTrend = {
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    growthRate: 85,
    isDeleted: false,
    mentions: 1000000,
    metadata: {
      hashtags: ['#AI', '#tech'],
      sampleContent: 'Sample content',
      urls: [],
    },
    platform: 'tiktok',
    requiresAuth: false,
    topic: 'AI trends',
    updatedAt: new Date(),
    viralityScore: 75,
  };

  beforeEach(async () => {
    prisma = {
      trend: {
        create: vi.fn(),
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const mockEmptyService = {};

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TrendsService,
        TrendAnalysisService,
        TrendContentIdeasService,
        {
          inject: [
            PrismaService,
            LoggerService,
            CacheService,
            ApifyService,
            InstagramService,
            LinkedInService,
            XaiService,
            TwitterService,
            RedditService,
            YoutubeService,
            PinterestService,
            TiktokService,
          ],
          provide: TrendFetchService,
          useFactory: (
            prismaService: PrismaService,
            injectedLoggerService: LoggerService,
            cacheService: CacheService,
            apifyService: ApifyService,
            instagramService: InstagramService,
            linkedinService: LinkedInService,
            xaiService: XaiService,
            twitterService: TwitterService,
            redditService: RedditService,
            youtubeService: YoutubeService,
            pinterestService: PinterestService,
            tiktokService: TiktokService,
          ) =>
            new TrendFetchService(
              prismaService,
              injectedLoggerService,
              cacheService,
              apifyService,
              instagramService,
              linkedinService,
              xaiService,
              twitterService,
              redditService,
              youtubeService,
              pinterestService,
              tiktokService,
              { record: vi.fn().mockResolvedValue(undefined) } as never,
              { readTopMedia: vi.fn().mockResolvedValue([]) } as never,
            ),
        },
        TrendFilteringService,
        TrendQueryService,
        TrendSourceItemsService,
        TrendSourcePreviewService,
        TrendVideoService,
        {
          provide: TrendPlaybackService,
          useValue: {
            getPlayback: vi.fn(),
            removeExpiredCopies: vi.fn().mockResolvedValue(0),
          },
        },
        TrendBrandNicheVideoService,
        {
          provide: OutlierCreatorSeedService,
          useValue: { seedFromVideos: vi.fn().mockResolvedValue(undefined) },
        },
        TrendBrandDigestService,
        { provide: TrendBrandReadService, useValue: {} },
        {
          provide: TrendRefreshHealthService,
          useValue: { record: vi.fn().mockResolvedValue(undefined) },
        },
        TrendPreferencesService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            verbose: vi.fn(),
            warn: vi.fn(),
          },
        },
        {
          provide: ModelsService,
          useValue: {
            findOne: vi.fn().mockResolvedValue({
              cost: 10,
              key: 'leonardoai',
            }),
            findOneSelect: delegateFindOneSelect(),
          },
        },
        {
          provide: BrandsService,
          useValue: {
            findOne: vi.fn().mockResolvedValue({ description: 'AI marketing' }),
            findOneSelect: delegateFindOneSelect(),
          },
        },
        {
          provide: CredentialsService,
          useValue: {
            findAll: vi.fn(),
          },
        },
        {
          provide: CacheService,
          useValue: {
            generateKey: vi.fn((...args: string[]) => args.join(':')),
            get: vi.fn().mockResolvedValue(null),
            invalidateByTags: vi.fn().mockResolvedValue(0),
            set: vi.fn().mockResolvedValue(true),
          },
        },
        {
          provide: TrendReferenceCorpusService,
          useValue: {
            annotateSourceItemsWithReferenceIds: vi.fn(
              async (items: TrendSourceItem[]) =>
                items.map((item) => ({
                  ...item,
                  sourceReferenceId:
                    item.sourceUrl === 'https://x.com/example/status/1'
                      ? 'ref-1'
                      : undefined,
                })),
            ),
            getReferenceCorpus: vi.fn(),
            getCorpusFreshnessHealth: vi.fn(),
            getTopReferenceAccounts: vi.fn(),
            recordPostRemixLineage: vi.fn(),
            syncTrendReferences: vi.fn().mockResolvedValue({
              links: 0,
              references: 0,
              snapshots: 0,
            }),
          },
        },
        {
          provide: ApifyService,
          useValue: mockEmptyService,
        },
        {
          provide: ReplicateService,
          useValue: mockEmptyService,
        },
        {
          provide: XaiService,
          useValue: mockEmptyService,
        },
        {
          provide: LinkedInService,
          useValue: {
            getTrends: vi.fn(),
          },
        },
        {
          provide: InstagramService,
          useValue: {
            getTrends: vi.fn(),
          },
        },
        {
          provide: TwitterService,
          useValue: {
            getTrends: vi.fn(),
          },
        },
        {
          provide: TiktokService,
          useValue: {
            getTrends: vi.fn(),
          },
        },
        {
          provide: RedditService,
          useValue: {
            getTrends: vi.fn(),
          },
        },
        {
          provide: YoutubeService,
          useValue: {
            getTrends: vi.fn(),
          },
        },
        {
          provide: PinterestService,
          useValue: {
            getTrends: vi.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<TrendsService>(TrendsService);
    trendContentIdeasService = module.get<TrendContentIdeasService>(
      TrendContentIdeasService,
    );
    trendReferenceCorpusService = module.get(
      TrendReferenceCorpusService,
    ) as unknown as MockTrendReferenceCorpusService;

    vi.clearAllMocks();
  });

  it('delegates trend ideas with accounting, brand and BYOK and propagates rejection', async () => {
    const billing = vi.fn();
    const brand = { label: 'Brand' };
    const trends: TrendEntity[] = [];
    const output = new Map();
    const delegate = vi
      .spyOn(trendContentIdeasService, 'generateContentIdeas')
      .mockResolvedValueOnce(output);
    expect(
      await service.generateContentIdeas(trends, 2, billing, brand, 'key'),
    ).toBe(output);
    expect(delegate).toHaveBeenCalledWith(trends, 2, billing, brand, 'key');
    const error = new Error('structured output failed');
    delegate.mockRejectedValueOnce(error);
    await expect(service.generateContentIdeas(trends)).rejects.toBe(error);
  });

  it('delegates corpus freshness health to the reference corpus owner', async () => {
    const health = {
      generatedAt: '2026-06-30T08:00:00.000Z',
      providerFailures: [],
      segments: [],
      status: 'healthy',
      summary: {
        activeTrends: 3,
        failingProviders: 0,
        freshSegments: 1,
        platforms: ['tiktok'],
        referenceRecords: 9,
        staleSegments: 0,
        totalSegments: 1,
      },
      thresholds: {
        defaultFreshnessWindowDaysBySourceKind: {
          manual_curated_reference: 30,
          owned_brand_reference: 30,
          paid_creative_reference: 14,
          public_platform_reference: 7,
        },
        recordLimits: {
          referenceRecords: 5000,
          trends: 2000,
        },
        sourcePreviewStaleAfterDays: 3,
      },
    };
    trendReferenceCorpusService.getCorpusFreshnessHealth.mockResolvedValue(
      health,
    );

    await expect(
      service.getCorpusFreshnessHealth({ platform: 'tiktok' }),
    ).resolves.toEqual(health);
    expect(
      trendReferenceCorpusService.getCorpusFreshnessHealth,
    ).toHaveBeenCalledWith({ platform: 'tiktok' });
  });

  describe('purgeSyntheticTrendRows', () => {
    it('delegates soft-delete of prelaunch seed rows', async () => {
      // Exercise the real method path with only the delegate mocked.
      const trendQueryService = (
        service as unknown as { trendQueryService: TrendQueryService }
      ).trendQueryService;
      const queryPurge = vi
        .spyOn(trendQueryService, 'purgeSyntheticTrendRows')
        .mockResolvedValue({ purged: 3 });

      await expect(service.purgeSyntheticTrendRows()).resolves.toEqual({
        purged: 3,
      });
      expect(queryPurge).toHaveBeenCalledTimes(1);
    });
  });

  describe('sanitizeForPrompt', () => {
    it('should remove angle brackets', () => {
      const result = (
        trendContentIdeasService as unknown as Record<
          string,
          (s: string) => string
        >
      ).sanitizeForPrompt('<script>alert("xss")</script>');
      expect(result).not.toContain('<');
      expect(result).not.toContain('>');
    });

    it('should limit consecutive newlines', () => {
      const result = (
        trendContentIdeasService as unknown as Record<
          string,
          (s: string) => string
        >
      ).sanitizeForPrompt('line1\n\n\n\n\nline2');
      expect(result).toBe('line1\n\nline2');
    });

    it('should truncate long strings', () => {
      const longString = 'a'.repeat(3000);
      const result = (
        trendContentIdeasService as unknown as Record<
          string,
          (s: string) => string
        >
      ).sanitizeForPrompt(longString);
      expect(result.length).toBe(2000);
    });

    it('should handle numbers', () => {
      const result = (
        trendContentIdeasService as unknown as Record<
          string,
          (s: unknown) => string
        >
      ).sanitizeForPrompt(12345);
      expect(result).toBe('12345');
    });
  });

  describe('getTrendContent', () => {
    it('aggregates, dedupes, and ranks content items from cached previews', async () => {
      const cachedTrendA = new TrendEntity({
        ...mockTrend,
        id: testId('trend', 1),
        metadata: {
          sourcePreviewCache: [
            {
              contentType: 'tweet',
              id: 'source-a',
              metrics: {
                likes: 120,
              },
              platform: 'twitter',
              sourceUrl: 'https://x.com/example/status/1',
              text: 'Tweet A',
            },
          ],
          sourcePreviewState: 'live',
        },
        platform: 'twitter',
        topic: '#AIAgents',
        viralityScore: 90,
      } as never);

      const cachedTrendB = new TrendEntity({
        ...mockTrend,
        id: testId('trend', 2),
        metadata: {
          sourcePreviewCache: [
            {
              contentType: 'tweet',
              id: 'source-b',
              metrics: {
                likes: 50,
              },
              platform: 'twitter',
              sourceUrl: 'https://x.com/example/status/1',
              text: 'Tweet A duplicate',
            },
            {
              contentType: 'tweet',
              id: 'source-c',
              platform: 'twitter',
              sourceUrl: 'https://x.com/example/status/3',
              text: 'Tweet C',
            },
          ],
          sourcePreviewState: 'live',
        },
        platform: 'twitter',
        topic: '#AIWorkflow',
        viralityScore: 70,
      } as never);

      vi.spyOn(service, 'getTrendsWithAccessControl').mockResolvedValue({
        connectedPlatforms: ['twitter'],
        lockedPlatforms: ['instagram'],
        trends: [cachedTrendA, cachedTrendB],
      });

      const result = await service.getTrendContent('org-1', 'brand-1', {
        limit: 10,
      });

      expect(result.items).toHaveLength(2);
      expect(result.items[0]).toMatchObject({
        matchedTrends: ['#AIAgents', '#AIWorkflow'],
        platform: 'twitter',
        sourcePreviewState: 'live',
        sourceReferenceId: 'ref-1',
        sourceUrl: 'https://x.com/example/status/1',
        trendTopic: '#AIAgents',
        trendViralityScore: 90,
      });
      expect(result.items[1]?.sourcePreviewState).toBe('live');
      expect(result.lockedPlatforms).toEqual(['instagram']);
    });

    it('does not synthesize LinkedIn content from a stale legacy row without references', async () => {
      vi.spyOn(service, 'getTrendsWithAccessControl').mockResolvedValue({
        connectedPlatforms: [],
        lockedPlatforms: ['linkedin'],
        trends: [
          new TrendEntity({
            ...mockTrend,
            id: testId('trend', 3),
            metadata: {
              source: 'curated',
            },
            platform: 'linkedin',
            topic: '#Leadership',
          } as never),
        ],
      });

      const result = await service.getTrendContent('org-1', 'brand-1');

      expect(result.items).toEqual([]);
    });

    it('excludes historical LinkedIn public reference previews', async () => {
      vi.spyOn(service, 'getTrendsWithAccessControl').mockResolvedValue({
        connectedPlatforms: [],
        lockedPlatforms: ['linkedin'],
        trends: [
          new TrendEntity({
            ...mockTrend,
            id: testId('trend', 4),
            metadata: {
              source: 'public-reference',
              sourceClassification: {
                capturedAt: '2026-06-09T00:00:00.000Z',
                confidence: 'low',
                freshnessWindowDays: 7,
                intendedUse: 'organic_trend_discovery',
                sourceKind: 'public_platform_reference',
                sourceLabel: 'LinkedIn',
                sourceTopic: '#openai',
              },
              sourcePreviewCache: [
                {
                  contentType: 'post',
                  id: 'linkedin:openai-fallback-primary',
                  platform: 'linkedin',
                  sourceClassification: {
                    capturedAt: '2026-06-09T00:00:00.000Z',
                    confidence: 'low',
                    freshnessWindowDays: 7,
                    intendedUse: 'organic_trend_discovery',
                    sourceKind: 'public_platform_reference',
                    sourceLabel: 'LinkedIn',
                    sourceTopic: '#openai',
                  },
                  sourceUrl: 'https://www.linkedin.com/company/openai/',
                  title: 'OpenAI public reference',
                },
              ],
              sourcePreviewState: 'fallback',
            },
            platform: 'linkedin',
            topic: '#openai',
            viralityScore: 42,
          } as never),
        ],
      });

      const result = await service.getTrendContent('org-1', 'brand-1');

      expect(result.items).toEqual([]);
    });

    it('returns an empty feed when the trend corpus is empty (no synthetic seed)', async () => {
      const result = await service.getTrendContent(undefined, undefined, {
        limit: 10,
      });

      expect(result.items).toEqual([]);
      expect(result.totalTrends).toBe(0);
    });

    it.each([
      'instagram',
      'linkedin',
      'reddit',
      'tiktok',
      'twitter',
      'youtube',
    ])(
      'returns empty platform feed for %s when the corpus is empty',
      async (platform) => {
        const result = await service.getTrendContent(undefined, undefined, {
          limit: 10,
          platform,
        });

        expect(result.items).toEqual([]);
      },
    );
  });

  describe('getTrendsWithAccessControl', () => {
    it('reads the global market without applying the selected brand’s relevance filter', async () => {
      vi.spyOn(service, 'getConnectedPlatforms').mockResolvedValue([]);
      const getTrends = vi
        .spyOn(service, 'getTrends')
        .mockResolvedValue([
          new TrendEntity({ ...mockTrend, requiresAuth: false } as never),
        ]);
      const preferences = (
        service as unknown as {
          trendPreferencesService: TrendPreferencesService;
        }
      ).trendPreferencesService;
      const getPreferences = vi.spyOn(preferences, 'getPreferences');
      const result = await service.getTrendsWithAccessControl(
        mockOrganizationId,
        mockBrandId,
        'twitter',
        { relevance: 'market' },
      );
      expect(getTrends).toHaveBeenCalledWith(undefined, undefined, 'twitter', {
        allowFetchIfMissing: false,
      });
      expect(getPreferences).not.toHaveBeenCalled();
      expect(result.trends[0].requiresAuth).toBe(false);
    });

    it('keeps topics seen only once or twice out of the market view', async () => {
      vi.spyOn(service, 'getConnectedPlatforms').mockResolvedValue([]);
      vi.spyOn(service, 'getTrends').mockResolvedValue(
        [
          { mentions: 2_500_000, topic: 'Thanksgiving' },
          { mentions: 2, topic: 'fun' },
          { mentions: 1, topic: 'instadaily' },
          { mentions: MARKET_MIN_TREND_MENTIONS, topic: 'at the floor' },
        ].map(
          (trend) =>
            new TrendEntity({
              ...mockTrend,
              ...trend,
              requiresAuth: false,
            } as never),
        ),
      );

      const result = await service.getTrendsWithAccessControl(
        mockOrganizationId,
        mockBrandId,
        undefined,
        { relevance: 'market' },
      );

      expect(result.trends.map((trend) => trend.topic)).toEqual([
        'Thanksgiving',
        'at the floor',
      ]);
    });

    it('keeps tags everyone uses and repeated topics out of the market view', async () => {
      vi.spyOn(service, 'getConnectedPlatforms').mockResolvedValue([]);
      vi.spyOn(service, 'getTrends').mockResolvedValue(
        [
          { mentions: 2_500_000, platform: 'twitter', topic: 'Thanksgiving' },
          { mentions: 6, platform: 'instagram', topic: 'reels' },
          { mentions: 6, platform: 'instagram', topic: '#Explorepage' },
          { mentions: 9, platform: 'instagram', topic: 'cozy gaming' },
          { mentions: 8, platform: 'instagram', topic: 'Cozy Gaming' },
          { mentions: 7, platform: 'tiktok', topic: 'cozy gaming' },
        ].map(
          (trend) =>
            new TrendEntity({
              ...mockTrend,
              ...trend,
              requiresAuth: false,
            } as never),
        ),
      );

      const result = await service.getTrendsWithAccessControl(
        mockOrganizationId,
        mockBrandId,
        undefined,
        { relevance: 'market' },
      );

      expect(
        result.trends.map((trend) => `${trend.platform}:${trend.topic}`),
      ).toEqual([
        'twitter:Thanksgiving',
        'instagram:cozy gaming',
        'tiktok:cozy gaming',
      ]);
    });

    it('drops a repeated topic by its in-window row, not its newest row', async () => {
      const now = Date.now();
      vi.spyOn(service, 'getConnectedPlatforms').mockResolvedValue([]);
      vi.spyOn(service, 'getTrends').mockResolvedValue(
        [
          {
            createdAt: new Date(now - 24 * 60 * 60 * 1000),
            mentions: 9,
            topic: 'cozy gaming',
            updatedAt: new Date(now - 48 * 60 * 60 * 1000),
          },
          {
            createdAt: new Date(now - 48 * 60 * 60 * 1000),
            mentions: 8,
            topic: 'Cozy Gaming',
            updatedAt: new Date(now - 60 * 60 * 1000),
          },
        ].map(
          (trend) =>
            new TrendEntity({
              ...mockTrend,
              ...trend,
              platform: 'instagram',
              requiresAuth: false,
            } as never),
        ),
      );

      const result = await service.getTrendsWithAccessControl(
        mockOrganizationId,
        mockBrandId,
        undefined,
        { relevance: 'market', timeframe: Timeframe.H24 },
      );

      expect(result.trends.map((trend) => trend.topic)).toEqual([
        'Cozy Gaming',
      ]);
    });

    it('keeps expired last-good topics out of brand discovery', async () => {
      prisma.trend.findMany.mockResolvedValue([
        makePrismaTrendDoc({
          expiresAt: new Date('2026-01-01T00:00:00.000Z').toISOString(),
          isCurrent: false,
          platform: 'twitter',
          topic: '#LastGood',
          viralityScore: 88,
        }),
      ]);

      const result = await service.getTrendsWithAccessControl(
        undefined,
        undefined,
        'twitter',
      );

      expect(result.trends).toEqual([]);
    });

    it('applies brand-scoped preferences when the active brand has its own record', async () => {
      const trendPreferencesService = (
        service as unknown as {
          trendPreferencesService: TrendPreferencesService;
        }
      ).trendPreferencesService;
      const trendFilteringService = (
        service as unknown as {
          trendFilteringService: TrendFilteringService;
        }
      ).trendFilteringService;

      vi.spyOn(service, 'getConnectedPlatforms').mockResolvedValue(['twitter']);
      vi.spyOn(service, 'getTrends').mockResolvedValue([
        new TrendEntity(mockTrend as never),
      ]);

      const getPreferencesSpy = vi
        .spyOn(trendPreferencesService, 'getPreferences')
        .mockResolvedValue({
          categories: ['ai'],
          hashtags: ['#agent'],
          keywords: ['workflow'],
          platforms: ['twitter'],
        } as never);
      const filterByPreferencesSpy = vi
        .spyOn(trendFilteringService, 'filterTrendsByBrandDescription')
        .mockImplementation((trends) => trends);

      await service.getTrendsWithAccessControl(mockOrganizationId, mockBrandId);

      expect(getPreferencesSpy).toHaveBeenCalledWith(
        mockOrganizationId,
        mockBrandId,
      );
      expect(filterByPreferencesSpy).toHaveBeenCalledWith(
        expect.any(Array),
        'AI marketing workflow ai #agent',
        true,
      );
    });

    it('falls back to org defaults when the active brand has no override', async () => {
      const trendPreferencesService = (
        service as unknown as {
          trendPreferencesService: TrendPreferencesService;
        }
      ).trendPreferencesService;
      const trendFilteringService = (
        service as unknown as {
          trendFilteringService: TrendFilteringService;
        }
      ).trendFilteringService;

      vi.spyOn(service, 'getConnectedPlatforms').mockResolvedValue(['twitter']);
      vi.spyOn(service, 'getTrends').mockResolvedValue([
        new TrendEntity(mockTrend as never),
      ]);

      const getPreferencesSpy = vi
        .spyOn(trendPreferencesService, 'getPreferences')
        .mockResolvedValue({
          categories: ['org-default'],
          hashtags: [],
          keywords: ['baseline'],
          platforms: ['twitter'],
        } as never);
      const filterByPreferencesSpy = vi
        .spyOn(trendFilteringService, 'filterTrendsByBrandDescription')
        .mockImplementation((trends) => trends);

      await service.getTrendsWithAccessControl(mockOrganizationId, mockBrandId);

      expect(getPreferencesSpy).toHaveBeenCalledWith(
        mockOrganizationId,
        mockBrandId,
      );
      expect(filterByPreferencesSpy).toHaveBeenCalledWith(
        expect.any(Array),
        'AI marketing baseline org-default',
        true,
      );
    });

    it('does not leak one brand preference set into another brand request', async () => {
      const trendPreferencesService = (
        service as unknown as {
          trendPreferencesService: TrendPreferencesService;
        }
      ).trendPreferencesService;
      const trendFilteringService = (
        service as unknown as {
          trendFilteringService: TrendFilteringService;
        }
      ).trendFilteringService;
      const brandAId = mockBrandId;
      const brandBId = testId('brandb');

      vi.spyOn(service, 'getConnectedPlatforms').mockResolvedValue(['twitter']);
      vi.spyOn(service, 'getTrends').mockResolvedValue([
        new TrendEntity(mockTrend as never),
      ]);

      const getPreferencesSpy = vi
        .spyOn(trendPreferencesService, 'getPreferences')
        .mockImplementation(async (_organizationId, activeBrandId) => {
          if (activeBrandId === brandAId) {
            return {
              categories: ['brand-a'],
              hashtags: [],
              keywords: ['alpha'],
              platforms: ['twitter'],
            } as never;
          }

          if (activeBrandId === brandBId) {
            return {
              categories: ['brand-b'],
              hashtags: [],
              keywords: ['beta'],
              platforms: ['twitter'],
            } as never;
          }

          return null;
        });
      const filterByPreferencesSpy = vi
        .spyOn(trendFilteringService, 'filterTrendsByBrandDescription')
        .mockImplementation((trends) => trends);

      await service.getTrendsWithAccessControl(mockOrganizationId, brandAId);
      await service.getTrendsWithAccessControl(mockOrganizationId, brandBId);

      expect(getPreferencesSpy).toHaveBeenNthCalledWith(
        1,
        mockOrganizationId,
        brandAId,
      );
      expect(getPreferencesSpy).toHaveBeenNthCalledWith(
        2,
        mockOrganizationId,
        brandBId,
      );
      expect(filterByPreferencesSpy).toHaveBeenNthCalledWith(
        1,
        expect.any(Array),
        'AI marketing alpha brand-a',
        true,
      );
      expect(filterByPreferencesSpy).toHaveBeenNthCalledWith(
        2,
        expect.any(Array),
        'AI marketing beta brand-b',
        true,
      );
    });
  });

  describe('getBrandNicheTrends', () => {
    const nicheTrend = (platform: string, topic: string) =>
      new TrendEntity({
        ...mockTrend,
        platform,
        requiresAuth: false,
        topic,
      } as never);
    const feed = [
      nicheTrend('twitter', 'Spanish election results'),
      nicheTrend('twitter', 'NFL playoff picture'),
      nicheTrend('twitter', 'AI video tools are changing ads'),
    ];

    function arrange(options: {
      brand?: Record<string, unknown> | null;
      preferences?: Record<string, unknown> | null;
    }) {
      const brandsService = (
        service as unknown as {
          brandsService: { findOne: ReturnType<typeof vi.fn> };
        }
      ).brandsService;
      brandsService.findOne.mockResolvedValue(
        options.brand === undefined
          ? { description: null, id: mockBrandId, label: 'Genfeed' }
          : options.brand,
      );
      const preferences = (
        service as unknown as {
          trendPreferencesService: TrendPreferencesService;
        }
      ).trendPreferencesService;
      vi.spyOn(preferences, 'getPreferences').mockResolvedValue(
        (options.preferences ?? null) as never,
      );
      vi.spyOn(service, 'getConnectedPlatforms').mockResolvedValue([]);
      return vi.spyOn(service, 'getTrends').mockResolvedValue(feed);
    }

    it('returns only the trends that match the brand niche', async () => {
      arrange({ preferences: { keywords: ['ai video'] } });

      const result = await service.getBrandNicheTrends(
        mockOrganizationId,
        mockBrandId,
        ['twitter'],
      );

      expect(result?.brand).toEqual({ id: mockBrandId, label: 'Genfeed' });
      expect(result?.terms).toEqual(['ai video']);
      expect(result?.trends.map((trend) => trend.topic)).toEqual([
        'AI video tools are changing ads',
      ]);
    });

    it('returns an empty list, not the market feed, when nothing matches the niche', async () => {
      arrange({ preferences: { keywords: ['gardening'] } });

      const result = await service.getBrandNicheTrends(
        mockOrganizationId,
        mockBrandId,
        ['twitter'],
      );

      expect(result?.terms).toEqual(['gardening']);
      expect(result?.trends).toEqual([]);
    });

    it('returns an empty list without reading trends when the brand has no niche', async () => {
      const getTrends = arrange({ preferences: null });

      const result = await service.getBrandNicheTrends(
        mockOrganizationId,
        mockBrandId,
        ['twitter'],
      );

      expect(result?.terms).toEqual([]);
      expect(result?.trends).toEqual([]);
      expect(getTrends).not.toHaveBeenCalled();
    });

    it('returns null for a brand that is not in the organization', async () => {
      arrange({ brand: null });

      await expect(
        service.getBrandNicheTrends(mockOrganizationId, mockBrandId, [
          'twitter',
        ]),
      ).resolves.toBeNull();
    });

    it('reads the niche terms of a brand, none for a missing brand', async () => {
      arrange({ preferences: { hashtags: ['#aivideo'] } });
      await expect(
        service.getBrandNicheTerms(mockOrganizationId, mockBrandId),
      ).resolves.toEqual(['aivideo']);

      arrange({ brand: null });
      await expect(
        service.getBrandNicheTerms(mockOrganizationId, mockBrandId),
      ).resolves.toEqual([]);
    });
  });

  describe('calculateViralityScore', () => {
    it('should calculate virality score correctly', () => {
      const trendData = {
        growthRate: 60,
        mentions: 5000000,
        metadata: {},
        platform: 'tiktok',
        topic: 'AI',
      };

      const score = service.calculateViralityScore(trendData);

      expect(score).toBeGreaterThanOrEqual(59);
      expect(score).toBeLessThanOrEqual(65);
    });

    it('should cap score at 100', () => {
      const trendData = {
        growthRate: 100,
        mentions: 50000000,
        metadata: {},
        platform: 'tiktok',
        topic: 'Viral',
      };

      const score = service.calculateViralityScore(trendData);

      expect(score).toBeLessThanOrEqual(100);
    });

    it('should handle zero mentions', () => {
      const trendData = {
        growthRate: 50,
        mentions: 0,
        metadata: {},
        platform: 'tiktok',
        topic: 'New',
      };

      const score = service.calculateViralityScore(trendData);

      expect(score).toBeGreaterThanOrEqual(31);
      expect(score).toBeLessThanOrEqual(37);
    });
  });

  describe('getTrends', () => {
    it('should return cached trends when prisma.trend.findMany returns active docs', async () => {
      const doc = makePrismaTrendDoc();
      prisma.trend.findMany.mockResolvedValue([doc]);

      const result = await service.getTrends(mockOrganizationId, mockBrandId);

      expect(result).toHaveLength(1);
      expect(prisma.trend.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            brandId: mockBrandId,
            isDeleted: false,
            organizationId: mockOrganizationId,
          }),
        }),
      );
    });

    it('should filter by platform when specified', async () => {
      const tikTokDoc = makePrismaTrendDoc({ platform: 'tiktok' });
      const instagramDoc = makePrismaTrendDoc({ platform: 'instagram' });
      prisma.trend.findMany.mockImplementation(
        ({ where }: { where: { platform?: string } }) =>
          Promise.resolve(
            [tikTokDoc, instagramDoc].filter(
              (doc) => !where.platform || doc.platform === where.platform,
            ),
          ),
      );

      const result = await service.getTrends(
        mockOrganizationId,
        mockBrandId,
        'tiktok',
      );

      expect(result).toHaveLength(1);
      expect(result[0].platform).toBe('tiktok');
    });

    it('should return [] (not bootstrap) when cache is missing and fetching is disabled', async () => {
      prisma.trend.findMany.mockResolvedValue([]);

      const fetchAndCacheTrendsSpy = vi.spyOn(service, 'fetchAndCacheTrends');

      const result = await service.getTrends(
        mockOrganizationId,
        mockBrandId,
        undefined,
        {
          allowFetchIfMissing: false,
        },
      );

      // Must be empty so callers can detect a real cache-miss and trigger live fetch
      expect(result).toEqual([]);
      expect(fetchAndCacheTrendsSpy).not.toHaveBeenCalled();
    });

    it('keeps an omitted fetch policy cache-only', async () => {
      prisma.trend.findMany.mockResolvedValue([]);

      const fetchAndCacheTrendsSpy = vi.spyOn(service, 'fetchAndCacheTrends');

      const result = await service.getTrends(mockOrganizationId, mockBrandId);

      expect(result).toEqual([]);
      expect(fetchAndCacheTrendsSpy).not.toHaveBeenCalled();
    });

    it.each([
      'instagram',
      'linkedin',
      'reddit',
      'tiktok',
      'twitter',
      'youtube',
    ])(
      'should return [] for %s when cache is missing and fetching is disabled',
      async (platform) => {
        prisma.trend.findMany.mockResolvedValue([]);

        const result = await service.getTrends(
          mockOrganizationId,
          mockBrandId,
          platform,
          {
            allowFetchIfMissing: false,
          },
        );

        // Empty signal allows callers to detect cache-miss and perform live fetch
        expect(result).toEqual([]);
      },
    );

    it('should return no synthetic seed when cache is missing and live fetch also returns nothing', async () => {
      prisma.trend.findMany.mockResolvedValue([]);

      const fetchAndCacheTrendsSpy = vi
        .spyOn(service, 'fetchAndCacheTrends')
        .mockResolvedValue([]);

      const result = await service.getTrends(
        mockOrganizationId,
        mockBrandId,
        undefined,
        {
          allowFetchIfMissing: true,
        },
      );

      // The prelaunch/bootstrap corpus is hard-cut: a real live-fetch attempt
      // that yields nothing surfaces an empty feed, never synthetic rows.
      expect(fetchAndCacheTrendsSpy).toHaveBeenCalled();
      expect(result).toEqual([]);
    });

    it('should fall back to global cached trends when tenant-scoped trends are missing', async () => {
      const globalDoc = makePrismaTrendDoc();
      prisma.trend.findMany
        .mockResolvedValueOnce([]) // tenant-scoped = empty
        .mockResolvedValueOnce([globalDoc]); // global = has data

      const result = await service.getTrends(
        mockOrganizationId,
        mockBrandId,
        undefined,
        {
          allowFetchIfMissing: false,
        },
      );

      expect(result).toHaveLength(1);
      // First call: tenant-scoped
      expect(prisma.trend.findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: expect.objectContaining({
            brandId: mockBrandId,
            organizationId: mockOrganizationId,
          }),
        }),
      );
      // Second call: global fallback
      expect(prisma.trend.findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: expect.objectContaining({
            brandId: null,
            organizationId: null,
          }),
        }),
      );
    });

    it('should invoke the live fetch path only when explicitly requested', async () => {
      prisma.trend.findMany.mockResolvedValue([]);

      const fetchedTrend = new TrendEntity({
        ...mockTrend,
        platform: 'twitter',
        topic: 'Fresh live trend',
      } as never);

      const fetchAndCacheTrendsSpy = vi
        .spyOn(service, 'fetchAndCacheTrends')
        .mockResolvedValue([fetchedTrend]);

      const result = await service.getTrends(
        mockOrganizationId,
        mockBrandId,
        undefined,
        { allowFetchIfMissing: true },
      );

      expect(fetchAndCacheTrendsSpy).toHaveBeenCalledWith(
        mockOrganizationId,
        mockBrandId,
      );
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        platform: 'twitter',
        topic: 'Fresh live trend',
      });
    });
  });
});
