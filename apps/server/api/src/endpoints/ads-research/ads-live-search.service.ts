import { createHash } from 'node:crypto';
import type { AdPerformanceDocument } from '@api/collections/ad-performance/schemas/ad-performance.schema';
import { AdPerformanceService } from '@api/collections/ad-performance/services/ad-performance.service';
import { savedHostname } from '@api/collections/ad-performance/utils/ad-performance-discovery.util';
import { buildPaidCreativeReferenceClassification } from '@api/collections/trends/utils/trend-source-classification.util';
import {
  buildDiscoveryArchiveUrl,
  DISCOVERY_ISO_COUNTRIES,
} from '@api/endpoints/ads-research/ads-discovery.service';
import { ResearchScanLimitReachedException } from '@api/helpers/exceptions/research-scan-limit/research-scan-limit.exception';
import { CacheService } from '@api/services/cache/cache.service';
import { PaidCreativeProviderRegistry } from '@api/services/paid-creative-research/providers/paid-creative-provider.registry';
import { ResearchAccessService } from '@api/services/research-access/research-access.service';
import { ResearchScanService } from '@api/services/research-access/research-scan.service';
import {
  AdsPlatform,
  type AdWatchlistPlatform,
} from '@genfeedai/contracts/interfaces';
import type {
  AdsLiveSearchInput,
  AdsLiveSearchItem,
  AdsLiveSearchResponse,
} from '@genfeedai/contracts/interfaces/integrations/ads-discovery.interface';
import {
  isPaidCreativePlatform,
  type NormalizedPaidCreativeRecord,
  type PaidCreativePlatform,
  partitionPaidCreativeMediaUrls,
  resolvePaidCreativeAdPlatform,
  resolvePaidCreativeProvider,
  TIKTOK_AD_LIBRARY_COUNTRIES,
} from '@genfeedai/integrations/ads';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

const DEFAULT_LIVE_SEARCH_LIMIT = 10;
const MAX_LIVE_SEARCH_LIMIT = 20;
const MIN_KEYWORD_LENGTH = 2;
const MAX_KEYWORD_LENGTH = 100;
const KEYWORD_SEARCH_COOLDOWN_SECONDS = 5 * 60;
const HTTP_URL_PATTERN = /^https?:\/\//i;

const KEYWORD_SEARCH_PLATFORMS: ReadonlySet<string> = new Set([
  AdsPlatform.META,
  AdsPlatform.TIKTOK,
]);

const KNOWN_UNAVAILABLE_MESSAGES: ReadonlySet<string> = new Set([
  'paid_creative_country_unsupported',
  'research_collection_start_unreconciled',
  'research_paid_access_required',
  'research_subscription_unverified',
]);

type ValidatedLiveSearchQuery = {
  brandId?: string;
  countries: string[];
  keyword: string;
  limit: number;
  mediaType: 'visual' | 'image' | 'video';
  platform: string;
};

function isHttpUrl(value: string): boolean {
  return HTTP_URL_PATTERN.test(value);
}

function uniqueHttpUrls(values: readonly string[] | undefined): string[] {
  if (!values?.length) return [];
  return [...new Set(values.filter(isHttpUrl))];
}

function describeBlockerReason(platform: string, reason: string): string {
  switch (reason) {
    case 'paid_creative_apify_token_missing':
      return platform === AdsPlatform.META
        ? 'Meta Ad Library search is unavailable because neither a Vexqo API key nor a platform Apify token is configured.'
        : 'Ad library search is unavailable because no platform Apify token is configured.';
    case 'research_paid_access_required':
      return 'Live ad library search requires an active paid plan or a configured Vexqo API key.';
    case 'research_subscription_unverified':
      return 'Could not verify your subscription status. Try again shortly.';
    case 'research_collection_start_unreconciled':
      return 'Could not confirm whether the archive run started. It is safe to retry shortly.';
    case 'paid_creative_country_unsupported':
      return 'The selected country is not supported by this ad library.';
    case 'paid_creative_snapshot_write_failed':
      return 'Ads were fetched from the archive, but saving them to the research corpus failed.';
    default:
      return 'The ad library archive is temporarily unavailable. Try again shortly.';
  }
}

function resolveItemMediaType(
  creative: NormalizedPaidCreativeRecord,
  imageUrls: string[],
  videoUrls: string[],
): AdsLiveSearchItem['mediaType'] {
  if (creative.adFormat?.toLowerCase() === 'text') return 'text';
  if (videoUrls.length > 0) return 'video';
  if (creative.creativeType === 'video' && imageUrls.length > 0) return 'video';
  if (creative.creativeType === 'carousel' && imageUrls.length > 0) {
    return 'carousel';
  }
  if (imageUrls.length > 0) return 'image';
  return creative.creativeType === 'text' ? 'text' : 'unknown';
}

function matchesMediaTypeFilter(
  filter: 'visual' | 'image' | 'video',
  itemMediaType: AdsLiveSearchItem['mediaType'],
  imageUrls: string[],
  videoUrls: string[],
): boolean {
  if (itemMediaType === 'text' || itemMediaType === 'unknown') return false;
  if (filter === 'video') return itemMediaType === 'video';
  if (filter === 'image') {
    return (
      (itemMediaType === 'image' || itemMediaType === 'carousel') &&
      imageUrls.length > 0 &&
      videoUrls.length === 0
    );
  }
  return imageUrls.length > 0 || videoUrls.length > 0;
}

export function validateLiveSearchInput(
  input: AdsLiveSearchInput,
): ValidatedLiveSearchQuery {
  const platform =
    typeof input.platform === 'string' && input.platform.trim().length > 0
      ? input.platform.trim().toLowerCase()
      : AdsPlatform.META;
  const keyword = typeof input.keyword === 'string' ? input.keyword.trim() : '';
  if (
    keyword.length < MIN_KEYWORD_LENGTH ||
    keyword.length > MAX_KEYWORD_LENGTH
  ) {
    throw new BadRequestException(
      `keyword must contain ${MIN_KEYWORD_LENGTH} to ${MAX_KEYWORD_LENGTH} characters`,
    );
  }
  const mediaType = input.mediaType ?? 'visual';
  if (!['visual', 'image', 'video'].includes(mediaType)) {
    throw new BadRequestException('mediaType must be visual, image or video');
  }
  const limit = input.limit ?? DEFAULT_LIVE_SEARCH_LIMIT;
  if (
    !Number.isFinite(limit) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_LIVE_SEARCH_LIMIT
  ) {
    throw new BadRequestException(
      `limit must be an integer from 1 to ${MAX_LIVE_SEARCH_LIMIT}`,
    );
  }
  if (input.countries !== undefined && !Array.isArray(input.countries)) {
    throw new BadRequestException('countries must be an array of ISO codes');
  }
  const countries = [
    ...new Set(
      (input.countries ?? [])
        .map((country) =>
          typeof country === 'string' ? country.trim().toUpperCase() : '',
        )
        .filter(Boolean),
    ),
  ].sort();
  if (
    countries.length > 3 ||
    countries.some((country) => !DISCOVERY_ISO_COUNTRIES.has(country))
  ) {
    throw new BadRequestException('Choose up to three ISO countries');
  }
  if (countries.length > 0 && limit < countries.length) {
    throw new BadRequestException('limit must cover every selected country');
  }
  if (
    platform === AdsPlatform.TIKTOK &&
    countries.some((country) => !TIKTOK_AD_LIBRARY_COUNTRIES.includes(country))
  ) {
    throw new BadRequestException(
      'TikTok library covers EEA, UK and Switzerland',
    );
  }
  return {
    brandId: input.brandId,
    countries,
    keyword,
    limit,
    mediaType,
    platform,
  };
}

/**
 * Gated live keyword search against public ad transparency archives (Meta Ad
 * Library first, plus TikTok Ads Library).
 *
 * Persists returned creatives into the tenant's `discovery:<platform>` bucket
 * inside `ad_performance` (`scope: 'organization'`, `researchSource` in
 * `PAID_CREATIVE_RESEARCH_SOURCES`), so every returned ad carries a stable
 * public `AdPerformance` ID that `GET /ads/research/public/:id`,
 * `GET /ads/research`, and `GET /ads/research/discover` all resolve.
 */
@Traced()
@Injectable()
export class AdsLiveSearchService {
  private readonly logContext = 'AdsLiveSearchService';

  constructor(
    private readonly adPerformanceService: AdPerformanceService,
    private readonly cacheService: CacheService,
    private readonly loggerService: LoggerService,
    private readonly providerRegistry: PaidCreativeProviderRegistry,
    private readonly researchAccessService: ResearchAccessService,
    private readonly researchScanService: ResearchScanService,
  ) {}

  async search(
    organizationId: string,
    input: AdsLiveSearchInput,
  ): Promise<AdsLiveSearchResponse> {
    const query = validateLiveSearchInput(input);
    const base: Omit<AdsLiveSearchResponse, 'ads' | 'resultCount' | 'status'> =
      {
        countries: query.countries,
        mediaType: query.mediaType,
        platform: query.platform,
        query: query.keyword,
      };

    if (!KEYWORD_SEARCH_PLATFORMS.has(query.platform)) {
      return this.buildUnsupportedResponse(organizationId, query, base);
    }

    const platform = query.platform as PaidCreativePlatform &
      AdWatchlistPlatform;
    const adapter = this.providerRegistry.resolve(platform);

    const access = await this.researchAccessService.decide(organizationId);
    if (
      !access.isAllowed &&
      access.reason === 'research_subscription_unverified'
    ) {
      return this.unavailableResponse(
        base,
        platform,
        'research_subscription_unverified',
      );
    }

    const readiness = await adapter.getReadiness(organizationId);
    if (!readiness.available) {
      return this.unavailableResponse(
        base,
        platform,
        readiness.blockers[0] ?? 'paid_creative_source_unavailable',
        readiness.documentationUrl,
      );
    }

    const fetched = await this.runCooldownGatedScan({
      adapter,
      base,
      documentationUrl: readiness.documentationUrl,
      organizationId,
      platform,
      query,
    });
    if ('response' in fetched) {
      return fetched.response;
    }

    return this.persistAndBuildResponse({
      base,
      creatives: fetched.creatives,
      documentationUrl: readiness.documentationUrl,
      organizationId,
      platform,
      query,
    });
  }

  private async buildUnsupportedResponse(
    organizationId: string,
    query: ValidatedLiveSearchQuery,
    base: Omit<AdsLiveSearchResponse, 'ads' | 'resultCount' | 'status'>,
  ): Promise<AdsLiveSearchResponse> {
    const documentationUrl = isPaidCreativePlatform(query.platform)
      ? (
          await this.providerRegistry
            .resolve(query.platform)
            .getReadiness(organizationId)
        ).documentationUrl
      : undefined;
    const isAdvertiserLookupOnly =
      query.platform === AdsPlatform.GOOGLE || query.platform === 'youtube';
    return {
      ...base,
      ads: [],
      documentationUrl,
      reason: isAdvertiserLookupOnly
        ? 'paid_creative_keyword_search_unsupported'
        : 'paid_creative_platform_unsupported',
      reasonMessage: isAdvertiserLookupOnly
        ? 'Google and YouTube archives only support advertiser domain or AR advertiser ID lookup, not live keyword search.'
        : `Live keyword ad search is not supported for platform "${query.platform}". Supported platforms: meta, tiktok.`,
      resultCount: 0,
      status: 'unsupported',
    };
  }

  private unavailableResponse(
    base: Omit<AdsLiveSearchResponse, 'ads' | 'resultCount' | 'status'>,
    platform: string,
    reason: string,
    documentationUrl?: string,
  ): AdsLiveSearchResponse {
    return {
      ...base,
      ads: [],
      documentationUrl,
      reason,
      reasonMessage: describeBlockerReason(platform, reason),
      resultCount: 0,
      status: 'unavailable',
    };
  }

  private async runCooldownGatedScan(params: {
    adapter: ReturnType<PaidCreativeProviderRegistry['resolve']>;
    base: Omit<AdsLiveSearchResponse, 'ads' | 'resultCount' | 'status'>;
    documentationUrl: string;
    organizationId: string;
    platform: PaidCreativePlatform & AdWatchlistPlatform;
    query: ValidatedLiveSearchQuery;
  }): Promise<
    | { creatives: NormalizedPaidCreativeRecord[] }
    | { response: AdsLiveSearchResponse }
  > {
    const { adapter, base, documentationUrl, organizationId, platform, query } =
      params;
    const subjectHash = createHash('sha256')
      .update(
        JSON.stringify([
          organizationId,
          platform,
          query.keyword.toLowerCase(),
          query.countries,
          query.mediaType,
        ]),
      )
      .digest('hex');
    const cooldownKey = `ads-live-search:cooldown:v1:${subjectHash}`;
    const claim = await this.cacheService.claimOnce(
      cooldownKey,
      KEYWORD_SEARCH_COOLDOWN_SECONDS,
    );
    if (claim === 'duplicate') {
      throw new HttpException(
        'This keyword was searched recently. Read saved results with ads discovery or try again in a few minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    try {
      const creatives = await this.researchScanService.runScan(
        {
          library: 'ads',
          organizationId,
          subjectKey: `keyword:${platform}:${subjectHash.slice(0, 24)}`,
        },
        () =>
          adapter.fetchCreatives({
            ...(query.countries.length ? { countries: query.countries } : {}),
            limit: query.limit,
            mediaType: query.mediaType,
            mode: 'keyword',
            organizationId,
            platform,
            query: query.keyword,
          }),
      );
      return { creatives };
    } catch (error: unknown) {
      if (error instanceof ResearchScanLimitReachedException) {
        if (claim === 'claimed') {
          await this.cacheService.del(cooldownKey);
        }
        const nextScanAt = error.nextAvailableAt.toISOString();
        return {
          response: {
            ...base,
            ads: [],
            documentationUrl,
            nextScanAt,
            reason: 'research_scan_limit_reached',
            reasonMessage: `Ad research scan limit reached. Next scan opens at ${nextScanAt}.`,
            resultCount: 0,
            status: 'unavailable',
          },
        };
      }
      const knownReason = this.readKnownUnavailableReason(error);
      if (knownReason) {
        return {
          response: this.unavailableResponse(
            base,
            platform,
            knownReason,
            documentationUrl,
          ),
        };
      }
      this.loggerService.error(
        `${this.logContext} live search failed for ${platform}`,
        error,
      );
      return {
        response: this.unavailableResponse(
          base,
          platform,
          'paid_creative_source_unavailable',
          documentationUrl,
        ),
      };
    }
  }

  private async persistAndBuildResponse(params: {
    base: Omit<AdsLiveSearchResponse, 'ads' | 'resultCount' | 'status'>;
    creatives: NormalizedPaidCreativeRecord[];
    documentationUrl: string;
    organizationId: string;
    platform: PaidCreativePlatform & AdWatchlistPlatform;
    query: ValidatedLiveSearchQuery;
  }): Promise<AdsLiveSearchResponse> {
    const {
      base,
      creatives,
      documentationUrl,
      organizationId,
      platform,
      query,
    } = params;
    const candidates = this.filterAndDeduplicate(
      creatives,
      query.mediaType,
      query.limit,
    );
    if (candidates.length === 0) {
      return {
        ...base,
        ads: [],
        documentationUrl,
        reason: 'no_matching_ads',
        reasonMessage: `No matching ${query.mediaType} ads found for "${query.keyword}" on ${platform}.`,
        resultCount: 0,
        status: 'empty',
      };
    }

    const observedAt = new Date();
    const snapshotId = `discovery:${platform}:${observedAt.toISOString()}`;
    const records = candidates.map(({ creative, imageUrls, videoUrls }) =>
      this.toDiscoveryRecord({
        brandId: query.brandId,
        creative,
        imageUrls,
        keyword: query.keyword,
        observedAt,
        organizationId,
        platform,
        snapshotId,
        videoUrls,
      }),
    );

    let persisted: AdPerformanceDocument[];
    try {
      persisted = await this.adPerformanceService.upsertBatchAtomic(records);
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.logContext} failed to persist live search results for ${platform}`,
        error,
      );
      return this.unavailableResponse(
        base,
        platform,
        'paid_creative_snapshot_write_failed',
        documentationUrl,
      );
    }

    const ads = candidates.map((candidate, index) =>
      this.toSearchItem({
        candidate,
        observedAt,
        platform,
        savedId: persisted[index].id,
      }),
    );

    return {
      ...base,
      ads,
      documentationUrl,
      resultCount: ads.length,
      status: 'ready',
    };
  }

  private toSearchItem(params: {
    candidate: {
      creative: NormalizedPaidCreativeRecord;
      imageUrls: string[];
      itemMediaType: AdsLiveSearchItem['mediaType'];
      videoUrls: string[];
    };
    observedAt: Date;
    platform: PaidCreativePlatform & AdWatchlistPlatform;
    savedId: string;
  }): AdsLiveSearchItem {
    const { candidate, observedAt, platform, savedId } = params;
    const { creative, imageUrls, itemMediaType, videoUrls } = candidate;
    const externalAdId = creative.externalAdId ?? '';
    const archiveUrl =
      creative.archiveUrl ??
      buildDiscoveryArchiveUrl(
        platform,
        creative.externalAccountId,
        externalAdId,
      );
    const mediaUrls = uniqueHttpUrls([
      ...(creative.creativeMediaUrls ?? []),
      ...videoUrls,
      ...imageUrls,
    ]);
    const advertiserName =
      creative.advertiserName ??
      creative.advertiserHandle ??
      (creative.externalAccountId || 'Advertiser');

    return {
      advertiser: {
        handle: creative.advertiserHandle,
        id: creative.externalAccountId || undefined,
        name: advertiserName,
      },
      archiveUrl,
      countries: creative.targetingCountries ?? [],
      cta: creative.ctaText,
      endedAt: creative.presentationEndDate,
      externalAdId,
      headline: creative.headlineText,
      id: savedId,
      imageUrls,
      isActive:
        typeof creative.isHalted === 'boolean' ? !creative.isHalted : undefined,
      landingPageUrl: creative.landingPageUrl,
      mediaType: itemMediaType,
      mediaUrls,
      observedAt: observedAt.toISOString(),
      platform,
      source: 'public',
      startedAt: creative.presentationStartDate,
      text: creative.bodyText ?? creative.creativeContent,
      thumbnailUrl: imageUrls[0] ?? videoUrls[0],
      videoUrls,
    };
  }

  private readKnownUnavailableReason(error: unknown): string | null {
    if (!(error instanceof ServiceUnavailableException)) return null;
    return KNOWN_UNAVAILABLE_MESSAGES.has(error.message) ? error.message : null;
  }

  private filterAndDeduplicate(
    creatives: NormalizedPaidCreativeRecord[],
    mediaType: 'visual' | 'image' | 'video',
    limit: number,
  ): Array<{
    creative: NormalizedPaidCreativeRecord;
    imageUrls: string[];
    itemMediaType: AdsLiveSearchItem['mediaType'];
    videoUrls: string[];
  }> {
    const seen = new Set<string>();
    const results: Array<{
      creative: NormalizedPaidCreativeRecord;
      imageUrls: string[];
      itemMediaType: AdsLiveSearchItem['mediaType'];
      videoUrls: string[];
    }> = [];

    for (const creative of creatives) {
      if (!creative.externalAdId || seen.has(creative.externalAdId)) continue;
      const partitioned = partitionPaidCreativeMediaUrls(
        creative.creativeMediaUrls,
      );
      const imageUrls = uniqueHttpUrls(
        creative.imageUrls ?? partitioned.imageUrls,
      );
      const videoUrls = uniqueHttpUrls(
        creative.videoUrls ?? partitioned.videoUrls,
      );
      const itemMediaType = resolveItemMediaType(
        creative,
        imageUrls,
        videoUrls,
      );
      if (
        !matchesMediaTypeFilter(mediaType, itemMediaType, imageUrls, videoUrls)
      ) {
        continue;
      }
      seen.add(creative.externalAdId);
      results.push({ creative, imageUrls, itemMediaType, videoUrls });
      if (results.length >= limit) break;
    }

    return results;
  }

  private toDiscoveryRecord(params: {
    brandId?: string;
    creative: NormalizedPaidCreativeRecord;
    imageUrls: string[];
    keyword: string;
    observedAt: Date;
    organizationId: string;
    platform: PaidCreativePlatform;
    snapshotId: string;
    videoUrls: string[];
  }): Record<string, unknown> {
    const {
      brandId,
      creative,
      imageUrls,
      keyword,
      observedAt,
      organizationId,
      platform,
      snapshotId,
      videoUrls,
    } = params;
    const provider = resolvePaidCreativeProvider(platform);
    const parsedDate = creative.date ? new Date(creative.date) : undefined;
    const date =
      parsedDate && !Number.isNaN(parsedDate.getTime())
        ? parsedDate
        : undefined;
    const externalAccountId =
      creative.externalAccountId ||
      creative.advertiserHandle ||
      savedHostname(creative.landingPageUrl) ||
      '';
    const archiveUrl =
      creative.archiveUrl ??
      buildDiscoveryArchiveUrl(
        platform,
        externalAccountId,
        creative.externalAdId ?? '',
      );

    return {
      adFormat: creative.adFormat,
      adPlatform: resolvePaidCreativeAdPlatform(provider),
      advertiserHandle: creative.advertiserHandle,
      advertiserName: creative.advertiserName,
      archiveUrl,
      bodyText: creative.bodyText,
      brandId: brandId ?? undefined,
      campaignStatus: creative.campaignStatus,
      clicks: creative.clicks,
      conversions: creative.conversions,
      cpa: creative.cpa,
      cpc: creative.cpc,
      cpm: creative.cpm,
      creativeContent: creative.creativeContent,
      creativeMediaUrls: uniqueHttpUrls([
        ...(creative.creativeMediaUrls ?? []),
        ...videoUrls,
        ...imageUrls,
      ]),
      creativeType: creative.creativeType,
      ctaText: creative.ctaText,
      ctr: creative.ctr,
      currency: creative.currency,
      dataConfidence: creative.dataConfidence,
      date,
      discoveryQuery: keyword,
      estimatedReach: creative.estimatedReach,
      externalAccountId,
      externalAdId: creative.externalAdId,
      fundingEntity: creative.fundingEntity,
      granularity: creative.granularity,
      headlineText: creative.headlineText,
      imageUrls,
      impressions: creative.impressions,
      isHalted: creative.isHalted,
      landingPageUrl: creative.landingPageUrl,
      organizationId,
      performanceScore: creative.performanceScore,
      presentationEndDate: creative.presentationEndDate,
      presentationStartDate: creative.presentationStartDate,
      reachEstimateMax: creative.reachEstimateMax,
      reachEstimateMin: creative.reachEstimateMin,
      researchFreshnessState: 'fresh',
      researchObservedAt: observedAt,
      researchSnapshotId: snapshotId,
      researchSnapshotKey: `discovery:${platform}`,
      researchSource: provider,
      scope: 'organization',
      sourceClassification: buildPaidCreativeReferenceClassification({
        adFormat: creative.adFormat,
        capturedAt: observedAt,
        creativeType: creative.creativeType,
        platform,
        provider,
        sourceAuthor:
          creative.advertiserHandle ?? creative.advertiserName ?? undefined,
        sourceTimestamp: creative.presentationStartDate ?? date,
        sourceTopic: creative.advertiserName ?? keyword,
      }),
      spend: creative.spend,
      targetingCountries: creative.targetingCountries,
      targetingCriteria: creative.targetingCriteria,
      usagePolicy: creative.usagePolicy,
      ...(typeof creative.versionCount === 'number'
        ? { versionCount: creative.versionCount }
        : {}),
      videoUrls,
    };
  }
}
