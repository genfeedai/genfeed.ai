import { TrendEntity } from '@api/collections/trends/entities/trend.entity';
import { TrendSourceItemsService } from '@api/collections/trends/services/modules/trend-source-items.service';
import { TrendSourcePreviewService } from '@api/collections/trends/services/modules/trend-source-preview.service';
import { TrendReferenceCorpusService } from '@api/collections/trends/services/trend-reference-corpus.service';
import { CacheService } from '@api/services/cache/cache.service';
import { ApifyService } from '@api/services/integrations/apify/services/apify.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { Test, TestingModule } from '@nestjs/testing';

const makeTrend = (overrides: Record<string, unknown> = {}): TrendEntity =>
  ({
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: new Date('2026-02-01T00:00:00.000Z'),
    id: 'trend-1',
    mentions: 1000,
    metadata: {},
    organizationId: null,
    platform: 'instagram',
    requiresAuth: false,
    topic: 'AI trends',
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    viralityScore: 80,
    ...overrides,
  }) as unknown as TrendEntity;

describe('TrendSourcePreviewService', () => {
  let service: TrendSourcePreviewService;
  let sourceItems: TrendSourceItemsService;
  let logger: {
    debug: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };
  let cache: {
    claimOnce: ReturnType<typeof vi.fn>;
    generateKey: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
    set: ReturnType<typeof vi.fn>;
    invalidateByTags: ReturnType<typeof vi.fn>;
  };
  let apify: { [key: string]: ReturnType<typeof vi.fn> };
  let prisma: {
    trend: {
      findFirst: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
  };

  beforeEach(async () => {
    apify = {
      searchInstagramByHashtag: vi.fn().mockResolvedValue([]),
      searchTikTokByHashtag: vi.fn().mockResolvedValue([]),
    };
    cache = {
      claimOnce: vi.fn().mockResolvedValue('claimed'),
      generateKey: vi.fn((...args: unknown[]) => args.join(':')),
      get: vi.fn().mockResolvedValue(null),
      invalidateByTags: vi.fn().mockResolvedValue(1),
      set: vi.fn().mockResolvedValue(true),
    };
    logger = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };
    prisma = {
      trend: {
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TrendSourcePreviewService,
        TrendSourceItemsService,
        { provide: ApifyService, useValue: apify },
        {
          provide: TwitterService,
          useValue: { searchRecentTweets: vi.fn().mockResolvedValue([]) },
        },
        { provide: PrismaService, useValue: prisma },
        { provide: LoggerService, useValue: logger },
        { provide: CacheService, useValue: cache },
        {
          provide: TrendReferenceCorpusService,
          useValue: {
            annotateSourceItemsWithReferenceIds: vi.fn(async (items) => items),
          },
        },
      ],
    }).compile();

    service = module.get(TrendSourcePreviewService);
    sourceItems = module.get(TrendSourceItemsService);
  });

  describe('getAnnotatedSourceItems', () => {
    it('annotates only saved observed items without starting collection', async () => {
      const fetchSpy = vi.spyOn(sourceItems, 'fetchTrendSourceItems');
      const observed = {
        contentType: 'post',
        id: 'live-1',
        platform: 'instagram',
        sourceUrl: 'https://live',
        publishedAt: '2025-12-01T00:00:00.000Z',
      };
      const result = await service.getAnnotatedSourceItems(
        makeTrend({ metadata: { sourcePreviewCache: [observed] } }),
        5,
      );
      expect(result).toEqual([observed]);
      expect(fetchSpy).not.toHaveBeenCalled();
    });
    it('returns an empty saved preview without synthesizing or collecting', async () => {
      const fetchSpy = vi.spyOn(sourceItems, 'fetchTrendSourceItems');
      const result = await service.getAnnotatedSourceItems(
        makeTrend({
          metadata: { sampleContent: 's', urls: ['https://fallback'] },
        }),
        5,
      );
      expect(result).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  it('returns an empty detail preview without manufacturing or collecting posts', async () => {
    const fetchSpy = vi.spyOn(sourceItems, 'fetchTrendSourceItems');
    const result = await service.buildTrendDiscoveryItem(
      makeTrend({
        metadata: {
          urls: ['https://example.com'],
          sampleContent: 'not a post',
        },
      }),
    );
    expect(result.sourcePreview).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  describe('getTrendContent', () => {
    const trendA = makeTrend({
      id: 'a',
      metadata: {
        sourcePreviewCache: [
          {
            contentType: 'post',
            id: 'a-1',
            platform: 'instagram',
            sourceUrl: 'https://a',
          },
        ],
        sourcePreviewState: 'live',
      },
      viralityScore: 90,
    });
    const trendB = makeTrend({
      id: 'b',
      metadata: {
        sourcePreviewCache: [
          {
            contentType: 'post',
            id: 'b-1',
            platform: 'instagram',
            sourceUrl: 'https://b',
          },
        ],
        sourcePreviewState: 'live',
      },
      viralityScore: 50,
    });

    it('returns the cached payload without loading access control', async () => {
      cache.get.mockResolvedValue({ items: ['cached'] });
      const loadAccessControl = vi.fn();

      const result = await service.getTrendContent({}, {}, loadAccessControl);

      expect(result).toEqual({ items: ['cached'] });
      expect(loadAccessControl).not.toHaveBeenCalled();
    });

    it('shares the organization feed only with a key of the brand it was built for', async () => {
      const stored = new Map<unknown, unknown>([
        ['trends:content:v3:org:brand-a:all:30', { items: ['cached'] }],
        ['trends:content:v3:org:global:all:30', { items: ['cached'] }],
      ]);
      cache.get.mockImplementation(async (key: string) => stored.get(key));
      cache.set.mockImplementation(async (key: string, value: unknown) => {
        stored.set(key, value);
        return true;
      });
      const loadAccessControl = async () => ({
        connectedPlatforms: [],
        lockedPlatforms: [],
        trends: [],
      });

      await runWithBrandLimit(['brand-a'], async () => {
        await expect(
          service.getTrendContent(
            { brandId: 'brand-a', organizationId: 'org' },
            {},
            loadAccessControl,
          ),
        ).resolves.toEqual({ items: ['cached'] });
        await expect(
          service.getTrendContent(
            { organizationId: 'org' },
            {},
            loadAccessControl,
          ),
        ).resolves.toMatchObject({ items: [], totalTrends: 0 });
      });

      expect(stored.get('trends:content:v3:org:global:all:30')).toEqual({
        items: ['cached'],
      });
    });

    it('builds, ranks, and caches the feed on a cache miss', async () => {
      const loadAccessControl = vi.fn().mockResolvedValue({
        connectedPlatforms: [],
        lockedPlatforms: [],
        trends: [trendB, trendA],
      });

      const result = await service.getTrendContent(
        { organizationId: 'org' },
        { limit: 10 },
        loadAccessControl,
      );

      expect(result.items.map((i) => i.id)).toEqual(['a-1', 'b-1']);
      expect(result.items.map((i) => i.contentRank)).toEqual([1, 2]);
      expect(result.totalTrends).toBe(2);
      expect(cache.set).toHaveBeenCalledOnce();
      expect(cache.generateKey).toHaveBeenCalledWith(
        'trends:content:v3',
        'org',
        'global',
        'all',
        10,
      );
    });

    it('hydrates a global preview without persisting it during a tenant refresh', async () => {
      vi.spyOn(sourceItems, 'fetchTrendSourceItems').mockResolvedValue([]);
      const loadAccessControl = vi.fn().mockResolvedValue({
        connectedPlatforms: [],
        lockedPlatforms: [],
        trends: [makeTrend({ organizationId: null })],
      });

      const result = await service.getTrendContent(
        { organizationId: 'org-1' },
        { refresh: true },
        loadAccessControl,
      );

      expect(result.totalTrends).toBe(1);
      expect(prisma.trend.findFirst).not.toHaveBeenCalled();
      expect(prisma.trend.update).not.toHaveBeenCalled();
    });

    it('dedupes items that share a source url and unions matched trends', async () => {
      const shared = (id: string, topic: string, virality: number) =>
        makeTrend({
          id,
          metadata: {
            sourcePreviewCache: [
              {
                contentType: 'post',
                id: `${id}-1`,
                platform: 'instagram',
                sourceUrl: 'https://shared',
              },
            ],
            sourcePreviewState: 'live',
          },
          topic,
          viralityScore: virality,
        });

      const loadAccessControl = vi.fn().mockResolvedValue({
        connectedPlatforms: [],
        lockedPlatforms: [],
        trends: [shared('a', 'Topic A', 90), shared('b', 'Topic B', 50)],
      });

      const result = await service.getTrendContent({}, {}, loadAccessControl);

      expect(result.items).toHaveLength(1);
      expect([...result.items[0].matchedTrends].sort()).toEqual([
        'Topic A',
        'Topic B',
      ]);
    });
  });

  describe('precomputeTrendSourcePreview', () => {
    it('passes through trends on non-content-feed platforms untouched', async () => {
      const trend = makeTrend({ platform: 'pinterest' });

      const [result] = await service.precomputeTrendSourcePreview([trend], {
        writeScope: { organizationId: null },
      });

      expect(result).toBe(trend);
    });

    it('skips a content-feed trend that already has a cached preview (no force)', async () => {
      const fetchSpy = vi.spyOn(sourceItems, 'fetchTrendSourceItems');
      const trend = makeTrend({
        metadata: {
          sourcePreviewCache: [
            {
              contentType: 'post',
              id: 'cached-1',
              platform: 'instagram',
              sourceUrl: 'https://cached',
            },
          ],
        },
      });

      const [result] = await service.precomputeTrendSourcePreview([trend], {
        writeScope: { organizationId: null },
      });

      expect(result).toBe(trend);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('resolves and persists a preview when the cache is empty', async () => {
      prisma.trend.findFirst.mockResolvedValue({
        data: { growthRate: 12, mentions: 800 },
      });
      vi.spyOn(sourceItems, 'fetchTrendSourceItems').mockResolvedValue([
        {
          contentType: 'post',
          id: 'live-1',
          platform: 'instagram',
          sourceUrl: 'https://live',
        },
      ]);
      const trend = makeTrend({ metadata: { hashtags: ['#AI'] } });

      const [result] = await service.precomputeTrendSourcePreview([trend], {
        force: true,
        writeScope: { organizationId: null },
      });

      expect(result.metadata?.sourcePreviewCache).toEqual([
        expect.objectContaining({ id: 'live-1' }),
      ]);
      expect(result.metadata?.sourcePreviewState).toBe('live');
      expect(prisma.trend.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'trend-1',
          isDeleted: false,
          organizationId: null,
        },
        select: { data: true },
      });
      expect(prisma.trend.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            data: expect.objectContaining({
              growthRate: 12,
              metadata: expect.objectContaining({
                hashtags: ['#AI'],
                sourcePreviewCache: [expect.objectContaining({ id: 'live-1' })],
                sourcePreviewCachedAt: expect.any(String),
                sourcePreviewState: 'live',
              }),
              mentions: 800,
            }),
          },
          where: {
            id: 'trend-1',
            isDeleted: false,
            organizationId: null,
          },
        }),
      );
    });

    it('preserves tenant scope while persisting a preview', async () => {
      prisma.trend.findFirst.mockResolvedValue({ data: {} });
      vi.spyOn(sourceItems, 'fetchTrendSourceItems').mockResolvedValue([]);
      const trend = makeTrend({ organizationId: 'org-1' });

      await service.precomputeTrendSourcePreview([trend], {
        force: true,
        writeScope: { organizationId: 'org-1' },
      });

      const expectedWhere = {
        id: 'trend-1',
        isDeleted: false,
        organizationId: 'org-1',
      };
      expect(prisma.trend.findFirst).toHaveBeenCalledWith({
        where: expectedWhere,
        select: { data: true },
      });
      expect(prisma.trend.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            data: expect.objectContaining({
              metadata: expect.objectContaining({
                sourcePreviewCache: [],
                sourcePreviewCachedAt: expect.any(String),
                sourcePreviewState: 'empty',
              }),
            }),
          },
          where: expectedWhere,
        }),
      );
    });

    it('hydrates a global trend without persisting outside the tenant write scope', async () => {
      vi.spyOn(sourceItems, 'fetchTrendSourceItems').mockResolvedValue([]);
      const trend = makeTrend({ organizationId: null });

      const [result] = await service.precomputeTrendSourcePreview([trend], {
        force: true,
        writeScope: { organizationId: 'org-1' },
      });

      expect(result.metadata?.sourcePreviewState).toBe('empty');
      expect(prisma.trend.findFirst).not.toHaveBeenCalled();
      expect(prisma.trend.update).not.toHaveBeenCalled();
    });

    it.each([
      { label: 'missing', organizationId: undefined },
      { label: 'empty', organizationId: '' },
    ])(
      'rejects a $label organization scope instead of treating it as global',
      async ({ organizationId }) => {
        vi.spyOn(sourceItems, 'fetchTrendSourceItems').mockResolvedValue([]);
        // Runtime entities can be malformed despite the stricter TrendEntity type.
        const trend = makeTrend({ organizationId });

        await expect(
          service.precomputeTrendSourcePreview([trend], {
            force: true,
            writeScope: { organizationId: null },
          }),
        ).rejects.toThrow('scopedWhere: organizationId is required');
        expect(prisma.trend.findFirst).not.toHaveBeenCalled();
        expect(prisma.trend.update).not.toHaveBeenCalled();
      },
    );

    it('warns and skips the update when the scoped trend row is missing', async () => {
      vi.spyOn(sourceItems, 'fetchTrendSourceItems').mockResolvedValue([]);
      const trend = makeTrend({ organizationId: 'org-1' });

      await service.precomputeTrendSourcePreview([trend], {
        force: true,
        writeScope: { organizationId: 'org-1' },
      });

      expect(logger.warn).toHaveBeenCalledWith(
        'Skipped trend source preview persistence because the trend row was not found',
        { organizationId: 'org-1', trendId: 'trend-1' },
      );
      expect(prisma.trend.update).not.toHaveBeenCalled();
    });
  });

  describe('precomputeTrendSourcePreview cost containment', () => {
    const makeUncachedTrends = (count: number): TrendEntity[] =>
      Array.from({ length: count }, (_, index) =>
        makeTrend({ id: `trend-${index}`, metadata: { hashtags: ['#AI'] } }),
      );

    it('leaves a recently cached preview alone even when force is set', async () => {
      const fetchSpy = vi.spyOn(sourceItems, 'fetchTrendSourceItems');
      const trend = makeTrend({
        metadata: {
          sourcePreviewCache: [
            {
              contentType: 'post',
              id: 'cached-1',
              platform: 'instagram',
              sourceUrl: 'https://cached',
            },
          ],
          sourcePreviewCachedAt: new Date().toISOString(),
        },
      });

      const [result] = await service.precomputeTrendSourcePreview([trend], {
        force: true,
        writeScope: { organizationId: null },
      });

      expect(result).toBe(trend);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('re-fetches a forced preview once it is older than the refresh floor', async () => {
      const fetchSpy = vi
        .spyOn(sourceItems, 'fetchTrendSourceItems')
        .mockResolvedValue([]);
      const trend = makeTrend({
        metadata: {
          sourcePreviewCache: [
            {
              contentType: 'post',
              id: 'cached-1',
              platform: 'instagram',
              sourceUrl: 'https://cached',
            },
          ],
          sourcePreviewCachedAt: new Date(
            Date.now() - 48 * 60 * 60 * 1000,
          ).toISOString(),
        },
      });

      await service.precomputeTrendSourcePreview([trend], {
        force: true,
        writeScope: { organizationId: null },
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('caps how many trends can trigger a live Apify run in one batch', async () => {
      const fetchSpy = vi
        .spyOn(sourceItems, 'fetchTrendSourceItems')
        .mockResolvedValue([]);

      const trends = makeUncachedTrends(40);
      const results = await service.precomputeTrendSourcePreview(trends, {
        force: true,
        writeScope: { organizationId: null },
      });

      expect(results).toHaveLength(trends.length);
      expect(fetchSpy.mock.calls.length).toBeLessThan(trends.length);
    });

    it('spends its few live runs on the most viral trends first', async () => {
      const fetchSpy = vi
        .spyOn(sourceItems, 'fetchTrendSourceItems')
        .mockResolvedValue([]);
      const trends = Array.from({ length: 10 }, (_, index) =>
        makeTrend({
          id: `trend-${index}`,
          metadata: { hashtags: ['#AI'] },
          viralityScore: index * 10,
        }),
      );

      await service.precomputeTrendSourcePreview(trends, {
        force: true,
        writeScope: { organizationId: null },
      });

      expect(fetchSpy).toHaveBeenCalledTimes(4);
      expect(
        fetchSpy.mock.calls.map(([trend]) => String(trend.id)).sort(),
      ).toEqual(['trend-6', 'trend-7', 'trend-8', 'trend-9']);
    });

    it('starts no live run when the caller asks only to hydrate', async () => {
      const fetchSpy = vi
        .spyOn(sourceItems, 'fetchTrendSourceItems')
        .mockResolvedValue([]);

      await service.precomputeTrendSourcePreview(makeUncachedTrends(10), {
        force: true,
        maxLiveFetches: 0,
        writeScope: { organizationId: null },
      });

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('logs the trends it skipped instead of silently truncating the batch', async () => {
      vi.spyOn(sourceItems, 'fetchTrendSourceItems').mockResolvedValue([]);

      await service.precomputeTrendSourcePreview(makeUncachedTrends(40), {
        force: true,
        writeScope: { organizationId: null },
      });

      expect(logger.warn).toHaveBeenCalled();
    });

    it('never runs the capped fetches all at once', async () => {
      let inFlight = 0;
      let peak = 0;
      vi.spyOn(sourceItems, 'fetchTrendSourceItems').mockImplementation(
        async () => {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          await new Promise((resolve) => setImmediate(resolve));
          inFlight -= 1;
          return [];
        },
      );

      await service.precomputeTrendSourcePreview(makeUncachedTrends(40), {
        force: true,
        writeScope: { organizationId: null },
      });

      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThanOrEqual(4);
    });
  });

  describe('getTrendContent refresh cooldown', () => {
    const uncachedTrend = () =>
      makeTrend({ metadata: { hashtags: ['#AI'] }, organizationId: null });

    it('serves the cached payload when the scope already refreshed recently', async () => {
      cache.claimOnce.mockResolvedValue('duplicate');
      cache.get.mockResolvedValue({
        connectedPlatforms: [],
        items: [],
        latestTrendAt: null,
        lockedPlatforms: [],
        totalTrends: 0,
      });
      const fetchSpy = vi
        .spyOn(sourceItems, 'fetchTrendSourceItems')
        .mockResolvedValue([]);

      await service.getTrendContent(
        { organizationId: 'org-1' },
        { refresh: true },
        vi.fn().mockResolvedValue({
          connectedPlatforms: [],
          lockedPlatforms: [],
          trends: [uncachedTrend()],
        }),
      );

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('claims the cooldown before refreshing saved content', async () => {
      vi.spyOn(sourceItems, 'fetchTrendSourceItems').mockResolvedValue([]);

      const content = await service.getTrendContent(
        { organizationId: 'org-1' },
        { refresh: true },
        vi.fn().mockResolvedValue({
          connectedPlatforms: [],
          lockedPlatforms: [],
          trends: [uncachedTrend()],
        }),
      );

      expect(content.totalTrends).toBe(1);
      expect(cache.claimOnce).toHaveBeenCalledTimes(1);
      const [key, ttl] = cache.claimOnce.mock.calls[0];
      expect(key).toContain('org-1');
      expect(ttl).toBeGreaterThan(0);
    });

    it('does not claim a cooldown for a plain read', async () => {
      const content = await service.getTrendContent(
        { organizationId: 'org-1' },
        {},
        vi.fn().mockResolvedValue({
          connectedPlatforms: [],
          lockedPlatforms: [],
          trends: [],
        }),
      );

      expect(content.totalTrends).toBe(0);

      expect(cache.claimOnce).not.toHaveBeenCalled();
    });

    it('refreshes saved reads without collection when Redis is down', async () => {
      cache.claimOnce.mockResolvedValue('unavailable');
      const fetchSpy = vi
        .spyOn(sourceItems, 'fetchTrendSourceItems')
        .mockResolvedValue([]);

      await service.getTrendContent(
        { organizationId: 'org-1' },
        { refresh: true },
        vi.fn().mockResolvedValue({
          connectedPlatforms: [],
          lockedPlatforms: [],
          trends: [uncachedTrend()],
        }),
      );

      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });
});
