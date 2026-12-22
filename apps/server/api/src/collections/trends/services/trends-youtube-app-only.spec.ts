import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { TrendAnalysisService } from '@api/collections/trends/services/modules/trend-analysis.service';
import { TrendCorpusFreshnessService } from '@api/collections/trends/services/modules/trend-corpus-freshness.service';
import { TrendFetchService } from '@api/collections/trends/services/modules/trend-fetch.service';
import { TrendFilteringService } from '@api/collections/trends/services/modules/trend-filtering.service';
import { TrendQueryService } from '@api/collections/trends/services/modules/trend-query.service';
import { TrendSourcePreviewService } from '@api/collections/trends/services/modules/trend-source-preview.service';
import { TrendVideoService } from '@api/collections/trends/services/modules/trend-video.service';
import { TrendReferenceCorpusService } from '@api/collections/trends/services/trend-reference-corpus.service';
import { TrendsService } from '@api/collections/trends/services/trends.service';
import { Timeframe } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

const REFUSED = { response: { code: 'youtube_app_only' } };
const PLATFORMS = ['tiktok', 'youtube', 'reddit'];
const WITHOUT_YOUTUBE = ['reddit', 'tiktok'];
const WITH_YOUTUBE = ['reddit', 'tiktok', 'youtube'];
const seenAt = new Date();
const later = new Date(Date.now() + 86_400_000);

const rowFor = (platform: string): Row => ({
  authorHandle: platform,
  brandId: null,
  canonicalUrl: `https://example.com/${platform}`,
  createdAt: seenAt,
  currentEngagementTotal: 10,
  data: {
    authorHandle: platform,
    canonicalUrl: `https://example.com/${platform}`,
    expiresAt: later.toISOString(),
    firstSeenAt: seenAt.toISOString(),
    hashtag: platform,
    lastSeenAt: seenAt.toISOString(),
    matchedTrendTopics: ['launch'],
    platform,
    topic: 'launch',
    viralScore: 80,
  },
  expiresAt: later,
  id: `${platform}-1`,
  isCurrent: true,
  isDeleted: false,
  lastSeenAt: seenAt,
  latestTrendViralityScore: 80,
  organizationId: null,
  platform,
  topic: 'launch',
  updatedAt: seenAt,
  viralityScore: 80,
});

/** Evaluates the platform, id and currency parts of a Prisma `where`. */
function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, clause]) => {
    if (key === 'AND') {
      const list = Array.isArray(clause) ? clause : [clause];
      return list.every((branch) => matches(row, branch as Where));
    }
    if (key === 'OR') {
      return (clause as Where[]).some((branch) => matches(row, branch));
    }
    if (key === 'NOT') {
      const list = Array.isArray(clause) ? clause : [clause];
      return list.every((branch) => !matches(row, branch as Where));
    }
    if (key === 'data') {
      const { equals, path } = clause as { equals: unknown; path: string[] };
      const value = (row.data as Row)[path[0]];
      return typeof equals === 'string' ? value === equals : value == null;
    }
    if (!['id', 'isCurrent', 'platform'].includes(key)) return true;
    const value = row[key];
    if (clause === null || typeof clause !== 'object') return value === clause;
    const {
      in: anyOf,
      not,
      notIn,
    } = clause as {
      in?: unknown[];
      not?: unknown;
      notIn?: unknown[];
    };
    if (anyOf) return anyOf.includes(value);
    if (notIn) return !notIn.includes(value);
    return not === undefined || value !== not;
  });
}

const platformsOf = (items: ReadonlyArray<{ platform?: unknown }>) =>
  [...new Set(items.map(({ platform }) => String(platform)))].sort();

describe('YouTube trends stay in the Genfeed app', () => {
  let rows: Row[];
  let cache: Map<string, unknown>;
  let delegate: Record<string, ReturnType<typeof vi.fn>>;
  let fetchedFrom: string[];
  let query: TrendQueryService;
  let analysis: TrendAnalysisService;
  let filtering: TrendFilteringService;
  let videos: TrendVideoService;
  let corpus: TrendReferenceCorpusService;
  let freshness: TrendCorpusFreshnessService;
  let preview: TrendSourcePreviewService;
  let fetcher: TrendFetchService;
  let trends: TrendsService;

  beforeEach(() => {
    rows = PLATFORMS.map(rowFor);
    cache = new Map();
    fetchedFrom = [];
    const find = ({ where }: { where?: Where } = {}) =>
      rows.filter((row) => matches(row, where));
    delegate = {
      findFirst: vi.fn(async (args) => find(args)[0] ?? null),
      findMany: vi.fn(async (args) => find(args)),
      groupBy: vi.fn(async (args) =>
        find(args).map((row) => ({
          _avg: { latestTrendViralityScore: 80 },
          _count: { _all: 1, id: 1 },
          _max: { lastSeenAt: seenAt },
          _sum: { currentEngagementTotal: 10 },
          authorHandle: row.authorHandle,
          platform: row.platform,
        })),
      ),
      updateMany: vi.fn(async ({ data, where }) => {
        const found = find({ where });
        for (const row of found) Object.assign(row, data);
        return { count: found.length };
      }),
    };
    const prisma = {
      $queryRaw: vi.fn(async () => []),
      trend: delegate,
      trendingHashtag: delegate,
      trendingVideo: delegate,
      trendSourceReference: delegate,
    } as never;
    const logger = createMockLogger() as never;
    const cacheService = {
      claimOnce: vi.fn(async () => 'claimed'),
      generateKey: (...parts: unknown[]) => parts.join(':'),
      get: async (key: string) => cache.get(key) ?? null,
      set: async (key: string, value: unknown) => cache.set(key, value),
    } as never;
    const refreshHealth = {
      record: vi.fn(async () => undefined),
      getHealth: vi.fn(async () =>
        PLATFORMS.map((platform) => ({
          dataset: 'trends',
          lastAttemptAt: seenAt.toISOString(),
          outcome: 'failed',
          platform,
        })),
      ),
    } as never;
    const unused = {} as never;

    query = new TrendQueryService(prisma);
    analysis = new TrendAnalysisService(prisma, logger);
    filtering = new TrendFilteringService(prisma, logger);
    videos = new TrendVideoService(
      prisma,
      logger,
      cacheService,
      unused,
      unused,
      refreshHealth,
      unused,
      unused,
    );
    freshness = new TrendCorpusFreshnessService(prisma, refreshHealth);
    corpus = new TrendReferenceCorpusService(prisma, logger, freshness, unused);
    preview = new TrendSourcePreviewService(
      prisma,
      logger,
      cacheService,
      corpus,
      unused,
    );
    fetcher = new TrendFetchService(
      prisma,
      logger,
      cacheService,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      refreshHealth,
      unused,
    );
    vi.spyOn(fetcher, 'fetchPlatformTrends').mockImplementation(
      async (platform) => {
        fetchedFrom.push(platform);
        return [];
      },
    );
    trends = new TrendsService(
      logger,
      unused,
      {
        find: async () => PLATFORMS.map((platform) => ({ platform })),
      } as never,
      { getPreferences: async () => null } as never,
      corpus,
      fetcher,
      unused,
      analysis,
      filtering,
      videos,
      query,
      preview,
      unused,
      unused,
      unused,
    );
    vi.spyOn(trends, 'getConnectedPlatforms').mockResolvedValue(PLATFORMS);
  });

  const mixedReads: Array<[string, () => Promise<string[]>]> = [
    ['trends', async () => platformsOf(await trends.getTrends())],
    [
      'viral videos',
      async () => platformsOf(await videos.getViralVideos({ limit: 10 })),
    ],
    [
      'hashtags',
      async () => platformsOf(await videos.getTrendingHashtags({ limit: 10 })),
    ],
    [
      'leaderboard',
      async () =>
        platformsOf(
          await videos.getViralLeaderboard({ timeframe: Timeframe.D7 }),
        ),
    ],
    [
      'related trends',
      async () =>
        platformsOf(await filtering.getRelatedTrends('launch', 'twitter')),
    ],
    [
      'references',
      async () =>
        platformsOf(
          (await corpus.getReferenceCorpus(undefined, undefined)).items,
        ),
    ],
    [
      'reference accounts',
      async () =>
        platformsOf((await corpus.getTopReferenceAccounts()).accounts),
    ],
    [
      'corpus health',
      async () =>
        (await freshness.getCorpusFreshnessHealth()).summary.platforms,
    ],
    [
      'historical trends',
      async () => {
        for (const row of rows) row.isCurrent = false;
        return platformsOf(await analysis.getHistoricalTrends({}));
      },
    ],
    [
      'platform access lists',
      async () => {
        const access = await trends.getTrendsWithAccessControl('org-1');
        return [
          ...new Set([
            ...platformsOf(access.trends),
            ...access.connectedPlatforms,
            ...access.lockedPlatforms.filter((name) => name === 'youtube'),
          ]),
        ].sort();
      },
    ],
  ];

  describe.each(mixedReads)('%s', (_read, read) => {
    it.each(OUTSIDE_CALLERS)(
      'leaves YouTube out for %s, even after the app filled the cache',
      async (_name, origin) => {
        await runWithActionOrigin(IN_APP_CALLERS[0][1], read);

        await expect(runWithActionOrigin(origin, read)).resolves.toEqual(
          WITHOUT_YOUTUBE,
        );
      },
    );

    it.each(IN_APP_CALLERS)(
      'keeps YouTube for %s, even after an outside read',
      async (_name, origin) => {
        await runWithActionOrigin(OUTSIDE_CALLERS[0][1], read);

        await expect(runWithActionOrigin(origin, read)).resolves.toEqual(
          WITH_YOUTUBE,
        );
      },
    );
  });

  const namedReads: Array<[string, () => Promise<unknown>]> = [
    ['trends', () => trends.getTrends(undefined, undefined, 'youtube')],
    ['a trend id', () => trends.getTrendById('youtube-1')],
    ['viral videos', () => videos.getViralVideos({ platform: 'youtube' })],
    ['hashtags', () => videos.getTrendingHashtags({ platform: 'youtube' })],
    [
      'references',
      () =>
        corpus.getReferenceCorpus(undefined, undefined, {
          platform: 'youtube',
        }),
    ],
    [
      'the references of a trend',
      () =>
        corpus.getReferenceCorpus('org-1', undefined, { trendId: 'youtube-1' }),
    ],
    [
      'reference packs',
      () =>
        corpus.getPromptReferencePacks(undefined, undefined, {
          platform: 'youtube',
        }),
    ],
    [
      'reference accounts',
      () =>
        corpus.getTopReferenceAccounts(undefined, undefined, {
          platform: 'youtube',
        }),
    ],
    [
      'corpus health',
      () => freshness.getCorpusFreshnessHealth({ platform: 'youtube' }),
    ],
    [
      'trend analysis',
      () => analysis.getHistoricalTrends({ platform: 'youtube' }),
    ],
    [
      'trend content',
      () =>
        preview.getTrendContent({}, { platform: 'youtube' }, async () => ({
          connectedPlatforms: [],
          lockedPlatforms: [],
          trends: [],
        })),
    ],
  ];

  describe.each(namedReads)('naming YouTube for %s', (_read, read) => {
    it.each(OUTSIDE_CALLERS)('is refused for %s', async (_name, origin) => {
      await expect(runWithActionOrigin(origin, read)).rejects.toMatchObject(
        REFUSED,
      );
    });

    it.each(IN_APP_CALLERS)('is not refused for %s', async (_name, origin) => {
      const refusal = await runWithActionOrigin(origin, read).then(
        () => null,
        (error: unknown) => error,
      );
      expect(refusal).not.toMatchObject(REFUSED);
    });
  });

  const currentAfterRefresh = async () => {
    await analysis.markCurrentTrendsAsHistorical();
    await fetcher.fetchAndCacheTrends(undefined, undefined, () => 0);
    return platformsOf(rows.filter((row) => row.isCurrent));
  };

  it.each(OUTSIDE_CALLERS)(
    'refreshes the other platforms and leaves YouTube as it was for %s',
    async (_name, origin) => {
      await expect(
        runWithActionOrigin(origin, currentAfterRefresh),
      ).resolves.toEqual(['youtube']);
      expect(fetchedFrom).toContain('tiktok');
      expect(fetchedFrom).not.toContain('youtube');
    },
  );

  it.each(IN_APP_CALLERS)(
    'refreshes YouTube with the rest for %s',
    async (_name, origin) => {
      await expect(
        runWithActionOrigin(origin, currentAfterRefresh),
      ).resolves.toEqual([]);
      expect(fetchedFrom).toContain('youtube');
    },
  );
});
