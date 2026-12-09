import type { TrendingHashtagDocument } from '@api/collections/trends/schemas/trending-hashtag.schema';
import type { TrendingSoundDocument } from '@api/collections/trends/schemas/trending-sound.schema';
import type { TrendingVideoDocument } from '@api/collections/trends/schemas/trending-video.schema';
import {
  readPlaybackFields,
  TREND_PLAYBACK_RETENTION_MS,
  type TrendPlaybackFields,
  TrendPlaybackService,
} from '@api/collections/trends/services/modules/trend-playback.service';
import {
  TREND_ITEM_TTL_MS,
  TrendRefreshHealthService,
} from '@api/collections/trends/services/modules/trend-refresh-health.service';
import { isWithinTimeframe } from '@api/collections/trends/utils/brand-niche.util';
import { logTrendProviderFailure } from '@api/collections/trends/utils/trend-provider-failure-log.util';
import {
  captureTrendRefreshEvidence,
  classifyTrendProviderError,
  getTrendNativeFailureReason,
  recordTrendProviderOutcome,
  recordTrendRefreshFailure,
  skipTrendRefreshAttempt,
  withTrendRefreshAttempt,
} from '@api/collections/trends/utils/trend-refresh-evidence.util';
import { CacheService } from '@api/services/cache/cache.service';
import type { ApifyHashtagData } from '@api/services/integrations/apify/interfaces/apify.interfaces';
import { ApifyService } from '@api/services/integrations/apify/services/apify.service';
import { ViralScoringUtil } from '@api/services/integrations/apify/utils/viral-scoring.util';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Timeframe } from '@genfeedai/contracts';
import type { TrendRefreshReason } from '@genfeedai/contracts/interfaces';
import { toPrismaJson } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { withPlatformTenantArm } from '@libs/prisma/platform-scope';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const LEADING_HASH_PATTERN = /^#/;

/** Separator that cannot appear in a platform id or external id. */
const TREND_KEY_SEPARATOR = '\u0000';

function trendKey(...parts: string[]): string {
  return parts.join(TREND_KEY_SEPARATOR);
}

/**
 * A saved playback copy survives a re-scrape, and the scrape restarts its
 * seven days: the video is trending again.
 */
function indexSavedCopies(
  docs: ReadonlyArray<{ data: unknown }>,
): Map<string, TrendPlaybackFields> {
  const copies = new Map<string, TrendPlaybackFields>();
  for (const doc of docs) {
    const fields = readPlaybackFields(doc.data);
    const data = doc.data as Record<string, unknown>;
    if (
      fields &&
      typeof data.externalId === 'string' &&
      typeof data.platform === 'string'
    ) {
      const key = trendKey(data.platform, data.externalId);
      if (!copies.has(key)) {
        copies.set(key, fields);
      }
    }
  }
  return copies;
}

function renewedCopy(
  copy: TrendPlaybackFields | undefined,
): TrendPlaybackFields | Record<string, never> {
  return copy
    ? { ...copy, playbackExpiresAtMs: Date.now() + TREND_PLAYBACK_RETENTION_MS }
    : {};
}

@Traced()
@Injectable()
export class TrendVideoService {
  private readonly CACHE_PREFIX = 'trends';
  private readonly READ_CACHE_TTL_SECONDS = 1800; // 30 minutes
  private readonly TREND_SIGNAL_DOCUMENT_TTL_SECONDS = TREND_ITEM_TTL_MS / 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly loggerService: LoggerService,
    private readonly cacheService: CacheService,
    private readonly apifyService: ApifyService,
    private readonly youtubeService: YoutubeService,
    private readonly refreshHealth: TrendRefreshHealthService,
    private readonly playback: TrendPlaybackService,
  ) {}

  /**
   * Index trend rows by their in-JSON match key so a batch upsert needs a single
   * read instead of one full scan per item.
   *
   * Callers pass rows ordered `createdAt desc`, matching the previous
   * per-iteration `.find()`; keeping the first row per key therefore preserves
   * the "newest match wins" semantics.
   */
  private indexTrendDocsByKey(
    docs: Array<{ id: string; data: unknown }>,
    keyOf: (data: Record<string, unknown>) => string | null,
  ): Map<string, string> {
    const index = new Map<string, string>();

    for (const doc of docs) {
      if (typeof doc.data !== 'object' || doc.data === null) {
        continue;
      }

      const key = keyOf(doc.data as Record<string, unknown>);
      if (key === null || index.has(key)) {
        continue;
      }

      index.set(key, doc.id);
    }

    return index;
  }

  /**
   * Get viral videos from all platforms or a specific platform
   * Uses Redis cache for global data
   */
  async getViralVideos(options?: {
    platform?: string;
    limit?: number;
    minViralScore?: number;
    timeframe?: Timeframe.H24 | Timeframe.H72 | Timeframe.D7;
  }): Promise<TrendingVideoDocument[]> {
    const limit = options?.limit || 50;
    const platform = options?.platform;
    const minViralScore = options?.minViralScore;
    const cacheKey = `${this.CACHE_PREFIX}:videos:v3:${platform || 'all'}:limit${limit}${minViralScore ? `:min${minViralScore}` : ''}:time${options?.timeframe || 'all'}`;

    // Check cache first
    const cached =
      await this.cacheService.get<TrendingVideoDocument[]>(cacheKey);
    if (cached) {
      return cached.filter(
        (video) =>
          video.isCurrent !== false &&
          (!video.expiresAt ||
            new Date(video.expiresAt).getTime() > Date.now()) &&
          isWithinTimeframe(video, options?.timeframe),
      );
    }

    // Fetch all non-deleted records and filter in-memory
    const now = new Date();
    const docs = await this.prisma.trendingVideo.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit * 5,
      where: { isCurrent: true, isDeleted: false },
      select: { data: true, id: true },
    });

    const hours =
      options?.timeframe === Timeframe.H24
        ? 24
        : options?.timeframe === Timeframe.H72
          ? 72
          : options?.timeframe === Timeframe.D7
            ? 168
            : null;
    const since = hours === null ? null : now.getTime() - hours * 3600000;
    const videos = docs
      .map((doc) => ({
        ...(doc.data as unknown as TrendingVideoDocument),
        id: doc.id,
      }))
      .filter((v) => {
        if (
          since !== null &&
          (!v.publishedAt ||
            !Number.isFinite(new Date(v.publishedAt).getTime()) ||
            new Date(v.publishedAt).getTime() < since)
        )
          return false;
        if (v.expiresAt && new Date(v.expiresAt) <= now) return false;
        if (platform && v.platform !== platform) return false;
        if (minViralScore != null && (v.viralScore ?? 0) < minViralScore)
          return false;
        return true;
      })
      .sort(
        (a, b) =>
          (b.viewCount ?? 0) - (a.viewCount ?? 0) ||
          (b.viralScore ?? 0) - (a.viralScore ?? 0),
      )
      .slice(0, limit);

    // Cache results
    if (videos.length > 0) {
      await this.cacheService.set(cacheKey, videos, {
        tags: [
          'trends',
          'videos',
          platform ? `videos:${platform}` : 'videos:all',
        ],
        ttl: this.READ_CACHE_TTL_SECONDS,
      });
      return videos;
    }

    this.loggerService.debug(
      `No cached viral videos available for ${platform || 'all'}; skipping live Apify fetch on read path`,
    );
    return [];
  }

  /**
   * Fetch and store viral videos from Apify
   */
  async fetchAndCacheViralVideos(
    platform: string,
    limit: number = 12,
  ): Promise<number> {
    const videoFetchers: Record<
      string,
      () => Promise<Record<string, unknown>[]>
    > = {
      // @ts-expect-error TS2322
      tiktok: () => this.apifyService.getTikTokVideos(limit),
      youtube: () => this.fetchYoutubeVideosNativeFirst(limit),
    };

    const fetcher = videoFetchers[platform];
    if (!fetcher) {
      return 0;
    }

    const captured = await captureTrendRefreshEvidence(
      () =>
        withTrendRefreshAttempt(platform, 'videos', 'global', async () => {
          let isFetched = false;
          try {
            if (
              platform === 'tiktok' &&
              (await this.skipPausedScrape(platform, 'videos'))
            )
              return 0;
            const videos = await fetcher();
            if (platform !== 'youtube')
              recordTrendProviderOutcome(
                videos.length ? 'fallback_available' : 'fallback_empty',
                'native_unavailable',
              );
            isFetched = true;
            const expiresAt = new Date(
              Date.now() + this.TREND_SIGNAL_DOCUMENT_TTL_SECONDS * 1000,
            );

            // One indexed read for the whole batch: the rows whose promoted
            // platform + external id match a fetched video.
            const fetchedVideoIds = videos.flatMap((video) =>
              typeof video.externalId === 'string' ? [video.externalId] : [],
            );
            const existingVideoDocs =
              fetchedVideoIds.length > 0
                ? await this.prisma.trendingVideo.findMany({
                    orderBy: { createdAt: 'desc' },
                    select: { data: true, id: true },
                    where: {
                      isDeleted: false,
                      lookupKey: { in: fetchedVideoIds },
                      platform,
                    },
                  })
                : [];
            const existingVideoIds = this.indexTrendDocsByKey(
              existingVideoDocs,
              (d) =>
                typeof d.externalId === 'string' &&
                typeof d.platform === 'string'
                  ? trendKey(d.platform, d.externalId)
                  : null,
            );

            const existingPlayback = indexSavedCopies(existingVideoDocs);

            let cachedCount = 0;
            let lastPersistError: unknown;
            for (const video of videos) {
              try {
                await this.persistViralVideo(
                  platform,
                  video,
                  expiresAt,
                  existingVideoIds,
                  existingPlayback,
                );
                cachedCount += 1;
              } catch (videoError: unknown) {
                lastPersistError = videoError;
                this.loggerService.warn(
                  `Failed to persist viral video for ${platform}`,
                  {
                    error:
                      videoError instanceof Error
                        ? videoError.message
                        : 'unknown',
                    externalId:
                      typeof video.externalId === 'string'
                        ? video.externalId
                        : undefined,
                  },
                );
              }
            }

            if (videos.length > 0 && cachedCount === 0) {
              throw lastPersistError;
            }

            this.loggerService.log(
              `Cached ${cachedCount} viral videos for ${platform}`,
            );
            return cachedCount;
          } catch (error: unknown) {
            recordTrendRefreshFailure(
              isFetched
                ? 'persistence_failed'
                : classifyTrendProviderError(error),
            );
            logTrendProviderFailure(
              this.loggerService,
              `Failed to fetch viral videos for ${platform}`,
              error,
            );
            return 0;
          }
        }),
      (evidence) => this.refreshHealth.record(null, evidence),
    );
    return captured.result;
  }

  private async persistViralVideo(
    platform: string,
    video: Record<string, unknown>,
    expiresAt: Date,
    existingVideoIds: Map<string, string>,
    existingPlayback: Map<string, TrendPlaybackFields>,
  ): Promise<void> {
    const externalId = video.externalId as string | undefined;

    if (!externalId) {
      await this.prisma.trendingVideo.create({
        data: {
          data: toPrismaJson({
            ...video,
            expiresAt,
            isCurrent: true,
            isDeleted: false,
            lastSeenAt: new Date(),
          }),
          isDeleted: false,
        },
      });
      return;
    }

    const videoKey = trendKey(platform, externalId);
    const matchId = existingVideoIds.get(videoKey);
    const savedCopy = existingPlayback.get(videoKey);
    const dataPayload = {
      ...video,
      ...renewedCopy(savedCopy),
      expiresAt,
      isCurrent: true,
      isDeleted: false,
      lastSeenAt: new Date(),
    };

    if (matchId) {
      await this.prisma.trendingVideo.update({
        data: { data: toPrismaJson(dataPayload) },
        where: { id: matchId },
      });
      return;
    }

    const created = await this.prisma.trendingVideo.create({
      data: {
        data: toPrismaJson(dataPayload),
        isDeleted: false,
      },
    });
    // Keep the index authoritative so a key repeated inside this batch
    // updates the row we just created instead of duplicating it.
    if (created.id) {
      existingVideoIds.set(videoKey, created.id);
    }
  }

  /**
   * True while the paid scrape behind this dataset is paused: empty three
   * nights running, or its actor is gone. The attempt writes no receipt, so
   * the pause does not count as a night and the week-old receipt stays the
   * one the next probe is timed from.
   */
  private async skipPausedScrape(
    platform: string,
    dataset: 'hashtags' | 'sounds' | 'videos',
  ): Promise<boolean> {
    if (!(await this.refreshHealth.isScrapePaused({ dataset, platform })))
      return false;
    skipTrendRefreshAttempt();
    this.loggerService.warn(
      `Skipping the paused ${platform} ${dataset} Apify scrape`,
    );
    return true;
  }

  private async fetchYoutubeVideosNativeFirst(
    limit: number,
  ): Promise<Record<string, unknown>[]> {
    let reason: TrendRefreshReason = 'native_empty';
    try {
      const nativeVideos = await this.youtubeService.getTrends('US', limit);
      if (nativeVideos.length > 0) {
        recordTrendProviderOutcome('native_available');
        return nativeVideos.map((video) => {
          const hoursAgo = this.getHoursSincePublication(video.publishedAt);
          const metrics = ViralScoringUtil.calculateVideoMetrics({
            commentCount: video.commentCount,
            hoursAgo,
            likeCount: video.likeCount,
            shareCount: 0,
            viewCount: video.viewCount,
          });
          return {
            ...metrics,
            creatorHandle: video.channelTitle,
            description: video.description,
            externalId: video.id,
            platform: 'youtube',
            provider: 'youtube-data-api-v3',
            publishedAt: video.publishedAt,
            thumbnailUrl: video.thumbnailUrl,
            title: video.title,
            videoUrl: video.url,
            viewCount: video.viewCount,
          };
        });
      }

      reason = getTrendNativeFailureReason() ?? 'native_empty';
      this.loggerService.warn(
        'YouTube native video discovery returned no signal',
      );
    } catch (error: unknown) {
      reason = 'native_failed';
      this.loggerService.warn('YouTube native video discovery failed', {
        error: error instanceof Error ? error.message : 'unknown',
      });
    }

    // Apify has no trending source for YouTube, only a keyword search whose
    // results are videos that match the word, so there is no fallback. A miss
    // is recorded as native so the health check does not read it as success.
    recordTrendProviderOutcome(
      reason === 'native_empty' || reason === 'native_unavailable'
        ? 'native_empty'
        : 'native_failed',
      reason,
    );
    return [];
  }

  private getHoursSincePublication(publishedAt?: string): number {
    const publishedAtMs = publishedAt ? Date.parse(publishedAt) : Number.NaN;
    const elapsedMs = Date.now() - publishedAtMs;

    return Number.isFinite(elapsedMs) && elapsedMs > 0
      ? elapsedMs / (60 * 60 * 1000)
      : 24;
  }

  // ==================== Trending Hashtags ====================

  /**
   * Get trending hashtags from all platforms or a specific platform
   */
  async getTrendingHashtags(options?: {
    platform?: string;
    limit?: number;
  }): Promise<TrendingHashtagDocument[]> {
    const limit = options?.limit || 50;
    const platform = options?.platform;
    const cacheKey = `${this.CACHE_PREFIX}:hashtags:v3:${platform || 'all'}:limit${limit}`;

    // Check cache first
    const cached =
      await this.cacheService.get<TrendingHashtagDocument[]>(cacheKey);
    if (cached) {
      return cached;
    }

    const now = new Date();
    const docs = await this.prisma.trendingHashtag.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit * 5,
      where: { isCurrent: true, isDeleted: false },
      select: { data: true, id: true },
    });

    const hashtags = docs
      .map((doc) => ({
        ...(doc.data as unknown as TrendingHashtagDocument),
        growthMeasured: false,
        postCountScope:
          (doc.data as unknown as TrendingHashtagDocument).platform ===
          'instagram'
            ? 'observed'
            : 'platform',
        id: doc.id,
      }))
      .filter((h) => {
        if (h.expiresAt && new Date(h.expiresAt) <= now) return false;
        if (platform && h.platform !== platform) return false;
        return true;
      })
      .sort(
        (a, b) =>
          (b.postCount ?? 0) - (a.postCount ?? 0) ||
          (b.viralityScore ?? 0) - (a.viralityScore ?? 0),
      )
      .slice(0, limit);

    // Cache results
    if (hashtags.length > 0) {
      await this.cacheService.set(cacheKey, hashtags, {
        tags: [
          'trends',
          'hashtags',
          platform ? `hashtags:${platform}` : 'hashtags:all',
        ],
        ttl: this.READ_CACHE_TTL_SECONDS,
      });
      return hashtags;
    }

    this.loggerService.debug(
      `No cached trending hashtags available for ${platform || 'all'}; skipping live Apify fetch on read path`,
    );
    return [];
  }

  /**
   * Fetch and store trending hashtags from Apify
   */
  fetchAndCacheHashtags(platform: string, limit: number = 12): Promise<number> {
    return this.cacheHashtags(platform, async () => {
      if (await this.skipPausedScrape(platform, 'hashtags')) return [];
      const hashtags = await this.apifyService.getTrendingHashtags(
        platform,
        limit,
      );
      recordTrendProviderOutcome(
        hashtags.length ? 'fallback_available' : 'fallback_empty',
        'native_unavailable',
      );
      return hashtags;
    });
  }

  /**
   * Store the hashtags among the X trends the global refresh already holds.
   * Nothing is bought: the rows come from `trends`, which the X API (or its
   * fallback) filled earlier in the same refresh.
   */
  deriveAndCacheTwitterHashtags(limit: number = 12): Promise<number> {
    return this.cacheHashtags('twitter', async () => {
      recordTrendProviderOutcome('native_failed', 'provider_failed');
      // tenant-scope-ignore: platform trends: organizationId null with the tenant proof from withPlatformTenantArm; isDeleted is false
      const rows = await this.prisma.trend.findMany({
        orderBy: { createdAt: 'desc' },
        select: { data: true, topic: true, viralityScore: true },
        take: limit * 5,
        where: withPlatformTenantArm({
          AND: [
            { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
          ],
          brandId: null,
          isCurrent: true,
          isDeleted: false,
          organizationId: null,
          platform: 'twitter',
          topic: { startsWith: '#' },
        }),
      });
      const byHashtag = new Map<string, ApifyHashtagData>();
      for (const row of rows) {
        const hashtag = (row.topic ?? '')
          .replace(LEADING_HASH_PATTERN, '')
          .trim();
        if (!hashtag || byHashtag.has(hashtag.toLowerCase())) continue;
        const data = (row.data ?? {}) as Record<string, unknown>;
        byHashtag.set(hashtag.toLowerCase(), {
          growthMeasured: false,
          growthRate: typeof data.growthRate === 'number' ? data.growthRate : 0,
          hashtag,
          platform: 'twitter',
          postCount: typeof data.mentions === 'number' ? data.mentions : 0,
          postCountScope: 'platform',
          relatedHashtags: [],
          viewCount: 0,
          viralityScore: row.viralityScore ?? 0,
        });
      }
      const hashtags = [...byHashtag.values()].slice(0, limit);
      recordTrendProviderOutcome(
        hashtags.length ? 'native_available' : 'native_empty',
        hashtags.length ? null : 'native_empty',
      );
      return hashtags;
    });
  }

  private async cacheHashtags(
    platform: string,
    load: () => Promise<ApifyHashtagData[]>,
  ): Promise<number> {
    const captured = await captureTrendRefreshEvidence(
      () =>
        withTrendRefreshAttempt(platform, 'hashtags', 'global', async () => {
          let isFetched = false;
          try {
            const hashtags = await load();
            isFetched = true;
            if (hashtags.length === 0) {
              return 0;
            }

            const expiresAt = new Date(
              Date.now() + this.TREND_SIGNAL_DOCUMENT_TTL_SECONDS * 1000,
            );

            // One indexed read for the whole batch: the rows whose promoted
            // platform + hashtag match a fetched hashtag.
            const fetchedHashtags = hashtags.flatMap((hashtag) => {
              const value = (hashtag as unknown as Record<string, unknown>)
                .hashtag;
              return typeof value === 'string' ? [value] : [];
            });
            const existingHashtagDocs =
              await this.prisma.trendingHashtag.findMany({
                orderBy: { createdAt: 'desc' },
                select: { data: true, id: true },
                where: {
                  isDeleted: false,
                  lookupKey: { in: fetchedHashtags },
                  platform,
                },
              });
            const existingHashtagIds = this.indexTrendDocsByKey(
              existingHashtagDocs,
              (d) =>
                typeof d.hashtag === 'string' && typeof d.platform === 'string'
                  ? trendKey(d.platform, d.hashtag)
                  : null,
            );

            for (const hashtag of hashtags) {
              const hashtagKey = (hashtag as unknown as Record<string, unknown>)
                .hashtag as string | undefined;

              const indexKey = hashtagKey
                ? trendKey(platform, hashtagKey)
                : null;
              const matchId = indexKey
                ? existingHashtagIds.get(indexKey)
                : undefined;

              const dataPayload = {
                ...hashtag,
                expiresAt,
                isCurrent: true,
                isDeleted: false,
                lastSeenAt: new Date(),
              };

              if (matchId) {
                await this.prisma.trendingHashtag.update({
                  data: { data: toPrismaJson(dataPayload) },
                  where: { id: matchId },
                });
              } else {
                const created = await this.prisma.trendingHashtag.create({
                  data: {
                    data: toPrismaJson(dataPayload),
                    isDeleted: false,
                  },
                });
                // Keep the index authoritative for keys repeated inside this batch.
                if (indexKey && created.id) {
                  existingHashtagIds.set(indexKey, created.id);
                }
              }
            }

            this.loggerService.log(
              `Cached ${hashtags.length} hashtags for ${platform}`,
            );
            return hashtags.length;
          } catch (error: unknown) {
            recordTrendRefreshFailure(
              isFetched
                ? 'persistence_failed'
                : classifyTrendProviderError(error),
            );
            logTrendProviderFailure(
              this.loggerService,
              `Failed to fetch hashtags for ${platform}`,
              error,
            );
            return 0;
          }
        }),
      (evidence) => this.refreshHealth.record(null, evidence),
    );
    return captured.result;
  }

  // ==================== Trending Sounds ====================

  /**
   * Get trending sounds (TikTok-specific)
   */
  async getTrendingSounds(options?: {
    limit?: number;
  }): Promise<TrendingSoundDocument[]> {
    const limit = options?.limit || 50;
    const cacheKey = `${this.CACHE_PREFIX}:sounds:v3:limit${limit}`;

    // Check cache first
    const cached =
      await this.cacheService.get<TrendingSoundDocument[]>(cacheKey);
    if (cached) {
      return cached;
    }

    const now = new Date();
    const docs = await this.prisma.trendingSound.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit * 5,
      where: { isCurrent: true, isDeleted: false },
      select: { data: true, id: true },
    });

    const sounds = docs
      .map((doc) => ({
        ...(doc.data as unknown as TrendingSoundDocument),
        usageCountScope: 'observed',
        id: doc.id,
      }))
      .filter((s) => !s.expiresAt || new Date(s.expiresAt) > now)
      .sort(
        (a, b) =>
          (b.usageCount ?? 0) - (a.usageCount ?? 0) ||
          (b.viralityScore ?? 0) - (a.viralityScore ?? 0),
      )
      .slice(0, limit);

    // Cache results
    if (sounds.length > 0) {
      await this.cacheService.set(cacheKey, sounds, {
        tags: ['trends', 'sounds'],
        ttl: this.READ_CACHE_TTL_SECONDS,
      });
      return sounds;
    }

    this.loggerService.debug(
      'No cached trending sounds available; skipping live Apify fetch on read path',
    );
    return [];
  }

  /**
   * Fetch and store trending sounds from Apify (TikTok)
   */
  async fetchAndCacheSounds(limit: number = 12): Promise<number> {
    const captured = await captureTrendRefreshEvidence(
      () =>
        withTrendRefreshAttempt('tiktok', 'sounds', 'global', async () => {
          let isFetched = false;
          try {
            if (await this.skipPausedScrape('tiktok', 'sounds')) return 0;
            const sounds = await this.apifyService.getTikTokSounds(limit);

            recordTrendProviderOutcome(
              sounds.length ? 'fallback_available' : 'fallback_empty',
              'native_unavailable',
            );
            isFetched = true;
            if (sounds.length === 0) {
              return 0;
            }

            const expiresAt = new Date(
              Date.now() + this.TREND_SIGNAL_DOCUMENT_TTL_SECONDS * 1000,
            );

            // One indexed read for the whole batch: the rows whose promoted
            // sound id matches a fetched sound.
            const fetchedSoundIds = sounds.flatMap((sound) => {
              const value = (sound as unknown as Record<string, unknown>)
                .soundId;
              return typeof value === 'string' ? [value] : [];
            });
            const existingSoundDocs = await this.prisma.trendingSound.findMany({
              orderBy: { createdAt: 'desc' },
              select: { data: true, id: true },
              where: { isDeleted: false, lookupKey: { in: fetchedSoundIds } },
            });
            const existingSoundIds = this.indexTrendDocsByKey(
              existingSoundDocs,
              (d) => (typeof d.soundId === 'string' ? d.soundId : null),
            );

            for (const sound of sounds) {
              const soundId = (sound as unknown as Record<string, unknown>)
                .soundId as string | undefined;

              const matchId = soundId
                ? existingSoundIds.get(soundId)
                : undefined;

              const dataPayload = {
                ...sound,
                expiresAt,
                isCurrent: true,
                isDeleted: false,
                lastSeenAt: new Date(),
              };

              if (matchId) {
                await this.prisma.trendingSound.update({
                  data: { data: toPrismaJson(dataPayload) },
                  where: { id: matchId },
                });
              } else {
                const created = await this.prisma.trendingSound.create({
                  data: {
                    data: toPrismaJson(dataPayload),
                    isDeleted: false,
                  },
                });
                // Keep the index authoritative for ids repeated inside this batch.
                if (soundId && created.id) {
                  existingSoundIds.set(soundId, created.id);
                }
              }
            }

            this.loggerService.log(`Cached ${sounds.length} trending sounds`);
            return sounds.length;
          } catch (error: unknown) {
            recordTrendRefreshFailure(
              isFetched
                ? 'persistence_failed'
                : classifyTrendProviderError(error),
            );
            this.loggerService.error('Failed to fetch trending sounds', error);
            return 0;
          }
        }),
      (evidence) => this.refreshHealth.record(null, evidence),
    );
    return captured.result;
  }

  // ==================== Viral Leaderboard ====================

  /**
   * Get cross-platform viral leaderboard
   */
  async getViralLeaderboard(options?: {
    timeframe?: Timeframe.H24 | Timeframe.H72 | Timeframe.D7;
    limit?: number;
  }): Promise<TrendingVideoDocument[]> {
    const limit = options?.limit || 20;
    const timeframe = options?.timeframe || Timeframe.H24;
    const cacheKey = `${this.CACHE_PREFIX}:leaderboard:${timeframe}`;

    // Check cache first (shorter TTL for leaderboard)
    const cached =
      await this.cacheService.get<TrendingVideoDocument[]>(cacheKey);
    if (cached) {
      return cached;
    }

    // Calculate time filter
    const hoursAgo: Record<string, number> = {
      [Timeframe.D7]: 168,
      [Timeframe.H24]: 24,
      [Timeframe.H72]: 72,
    };
    const sinceDate = new Date(
      Date.now() - hoursAgo[timeframe] * 60 * 60 * 1000,
    );

    const docs = await this.prisma.trendingVideo.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit * 5,
      where: {
        createdAt: { gte: sinceDate },
        isCurrent: true,
        isDeleted: false,
      },
      select: { data: true, id: true },
    });

    const videos = docs
      .map((doc) => ({
        ...(doc.data as unknown as TrendingVideoDocument),
        id: doc.id,
      }))
      .sort(
        (a, b) =>
          (b.velocity ?? 0) - (a.velocity ?? 0) ||
          (b.viralScore ?? 0) - (a.viralScore ?? 0),
      )
      .slice(0, limit);

    // Cache results with shorter TTL (15 min for leaderboard)
    if (videos.length > 0) {
      await this.cacheService.set(cacheKey, videos, {
        tags: ['trends', 'leaderboard', `leaderboard:${timeframe}`],
        ttl: 900, // 15 minutes
      });
    }

    return videos;
  }

  // ==================== Mark Expired Items ====================

  /**
   * Mark expired videos as historical, and delete the saved playback copies
   * that ran out. A copy that cannot be deleted is retried on the next run and
   * never fails the expiry itself.
   */
  async markExpiredVideosAsHistorical(): Promise<number> {
    const expired = await this.markExpiredAsHistoricalForModel('video');
    try {
      await this.playback.removeExpiredCopies();
    } catch (error: unknown) {
      this.loggerService.warn('Expired trend playback sweep failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return expired;
  }

  /**
   * Mark expired hashtags as historical
   */
  async markExpiredHashtagsAsHistorical(): Promise<number> {
    return this.markExpiredAsHistoricalForModel('hashtag');
  }

  /**
   * Mark expired sounds as historical
   */
  async markExpiredSoundsAsHistorical(): Promise<number> {
    return this.markExpiredAsHistoricalForModel('sound');
  }

  /**
   * Mark expired items as historical for a given model type.
   * Since isCurrent/expiresAt live in the JSON `data` blob, we fetch current records,
   * filter expired ones in memory, and update them individually.
   */
  private markExpiredAsHistoricalForModel(
    modelType: 'video' | 'hashtag' | 'sound',
  ): Promise<number> {
    // One UPDATE per table. `isCurrent` and `expiresAt` are columns copied
    // from `data` by a trigger, so the sweep never loads a row; flipping the
    // JSON flag re-fires the trigger, which clears the column.
    const sweeps = {
      hashtag: () => this.prisma.$executeRaw`
        UPDATE "trending_hashtags"
        SET "data" = jsonb_set("data", '{isCurrent}', 'false'::jsonb),
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "isDeleted" = false
          AND "isCurrent" = true
          AND "expiresAt" <= CURRENT_TIMESTAMP`,
      sound: () => this.prisma.$executeRaw`
        UPDATE "trending_sounds"
        SET "data" = jsonb_set("data", '{isCurrent}', 'false'::jsonb),
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "isDeleted" = false
          AND "isCurrent" = true
          AND "expiresAt" <= CURRENT_TIMESTAMP`,
      video: () => this.prisma.$executeRaw`
        UPDATE "trending_videos"
        SET "data" = jsonb_set("data", '{isCurrent}', 'false'::jsonb),
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "isDeleted" = false
          AND "isCurrent" = true
          AND "expiresAt" <= CURRENT_TIMESTAMP`,
    };
    return sweeps[modelType]();
  }
}
