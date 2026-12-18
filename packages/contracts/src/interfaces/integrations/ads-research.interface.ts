import { AdsPlatform, adsPlatformValues } from './ads-gateway.interface';

export type AdsResearchSource = 'public' | 'my_accounts' | 'all';
/** Connected + public ads research platforms (Discovery → Ads Intelligence). */
export type AdsResearchPlatform = Exclude<AdsPlatform, AdsPlatform.LINKEDIN>;

/** LinkedIn is a gateway platform only: research has no LinkedIn source. */
export const adsResearchPlatformValues = adsPlatformValues.filter(
  (platform) => platform !== AdsPlatform.LINKEDIN,
);

export function isAdsResearchPlatform(
  value: string,
): value is AdsResearchPlatform {
  return adsResearchPlatformValues.some((platform) => platform === value);
}

export enum AdsChannel {
  ALL = 'all',
  SEARCH = 'search',
  DISPLAY = 'display',
  YOUTUBE = 'youtube',
}

export const adsChannelValues = [
  AdsChannel.ALL,
  AdsChannel.SEARCH,
  AdsChannel.DISPLAY,
  AdsChannel.YOUTUBE,
] as const;

const ADS_CHANNEL_SET = new Set<string>(adsChannelValues);

export function isAdsChannel(value: string): value is AdsChannel {
  return ADS_CHANNEL_SET.has(value);
}

export type AdsResearchMetric =
  | 'performanceScore'
  | 'ctr'
  | 'roas'
  | 'conversions'
  | 'spendEfficiency';
export type AdsResearchTimeframe =
  | 'last_7_days'
  | 'last_30_days'
  | 'last_90_days'
  | 'all_time';

export interface AdsResearchFilters {
  brandId?: string;
  brandName?: string;
  industry?: string;
  source?: AdsResearchSource;
  platform?: AdsResearchPlatform;
  channel?: AdsChannel;
  metric?: AdsResearchMetric;
  timeframe?: AdsResearchTimeframe;
  limit?: number;
  credentialId?: string;
  adAccountId?: string;
  loginCustomerId?: string;
}

export interface AdsResearchPatternSummary {
  id?: string;
  label: string;
  summary: string;
  score?: number;
  examples?: string[];
}

/**
 * How long a competitor kept a creative on air, derived from the run dates a
 * transparency archive publishes. It is absent — never zero — when the archive
 * disclosed no usable start date, so an unscored ad is never mistaken for a
 * short-lived one.
 */
export interface AdsResearchLongevity {
  daysLive: number;
  isStillRunning: boolean;
  score: number;
}

/** Minimum days running for a competitor ad to count as proven (#12361). */
export const PROVEN_AD_MIN_DAYS_RUNNING = 14;

/** Minimum creative versions reported by an archive for an ad to count as proven (#12361). */
export const PROVEN_AD_MIN_VERSIONS = 3;

/**
 * Whether a competitor ad meets the proven bar: ran at least
 * `PROVEN_AD_MIN_DAYS_RUNNING` days or has at least `PROVEN_AD_MIN_VERSIONS`
 * versions. An ad with neither a known run length nor a version count is never
 * considered proven.
 */
export function isProvenAd(
  ad: Pick<AdsResearchItem, 'longevity' | 'versionCount'>,
): boolean {
  const daysLive = ad.longevity?.daysLive;
  const hasProvenDuration =
    typeof daysLive === 'number' &&
    Number.isFinite(daysLive) &&
    daysLive >= PROVEN_AD_MIN_DAYS_RUNNING;
  const hasProvenVersions =
    typeof ad.versionCount === 'number' &&
    Number.isFinite(ad.versionCount) &&
    ad.versionCount >= PROVEN_AD_MIN_VERSIONS;

  return hasProvenDuration || hasProvenVersions;
}

export interface AdsResearchItem {
  id: string;
  sourceId: string;
  source: Exclude<AdsResearchSource, 'all'>;
  platform: AdsResearchPlatform;
  channel: AdsChannel;
  title: string;
  headline?: string;
  body?: string;
  cta?: string;
  previewUrl?: string;
  imageUrls?: string[];
  videoUrls?: string[];
  landingPageUrl?: string;
  accountName?: string;
  accountId?: string;
  campaignId?: string;
  campaignName?: string;
  campaignObjective?: string;
  status?: string;
  industry?: string;
  sourceLabel?: string;
  metricValue?: number;
  metricLabel?: string;
  longevity?: AdsResearchLongevity;
  /** ISO timestamp of the day the archive record was read. */
  observedAt?: string;
  /** Number of creative versions/variants reported by the archive, when disclosed. */
  versionCount?: number;
  explanation: string;
  credentialId?: string;
  adAccountId?: string;
  loginCustomerId?: string;
  metrics: {
    spend?: number;
    impressions?: number;
    clicks?: number;
    ctr?: number;
    cpc?: number;
    cpm?: number;
    conversions?: number;
    conversionRate?: number;
    revenue?: number;
    roas?: number;
    performanceScore?: number;
  };
  patternSummary?: AdsResearchPatternSummary[];
  usagePolicy?: 'remix_allowed' | 'disclosure_only';
  firstSeenAt?: string;
  lastSeenAt?: string;
  savedAdId?: string;
  savedAt?: string;
  savedNote?: string;
  isSavedSnapshot?: boolean;
}

export interface AdsResearchDetail extends AdsResearchItem {
  creative: {
    headline?: string;
    body?: string;
    cta?: string;
    imageUrls?: string[];
    videoUrls?: string[];
    landingPageUrl?: string;
  };
}

/**
 * A public ad's media copied into the brand's Library, ready to reverse into a
 * storyboard. `provenance` is the label each asset keeps, so a plan built from
 * them says where its structure came from.
 */
export interface AdsResearchImportResult {
  adId: string;
  ingredientIds: string[];
  provenance: string;
}

export interface AdsResearchResponse {
  filters: AdsResearchFilters;
  publicAds: AdsResearchItem[];
  connectedAds: AdsResearchItem[];
  summary: {
    publicCount: number;
    connectedCount: number;
    reviewPolicy: string;
    selectedPlatform: AdsResearchPlatform | 'all';
    selectedSource: AdsResearchSource;
  };
}

export interface AdPack {
  headlines: string[];
  primaryText: string;
  cta: string;
  assetCreativeBrief: string;
  targetingNotes: string;
  /** Set when the pack used Genfeed's default style, not the brand's own rules. */
  notice?: string;
  campaignRecipe: {
    objective: string;
    platform: AdsResearchPlatform;
    channel: AdsChannel;
    budgetStrategy: string;
    placements: string[];
    reviewStatus: 'review_required';
  };
}

export interface CampaignLaunchPrep {
  reviewRequired: true;
  status: 'review_required';
  publishMode: 'paused';
  platform: AdsResearchPlatform;
  channel: AdsChannel;
  credentialId?: string;
  adAccountId?: string;
  loginCustomerId?: string;
  workflowId?: string;
  workflowName?: string;
  adPack: AdPack;
  campaign: {
    name: string;
    objective: string;
    status: 'PAUSED' | 'DRAFT';
    dailyBudget?: number;
  };
  adSet: {
    name: string;
    optimizationGoal: string;
    targeting: Record<string, unknown>;
  };
  ad: {
    name: string;
    headline?: string;
    body?: string;
    linkUrl?: string;
    callToAction?: string;
  };
  notes: string[];
}

export interface AdsResearchWorkflowResult {
  reviewRequired: true;
  workflowId: string;
  workflowName: string;
  workflowDescription?: string;
  adPack: AdPack;
}

/**
 * Platforms the competitor watchlist can poll. `youtube` is listed separately
 * from `google` because operators think in terms of YouTube ads, even though
 * both resolve to the Google Ads Transparency Center — YouTube has no archive
 * of its own.
 */
export type AdWatchlistPlatform = AdsResearchPlatform | 'youtube';

/**
 * Freshness of the last archive poll for a watched competitor. `empty` means the
 * archive answered with no live creative; `unavailable` means we could not look
 * at all. They are never collapsed — an operator has to be able to tell "this
 * advertiser stopped running ads" from "our provider is down".
 */
export type AdWatchedAdvertiserFreshnessState =
  | 'empty'
  | 'fresh'
  | 'stale'
  | 'unavailable';

/** Outcome of the last archive poll (`ad_watched_advertisers.lastIngestionStatus`). */
export type AdWatchedAdvertiserIngestionStatus =
  | 'success'
  | 'error'
  | 'unavailable';

/**
 * A competitor whose public ad-archive creative we poll on the organization's
 * behalf. The `last*` fields are ingestion bookkeeping, surfaced so a silent
 * provider failure is visible on the same screen as the creative it starved.
 */
export interface AdWatchedAdvertiser {
  id: string;
  advertiserHandle: string;
  advertiserName?: string;
  brandId?: string;
  externalAdvertiserId?: string;
  freshnessState: AdWatchedAdvertiserFreshnessState;
  lastAttemptedAt?: string;
  lastIngestionErrorCode?: string;
  lastIngestionStatus?: AdWatchedAdvertiserIngestionStatus;
  lastSnapshotRecordCount?: number;
  lastSuccessfulAt?: string;
  platform: AdWatchlistPlatform;
}

/** Outcome of polling one watched advertiser on demand. */
export interface AdWatchedAdvertiserPollResult {
  advertiserId: string;
  errorCode?: string;
  /** ISO time the next scan opens, set with `research_scan_limit_reached`. */
  nextScanAt?: string;
  recordCount: number;
  status: 'error' | 'success' | 'unavailable';
}

export interface CreateAdWatchedAdvertiserInput {
  externalAdvertiserId?: string;
  advertiserHandle: string;
  advertiserName?: string;
  brandId?: string;
  platform: AdWatchlistPlatform;
}

/**
 * Whether a competitor archive can be polled right now, and if not, the stable
 * machine codes saying why. Surfaced verbatim so an empty result is never
 * mistaken for "this competitor stopped advertising".
 */
export interface AdWatchlistPlatformReadiness {
  available: boolean;
  blockers: string[];
  documentationUrl: string;
  platform: AdWatchlistPlatform;
  provider: string;
  status: 'available' | 'unavailable';
}
