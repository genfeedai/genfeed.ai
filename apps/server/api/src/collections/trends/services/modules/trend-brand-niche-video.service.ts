import { OutlierCreatorSeedService } from '@api/collections/outlier-library/services/outlier-creator-seed.service';
import type { TrendingVideoDocument } from '@api/collections/trends/schemas/trending-video.schema';
import { TREND_ITEM_TTL_MS } from '@api/collections/trends/services/modules/trend-refresh-health.service';
import { CacheService } from '@api/services/cache/cache.service';
import { ApifyService } from '@api/services/integrations/apify/services/apify.service';
import { runWithDefaultApifyCaller } from '@api/services/integrations/apify/utils/apify-caller.context';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Results per refresh, split across the brand's (at most three) queries. */
const BRAND_NICHE_VIDEOS_LIMIT = 45;
/**
 * The search covers the last month. Without it the actor searches all time and
 * TikTok's Top results for a niche term barely change from one day to the next.
 */
const BRAND_NICHE_DATE_FILTER = 'PAST_MONTH';
const BRAND_NICHE_CACHE_PREFIX = 'trends:brand-niche-videos';
// The scoped refresh runs once per interval; keep the snapshot across a missed run.
const BRAND_NICHE_TTL_SECONDS = TREND_ITEM_TTL_MS / 1000;

/**
 * Videos found by searching a brand's own niche on TikTok, kept per
 * organization and brand. They are deliberately not written to the shared
 * trending-video table: that table has no tenant column and feeds the global
 * market view.
 */
@Traced()
@Injectable()
export class TrendBrandNicheVideoService {
  constructor(
    private readonly loggerService: LoggerService,
    private readonly cacheService: CacheService,
    private readonly apifyService: ApifyService,
    private readonly creatorSeeds: OutlierCreatorSeedService,
  ) {}

  private cacheKey(organizationId: string, brandId: string): string {
    return this.cacheService.generateKey(
      BRAND_NICHE_CACHE_PREFIX,
      organizationId,
      brandId,
    );
  }

  async fetchAndCache(
    organizationId: string,
    brandId: string,
    queries: string[],
    limit: number = BRAND_NICHE_VIDEOS_LIMIT,
  ): Promise<number> {
    if (!organizationId || !brandId || queries.length === 0) {
      return 0;
    }

    const videos = await runWithDefaultApifyCaller('trends.niche-refresh', () =>
      this.apifyService.searchTikTokByQueries(
        queries,
        { dateFilter: BRAND_NICHE_DATE_FILTER, limit },
        { organizationId, origin: 'social-source' },
      ),
    );
    // The creators of these public videos join the shared library. Only the
    // creator is handed over, never the brand, the organization or the query.
    await this.creatorSeeds.seedFromVideos(videos);
    const expiresAt = new Date(Date.now() + BRAND_NICHE_TTL_SECONDS * 1000);
    const seen = new Set<string>();
    const stored: TrendingVideoDocument[] = [];
    for (const video of videos) {
      if (!video.externalId || seen.has(video.externalId)) continue;
      seen.add(video.externalId);
      stored.push({
        ...video,
        expiresAt,
        isCurrent: true,
        lastSeenAt: new Date(),
      } as unknown as TrendingVideoDocument);
    }

    // An empty result must not wipe the last good snapshot.
    if (stored.length === 0) {
      return 0;
    }
    const isCached = await this.cacheService.set(
      this.cacheKey(organizationId, brandId),
      stored,
      {
        tags: ['trends', 'videos', `videos:brand:${brandId}`],
        ttl: BRAND_NICHE_TTL_SECONDS,
      },
    );
    if (!isCached) {
      return 0;
    }
    this.loggerService.log(
      `Cached ${stored.length} niche videos for brand ${brandId}`,
    );
    return stored.length;
  }

  async get(
    organizationId: string,
    brandId: string,
  ): Promise<TrendingVideoDocument[]> {
    if (!organizationId || !brandId) return [];
    return (
      (await this.cacheService.get<TrendingVideoDocument[]>(
        this.cacheKey(organizationId, brandId),
      )) ?? []
    );
  }

  /** True while a snapshot of the brand's niche videos is cached. */
  async hasSnapshot(organizationId: string, brandId: string): Promise<boolean> {
    return (await this.get(organizationId, brandId)).length > 0;
  }
}
