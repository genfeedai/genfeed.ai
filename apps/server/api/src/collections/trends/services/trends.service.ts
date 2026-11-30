import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { TrendIdea } from '@api/collections/trends/dto/trend-ideas.dto';
import { TrendEntity } from '@api/collections/trends/entities/trend.entity';
import type {
  HistoricalTrendsOptions,
  TrendContentResult,
  TrendCorpusFreshnessResult,
  TrendData,
  TrendDiscoveryItem,
  TrendPatternAnalysis,
  TrendSourceAccountResult,
  TrendSourceIntendedUse,
  TrendSourceItem,
  TrendSourceKind,
  TrendSourceReferenceResult,
} from '@api/collections/trends/interfaces/trend.interfaces';
import type { TrendingHashtagDocument } from '@api/collections/trends/schemas/trending-hashtag.schema';
import type { TrendingSoundDocument } from '@api/collections/trends/schemas/trending-sound.schema';
import type { TrendingVideoDocument } from '@api/collections/trends/schemas/trending-video.schema';
import { TrendAnalysisService } from '@api/collections/trends/services/modules/trend-analysis.service';
import {
  type BrandDigestSources,
  TrendBrandDigestService,
} from '@api/collections/trends/services/modules/trend-brand-digest.service';
import { TrendBrandNicheVideoService } from '@api/collections/trends/services/modules/trend-brand-niche-video.service';
import { TrendBrandReadService } from '@api/collections/trends/services/modules/trend-brand-read.service';
import type { TrendIdeaBrandContext } from '@api/collections/trends/services/modules/trend-content-ideas.service';
import { TrendContentIdeasService } from '@api/collections/trends/services/modules/trend-content-ideas.service';
import {
  type TrendFetchBatchOptions,
  TrendFetchService,
  type TrendProviderExecutionOptions,
} from '@api/collections/trends/services/modules/trend-fetch.service';
import { TrendFilteringService } from '@api/collections/trends/services/modules/trend-filtering.service';
import { TrendQueryService } from '@api/collections/trends/services/modules/trend-query.service';
import { TrendSourcePreviewService } from '@api/collections/trends/services/modules/trend-source-preview.service';
import { TrendVideoService } from '@api/collections/trends/services/modules/trend-video.service';
import { TrendPreferencesService } from '@api/collections/trends/services/trend-preferences.service';
import { TrendReferenceCorpusService } from '@api/collections/trends/services/trend-reference-corpus.service';
import {
  buildBrandNicheQueries,
  countNicheTermMatches,
  isWithinTimeframe,
  rankBrandVideos,
} from '@api/collections/trends/utils/brand-niche.util';
import {
  observedHashtags,
  observedSounds,
} from '@api/collections/trends/utils/observed-trends.util';
import {
  isLiveTrend,
  keepMarketTrends,
} from '@api/collections/trends/utils/trend-read-filter.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { runWithDefaultApifyCaller } from '@api/services/integrations/apify/utils/apify-caller.context';
import { Timeframe } from '@genfeedai/contracts';
import type { TrendDigestAngle } from '@genfeedai/contracts/api-types/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface BrandNicheTrends {
  brand: { id: string; label: string };
  terms: string[];
  trends: TrendEntity[];
}

/**
 * Orchestrates trend retrieval, access control, and discovery, delegating the
 * source-item subsystem, preview persistence, and read queries to focused
 * module services (issue #752).
 *
 * Prelaunch/bootstrap seed corpus is hard-cut — empty feed when there is no
 * real data.
 */
@Traced()
@Injectable()
export class TrendsService {
  constructor(
    private readonly loggerService: LoggerService,
    private readonly brandsService: BrandsService,
    private readonly credentialsService: CredentialsService,
    private readonly trendPreferencesService: TrendPreferencesService,
    private readonly trendReferenceCorpusService: TrendReferenceCorpusService,
    private readonly trendFetchService: TrendFetchService,
    private readonly trendContentIdeasService: TrendContentIdeasService,
    private readonly trendAnalysisService: TrendAnalysisService,
    private readonly trendFilteringService: TrendFilteringService,
    private readonly trendVideoService: TrendVideoService,
    private readonly trendQueryService: TrendQueryService,
    private readonly trendSourcePreviewService: TrendSourcePreviewService,
    private readonly trendBrandNicheVideoService: TrendBrandNicheVideoService,
    private readonly trendBrandDigestService: TrendBrandDigestService,
    private readonly trendBrandReadService: TrendBrandReadService,
  ) {}

  async getGlobalCorpusStats(): Promise<{
    activeTrends: number;
    referenceRecords: number;
  }> {
    const [activeTrends, referenceRecords] = await Promise.all([
      this.trendQueryService.countActiveGlobalTrends(),
      this.trendReferenceCorpusService.countGlobalReferences(),
    ]);
    return { activeTrends, referenceRecords };
  }

  async purgeSyntheticTrendRows(): Promise<{ purged: number }> {
    const result = await this.trendQueryService.purgeSyntheticTrendRows();
    // Drop any cached feed payloads that still hold seed cards.
    await this.trendSourcePreviewService.invalidateContentCache([
      'trends',
      'trends:content',
    ]);
    return result;
  }

  /**
   * Calculate virality score — delegates to TrendFilteringService
   */
  calculateViralityScore(trend: TrendData): number {
    return this.trendFilteringService.calculateViralityScore(trend);
  }

  /**
   * Fetch trends from a specific platform — delegates to TrendFetchService
   */
  fetchPlatformTrends(
    platform: string,
    organizationId?: string,
    brandId?: string,
    options: TrendProviderExecutionOptions = {},
  ): Promise<TrendData[]> {
    return this.trendFetchService.fetchPlatformTrends(
      platform,
      organizationId,
      brandId,
      options,
    );
  }

  /**
   * Fetch and cache trends for all platforms — delegates to TrendFetchService
   */
  fetchAndCacheTrends(
    organizationId?: string,
    brandId?: string,
  ): Promise<TrendEntity[]> {
    return this.fetchAndHydrateTrends(organizationId, brandId);
  }

  fetchAndCachePlatformTrends(
    platform: string,
    organizationId: string,
    brandId: string,
    options: TrendProviderExecutionOptions = {},
  ): Promise<TrendEntity[]> {
    return this.fetchAndHydrateTrends(organizationId, brandId, {
      ...options,
      platforms: [platform],
    });
  }

  private async fetchAndHydrateTrends(
    organizationId?: string,
    brandId?: string,
    options: TrendFetchBatchOptions = {},
  ): Promise<TrendEntity[]> {
    const trends = await runWithDefaultApifyCaller('trends.fetch', () =>
      this.trendFetchService.fetchAndCacheTrends(
        organizationId,
        brandId,
        (trend) => this.trendFilteringService.calculateViralityScore(trend),
        options,
      ),
    );
    const hydratedTrends =
      await this.trendSourcePreviewService.precomputeTrendSourcePreview(
        trends,
        {
          force: true,
          writeScope: { organizationId: organizationId?.trim() || null },
        },
      );
    await this.trendReferenceCorpusService.syncTrendReferences(
      hydratedTrends.map((trend) =>
        this.trendSourcePreviewService.toSyncTrendInput(trend),
      ),
    );
    await this.trendSourcePreviewService.invalidateContentCache([
      'trends:content',
    ]);
    return hydratedTrends;
  }

  /**
   * Get trends from cache or fetch fresh
   * Returns only current (active) trends, preserving historical data for analysis
   */
  async getTrends(
    organizationId?: string,
    brandId?: string,
    platform?: string,
    options: {
      allowFetchIfMissing?: boolean;
    } = {},
  ): Promise<TrendEntity[]> {
    const cachedTrends = await this.trendQueryService.findActiveTrends({
      brandId: brandId ?? null,
      organizationId: organizationId ?? null,
      platform,
    });

    if (cachedTrends.length > 0) {
      return cachedTrends;
    }

    if (organizationId || brandId) {
      const globalTrends = await this.trendQueryService.findActiveTrends({
        brandId: null,
        organizationId: null,
        platform,
      });
      if (globalTrends.length > 0) {
        this.loggerService.log(
          'No tenant-scoped trends found, falling back to precomputed global trends',
        );
        return globalTrends;
      }
    }

    const lastGoodTrends = await this.trendQueryService.findLastGoodTrends({
      brandId: brandId ?? null,
      organizationId: organizationId ?? null,
      platform,
    });
    if (lastGoodTrends.length > 0) {
      this.loggerService.log(
        'No active trends found, falling back to last-good trend dataset',
      );
      return lastGoodTrends;
    }

    if (organizationId || brandId) {
      const globalLastGoodTrends =
        await this.trendQueryService.findLastGoodTrends({
          brandId: null,
          organizationId: null,
          platform,
        });
      if (globalLastGoodTrends.length > 0) {
        this.loggerService.log(
          'No tenant-scoped last-good trends found, falling back to global last-good trend dataset',
        );
        return globalLastGoodTrends;
      }
    }

    if (options.allowFetchIfMissing !== true) {
      this.loggerService.log(
        'No cached trends found and live fetch is disabled, returning empty result',
      );
      return [];
    }

    this.loggerService.log('No cached trends found, fetching fresh data');
    const fetchedTrends = await this.fetchAndCacheTrends(
      organizationId,
      brandId,
    );
    if (fetchedTrends.length > 0) {
      return fetchedTrends;
    }

    this.loggerService.log(
      'Fresh trend fetch returned no data; returning empty (no synthetic seed)',
    );
    return [];
  }

  /**
   * Get user's connected platforms
   */
  async getConnectedPlatforms(organizationId: string): Promise<string[]> {
    try {
      const credentials = await this.credentialsService.findAll(
        {
          where: scopedWhere(organizationId, { isConnected: true }),
        },
        { limit: 100 },
      );

      if (credentials?.docs) {
        return credentials.docs.map((cred) => cred.platform.toLowerCase());
      }
      return [];
    } catch (error: unknown) {
      this.loggerService.error('Failed to get connected platforms', error);
      return [];
    }
  }

  /**
   * Get trends with access control logic
   */
  async getTrendsWithAccessControl(
    organizationId?: string,
    brandId?: string,
    platform?: string,
    options: {
      allowFetchIfMissing?: boolean;
      relevance?: 'market' | 'brand';
      timeframe?: Timeframe.H24 | Timeframe.H72 | Timeframe.D7;
    } = {},
  ): Promise<{
    trends: TrendEntity[];
    connectedPlatforms: string[];
    lockedPlatforms: string[];
  }> {
    const connectedPlatforms = organizationId
      ? await this.getConnectedPlatforms(organizationId)
      : [];
    const allPlatforms = [
      'tiktok',
      'instagram',
      'linkedin',
      'twitter',
      'youtube',
      'reddit',
      'pinterest',
    ];
    const lockedPlatforms = allPlatforms.filter(
      (p) => !connectedPlatforms.includes(p),
    );

    // Get trends — never inject synthetic prelaunch/bootstrap rows.
    let trends = await this.getTrends(
      options.relevance === 'market' ? undefined : organizationId,
      options.relevance === 'market' ? undefined : brandId,
      platform,
      {
        allowFetchIfMissing: options.allowFetchIfMissing ?? false,
      },
    );

    if (options.timeframe) {
      trends = trends.filter((trend) =>
        isWithinTimeframe(
          { publishedAt: trend.updatedAt ?? trend.createdAt },
          options.timeframe,
        ),
      );
    }
    trends =
      options.relevance === 'market'
        ? keepMarketTrends(trends)
        : trends.filter(isLiveTrend);

    // Brand discovery never substitutes the global chart for a missing match.
    if (options.relevance !== 'market' && brandId && organizationId) {
      const [brand, preferences] = await Promise.all([
        this.brandsService.findOne({
          id: brandId,
          organizationId,
          isDeleted: false,
        }),
        this.trendPreferencesService.getPreferences(organizationId, brandId),
      ]);
      if (!brand) throw new NotFoundException('Brand');
      const context = [
        brand.description,
        ...(preferences?.keywords ?? []),
        ...(preferences?.categories ?? []),
        ...(preferences?.hashtags ?? []),
      ]
        .filter(Boolean)
        .join(' ');
      trends = this.trendFilteringService.filterTrendsByBrandDescription(
        trends,
        context,
        true,
      );
      const queries = buildBrandNicheQueries({
        description: brand.description,
        keywords: preferences?.keywords,
        categories: preferences?.categories,
        hashtags: preferences?.hashtags,
      });
      trends = trends.filter(
        (trend) =>
          countNicheTermMatches(
            { title: trend.topic, hashtags: trend.metadata?.hashtags },
            queries,
          ) > 0,
      );
      const platforms = preferences?.platforms ?? [];
      if (platforms.length) {
        trends = trends.filter((trend) => platforms.includes(trend.platform));
      }
    } else if (options.relevance !== 'market' && organizationId) {
      const preferences = await this.trendPreferencesService.getPreferences(
        organizationId,
        brandId,
      );
      if (preferences)
        trends = this.trendFilteringService.filterTrendsByPreferences(
          trends,
          preferences,
        );
    }

    // Mark trends that require authentication
    const enrichedTrends = trends.map((trend) => {
      return new TrendEntity({
        ...trend,
        requiresAuth:
          (trend.requiresAuth ||
            (options.relevance !== 'market' && !!organizationId)) &&
          !connectedPlatforms.includes(trend.platform),
      });
    });

    return {
      connectedPlatforms,
      lockedPlatforms,
      trends: enrichedTrends,
    };
  }

  async getTrendsDiscovery(
    organizationId?: string,
    brandId?: string,
    platform?: string,
    relevance?: 'market' | 'brand',
    timeframe?: Timeframe.H24 | Timeframe.H72 | Timeframe.D7,
  ): Promise<{
    trends: TrendDiscoveryItem[];
    connectedPlatforms: string[];
    lockedPlatforms: string[];
  }> {
    const result = await this.getTrendsWithAccessControl(
      organizationId,
      brandId,
      platform,
      { relevance, timeframe },
    );

    const trends = await Promise.all(
      result.trends.map(async (trend) =>
        this.trendSourcePreviewService.buildTrendDiscoveryItem(
          trend,
          organizationId,
        ),
      ),
    );

    return {
      connectedPlatforms: result.connectedPlatforms,
      lockedPlatforms: result.lockedPlatforms,
      trends,
    };
  }

  /**
   * Generate AI-powered content ideas for trends
   */
  generateContentIdeas(
    trends: TrendEntity[],
    limit: number = 10,
    onBilling?: (amount: number) => void,
    brand?: TrendIdeaBrandContext,
    byokApiKeyOverride?: string,
  ): Promise<Map<string, TrendIdea[]>> {
    return this.trendContentIdeasService.generateContentIdeas(
      trends,
      limit,
      onBilling,
      brand,
      byokApiKeyOverride,
    );
  }

  generateDigestAngles(
    trends: Array<{ matchedTerms?: string[]; platform: string; topic: string }>,
    brand: TrendIdeaBrandContext,
    byokApiKeyOverride?: string,
  ): Promise<Map<number, TrendDigestAngle>> {
    return this.trendContentIdeasService.generateDigestAngles(
      trends,
      brand,
      byokApiKeyOverride,
    );
  }

  /**
   * Mark expired trends as historical
   */
  markExpiredTrendsAsHistorical(): Promise<number> {
    return this.trendAnalysisService.markExpiredTrendsAsHistorical();
  }

  /**
   * Refresh trends manually (mark old as historical, fetch fresh)
   */
  async refreshTrends(
    organizationId?: string,
    brandId?: string,
  ): Promise<TrendEntity[]> {
    await this.trendAnalysisService.markCurrentTrendsAsHistorical(
      organizationId,
      brandId,
    );
    return runWithDefaultApifyCaller('trends.refresh-manual', () =>
      this.fetchAndHydrateTrends(organizationId, brandId),
    );
  }

  async precomputeGlobalTrendSourcePreview(): Promise<{ processed: number }> {
    const trends = await this.getTrends();
    const hydratedTrends =
      await this.trendSourcePreviewService.precomputeTrendSourcePreview(
        trends,
        {
          force: true,
          // The refresh that created these trends already spent the batch's
          // live previews on the most viral ones; this pass only hydrates.
          maxLiveFetches: 0,
          writeScope: { organizationId: null },
        },
      );
    await this.trendReferenceCorpusService.syncTrendReferences(
      hydratedTrends.map((trend) =>
        this.trendSourcePreviewService.toSyncTrendInput(trend),
      ),
    );
    const processed = hydratedTrends.length;

    await this.trendSourcePreviewService.invalidateContentCache([
      'trends:content',
    ]);

    return { processed };
  }

  async getReferenceCorpus(
    organizationId?: string,
    brandId?: string,
    options: {
      authorHandle?: string;
      includePaidCreative?: boolean;
      intendedUse?: TrendSourceIntendedUse;
      limit?: number;
      platform?: string;
      sourceKind?: TrendSourceKind;
      trendId?: string;
    } = {},
  ): Promise<TrendSourceReferenceResult> {
    return this.trendReferenceCorpusService.getReferenceCorpus(
      organizationId,
      brandId,
      options,
    );
  }

  async getPromptReferencePacks(
    organizationId?: string,
    brandId?: string,
    options: Parameters<
      TrendReferenceCorpusService['getPromptReferencePacks']
    >[2] = {},
  ): ReturnType<TrendReferenceCorpusService['getPromptReferencePacks']> {
    return this.trendReferenceCorpusService.getPromptReferencePacks(
      organizationId,
      brandId,
      options,
    );
  }

  async getTopReferenceAccounts(
    organizationId?: string,
    brandId?: string,
    options: {
      limit?: number;
      platform?: string;
    } = {},
  ): Promise<TrendSourceAccountResult> {
    return this.trendReferenceCorpusService.getTopReferenceAccounts(
      organizationId,
      brandId,
      options,
    );
  }

  getCorpusFreshnessHealth(
    options: {
      platform?: string;
      organizationId?: string;
      isPlatformAdmin?: boolean;
    } = {},
  ): Promise<TrendCorpusFreshnessResult> {
    return this.trendReferenceCorpusService.getCorpusFreshnessHealth(options);
  }

  /**
   * Get historical trends for AI analysis
   */
  getHistoricalTrends(
    options: HistoricalTrendsOptions = {},
  ): Promise<TrendEntity[]> {
    return this.trendAnalysisService.getHistoricalTrends(options);
  }

  /**
   * Analyze trend patterns using historical data
   */
  analyzeTrendPatterns(
    topic: string,
    platform: string,
    daysBack: number = 7,
  ): Promise<TrendPatternAnalysis> {
    return this.trendAnalysisService.analyzeTrendPatterns(
      topic,
      platform,
      daysBack,
    );
  }

  /**
   * Get a single trend by ID
   */
  getTrendById(
    trendId: string,
    organizationId?: string,
  ): Promise<TrendEntity | null> {
    return this.trendQueryService.getTrendById(trendId, organizationId);
  }

  async getTrendSourceItems(
    trendId: string,
    organizationId?: string,
    limit: number = 5,
  ): Promise<TrendSourceItem[]> {
    const trend = await this.trendQueryService.getTrendById(
      trendId,
      organizationId,
    );
    if (!trend) {
      return [];
    }

    return this.trendSourcePreviewService.getAnnotatedSourceItems(trend, limit);
  }

  async getTrendContent(
    organizationId?: string,
    brandId?: string,
    options: {
      platform?: string;
      limit?: number;
      refresh?: boolean;
    } = {},
  ): Promise<TrendContentResult> {
    if (organizationId && brandId) {
      const brand = await this.brandsService.findOneSelect(
        { id: brandId, organizationId, isDeleted: false },
        { id: true },
      );
      if (!brand) throw new NotFoundException('Brand');
    }
    return this.trendSourcePreviewService.getTrendContent(
      { brandId, organizationId },
      options,
      () =>
        this.getTrendsWithAccessControl(
          organizationId,
          brandId,
          options.platform,
        ),
    );
  }

  /**
   * Get related trends (same topic, different platforms)
   */
  getRelatedTrends(
    topic: string,
    excludePlatform: string,
    organizationId?: string,
    limit: number = 10,
  ): Promise<TrendEntity[]> {
    return this.trendFilteringService.getRelatedTrends(
      topic,
      excludePlatform,
      organizationId,
      limit,
    );
  }

  /**
   * Get viral videos
   */
  getViralVideos(options?: {
    platform?: string;
    limit?: number;
    minViralScore?: number;
    timeframe?: Timeframe.H24 | Timeframe.H72 | Timeframe.D7;
  }): Promise<TrendingVideoDocument[]> {
    return this.trendVideoService.getViralVideos(options);
  }

  async getBrandViralVideos(
    organizationId: string,
    brandId: string,
    options: Parameters<TrendVideoService['getViralVideos']>[0],
  ): Promise<TrendingVideoDocument[]> {
    if (!organizationId || !brandId) return [];
    const [brand, preferences] = await Promise.all([
      this.brandsService.findOne({
        id: brandId,
        organizationId,
        isDeleted: false,
      }),
      this.trendPreferencesService.getPreferences(organizationId, brandId),
    ]);
    if (!brand) throw new NotFoundException('Brand');
    const queries = buildBrandNicheQueries({
      categories: preferences?.categories,
      description: brand.description,
      hashtags: preferences?.hashtags,
      keywords: preferences?.keywords,
    });
    if (queries.length === 0) return [];
    const isPlatformAllowed = (video: TrendingVideoDocument) =>
      (!preferences?.platforms?.length ||
        (typeof video.platform === 'string' &&
          preferences.platforms.includes(video.platform))) &&
      (!options?.platform || video.platform === options.platform);
    // Match before applying the requested page size, so popular unrelated
    // videos cannot crowd brand-relevant candidates out of the first page.
    const [globalVideos, nicheVideos] = await Promise.all([
      this.trendVideoService.getViralVideos({
        ...options,
        limit: 100,
      }),
      this.trendBrandNicheVideoService.get(organizationId, brandId),
    ]);
    const globalMatches = globalVideos.filter(
      (video) =>
        video.isCurrent !== false &&
        (!video.expiresAt ||
          new Date(video.expiresAt).getTime() > Date.now()) &&
        isWithinTimeframe(video, options?.timeframe) &&
        isPlatformAllowed(video) &&
        countNicheTermMatches(video, queries) > 0,
    );
    // Videos found by searching the brand's own niche lead the feed: the
    // shared pool is only generic viral clips filtered after the fact.
    const seen = new Set<string>();
    const merged = [
      ...nicheVideos.filter(
        (video) =>
          (queries.includes(
            typeof video.nicheQuery === 'string' ? video.nicheQuery : '',
          ) ||
            countNicheTermMatches(video, queries) > 0) &&
          video.isCurrent !== false &&
          (!video.expiresAt ||
            new Date(video.expiresAt).getTime() > Date.now()) &&
          isPlatformAllowed(video) &&
          isWithinTimeframe(video, options?.timeframe),
      ),
      ...globalMatches,
    ].filter((video) => {
      const key = `${video.platform}:${video.externalId ?? video.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return rankBrandVideos(merged, queries).slice(0, options?.limit ?? 12);
  }

  /**
   * The niche terms of one brand (keywords, hashtags, categories, else the
   * leading words of its description), the same ones the Trends page matches
   * on. Empty when the brand is missing or has set nothing to match.
   */
  async getBrandNicheTerms(
    organizationId: string,
    brandId: string,
  ): Promise<string[]> {
    return (await this.readBrandNiche(organizationId, brandId))?.terms ?? [];
  }

  /** The organization's brands, so a caller with no brand can pick or ask. */
  async listBrandChoices(
    organizationId: string,
  ): Promise<Array<{ id: string; label: string }>> {
    const brands = await this.brandsService.find({
      isDeleted: false,
      organizationId,
    });
    return brands.map((brand) => ({
      id: String(brand.id),
      label: brand.label || String(brand.id),
    }));
  }

  /**
   * Cached trends of one brand's niche, read through the same filter as the
   * Trends page. A brand with no niche terms, or no match, gets an empty list,
   * never the shared market feed. Null when the brand is not in the
   * organization.
   */
  async getBrandNicheTrends(
    organizationId: string,
    brandId: string,
    platforms: string[],
  ): Promise<BrandNicheTrends | null> {
    const niche = await this.readBrandNiche(organizationId, brandId);
    if (!niche) return null;
    if (niche.terms.length === 0) return { ...niche, trends: [] };

    const reads = await Promise.all(
      platforms.map((platform) =>
        this.getTrendsWithAccessControl(organizationId, brandId, platform, {
          allowFetchIfMissing: false,
          relevance: 'brand',
        }),
      ),
    );
    return { ...niche, trends: reads.flatMap((read) => read.trends) };
  }

  private async readBrandNiche(
    organizationId: string,
    brandId: string,
  ): Promise<{ brand: { id: string; label: string }; terms: string[] } | null> {
    const [brand, preferences] = await Promise.all([
      this.brandsService.findOne({
        id: brandId,
        isDeleted: false,
        organizationId,
      }),
      this.trendPreferencesService.getPreferences(organizationId, brandId),
    ]);
    if (!brand) return null;
    return {
      brand: { id: String(brand.id), label: brand.label || String(brand.id) },
      terms: buildBrandNicheQueries({
        categories: preferences?.categories,
        description: brand.description,
        hashtags: preferences?.hashtags,
        keywords: preferences?.keywords,
      }),
    };
  }

  /**
   * What the daily digest is built from: the org's default brand and only the
   * videos and topics that match that brand's niche. Returns null when the org
   * has no brand or the brand has no niche to match, so the digest sends
   * nothing instead of falling back to the global chart (mostly music).
   */
  async getBrandDigestSources(
    organizationId: string,
    options: { minViralScore: number },
  ): Promise<BrandDigestSources | null> {
    const brands = await this.brandsService.find({
      isDeleted: false,
      organizationId,
    });
    const brand =
      brands.find((candidate) => candidate.isDefault) ??
      [...brands].sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      )[0];
    if (!brand) return null;

    const preferences = await this.trendPreferencesService.getPreferences(
      organizationId,
      brand.id,
    );
    const queries = buildBrandNicheQueries({
      categories: preferences?.categories,
      description: brand.description,
      hashtags: preferences?.hashtags,
      keywords: preferences?.keywords,
    });
    if (queries.length === 0) return null;

    const [videos, corpus] = await Promise.all([
      this.getBrandViralVideos(organizationId, brand.id, {
        limit: 30,
        minViralScore: options.minViralScore,
      }),
      this.getTrendsWithAccessControl(organizationId, brand.id, undefined, {
        allowFetchIfMissing: false,
        relevance: 'brand',
      }),
    ]);

    return {
      brand: {
        description: brand.description ?? undefined,
        id: brand.id,
        label: brand.label,
      },
      topics: await this.trendBrandDigestService.buildTopics(
        corpus.trends,
        queries,
        organizationId,
      ),
      videos: this.trendBrandDigestService.tagVideos(videos, queries),
    };
  }

  /** A read of this brand's Trends: remembers it and may start one niche search. */
  noteBrandRead(organizationId?: string, brandId?: string): Promise<void> {
    return this.trendBrandReadService.noteRead(
      organizationId,
      brandId,
      (org, brand) => this.fetchAndCacheBrandNicheVideos(org, brand),
    );
  }

  hasBrandReadRecently(organizationId: string, brandId: string) {
    return this.trendBrandReadService.hasReadRecently(organizationId, brandId);
  }

  /**
   * Refresh the niche videos for one brand from its keywords, hashtags and
   * categories. Runs from the scheduled scoped refresh for brands that read
   * their trends, and once from the first read of a brand with none.
   */
  async fetchAndCacheBrandNicheVideos(
    organizationId: string,
    brandId: string,
  ): Promise<number> {
    const [brand, preferences] = await Promise.all([
      this.brandsService.findOne({
        id: brandId,
        organizationId,
        isDeleted: false,
      }),
      this.trendPreferencesService.getPreferences(organizationId, brandId),
    ]);
    if (!brand) throw new NotFoundException('Brand');
    const queries = buildBrandNicheQueries({
      categories: preferences?.categories,
      description: brand.description,
      hashtags: preferences?.hashtags,
      keywords: preferences?.keywords,
    });
    if (
      preferences?.platforms?.length &&
      !preferences.platforms.includes('tiktok')
    ) {
      return 0;
    }
    return this.trendBrandNicheVideoService.fetchAndCache(
      organizationId,
      brandId,
      queries,
    );
  }

  /**
   * Fetch and store viral videos from Apify
   */
  fetchAndCacheViralVideos(platform: string): Promise<number> {
    return this.trendVideoService.fetchAndCacheViralVideos(platform);
  }

  /**
   * Get trending hashtags
   */
  async getTrendingHashtags(
    options?: Parameters<TrendVideoService['getViralVideos']>[0],
  ): Promise<TrendingHashtagDocument[]> {
    if (options?.timeframe)
      return observedHashtags(
        await this.getViralVideos({ ...options, limit: 100 }),
        options.limit ?? 24,
      );
    return this.trendVideoService.getTrendingHashtags(options);
  }

  async getBrandTrendingHashtags(
    organizationId: string,
    brandId: string,
    options: Parameters<TrendVideoService['getViralVideos']>[0],
  ) {
    return observedHashtags(
      await this.getBrandViralVideos(organizationId, brandId, {
        ...options,
        limit: 100,
      }),
      options?.limit ?? 24,
    );
  }

  /**
   * Fetch and store trending hashtags
   */
  fetchAndCacheHashtags(platform: string): Promise<number> {
    return this.trendVideoService.fetchAndCacheHashtags(platform);
  }

  /**
   * Get trending sounds
   */
  async getTrendingSounds(
    options?: Parameters<TrendVideoService['getViralVideos']>[0],
  ): Promise<TrendingSoundDocument[]> {
    if (options?.platform && options.platform !== 'tiktok') return [];
    if (options?.timeframe)
      return observedSounds(
        await this.getViralVideos({ ...options, limit: 100 }),
        options.limit ?? 12,
      );
    return this.trendVideoService.getTrendingSounds(options);
  }

  async getBrandTrendingSounds(
    organizationId: string,
    brandId: string,
    options: Parameters<TrendVideoService['getViralVideos']>[0],
  ) {
    return observedSounds(
      await this.getBrandViralVideos(organizationId, brandId, {
        ...options,
        limit: 100,
      }),
      options?.limit ?? 12,
    );
  }

  /**
   * Fetch and store trending sounds
   */
  deriveAndCacheTwitterHashtags(): Promise<number> {
    return this.trendVideoService.deriveAndCacheTwitterHashtags();
  }

  fetchAndCacheSounds(): Promise<number> {
    return this.trendVideoService.fetchAndCacheSounds();
  }

  /**
   * Get cross-platform viral leaderboard
   */
  getViralLeaderboard(options?: {
    timeframe?: Timeframe.H24 | Timeframe.H72 | Timeframe.D7;
    limit?: number;
  }): Promise<TrendingVideoDocument[]> {
    return this.trendVideoService.getViralLeaderboard(options);
  }

  /**
   * Mark expired videos as historical
   */
  markExpiredVideosAsHistorical(): Promise<number> {
    return this.trendVideoService.markExpiredVideosAsHistorical();
  }

  /**
   * Mark expired hashtags as historical
   */
  markExpiredHashtagsAsHistorical(): Promise<number> {
    return this.trendVideoService.markExpiredHashtagsAsHistorical();
  }

  /**
   * Mark expired sounds as historical
   */
  markExpiredSoundsAsHistorical(): Promise<number> {
    return this.trendVideoService.markExpiredSoundsAsHistorical();
  }
}
