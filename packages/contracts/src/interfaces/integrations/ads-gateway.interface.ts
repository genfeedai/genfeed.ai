/** Paid ads product channels (Discovery Ads, gateway, remix). Not CredentialPlatform. */
export enum AdsPlatform {
  META = 'meta',
  GOOGLE = 'google',
  TIKTOK = 'tiktok',
  X = 'x',
  LINKEDIN = 'linkedin',
}

export const adsPlatformValues = [
  AdsPlatform.META,
  AdsPlatform.GOOGLE,
  AdsPlatform.TIKTOK,
  AdsPlatform.X,
  AdsPlatform.LINKEDIN,
] as const;

const ADS_PLATFORM_SET = new Set<string>(adsPlatformValues);

export function isAdsPlatform(value: string): value is AdsPlatform {
  return ADS_PLATFORM_SET.has(value);
}

export interface UnifiedAdAccount {
  id: string;
  name: string;
  platform: AdsPlatform;
  currency: string;
  timezone: string;
  status: string;
  /** Google Ads: manager account id required as `login-customer-id` for this client account. */
  loginCustomerId?: string;
}

export interface UnifiedCampaign {
  id: string;
  name: string;
  platform: AdsPlatform;
  objective: string;
  status: string;
  dailyBudget?: number;
  lifetimeBudget?: number;
  startDate?: string;
  endDate?: string;
}

export interface UnifiedAdSet {
  id: string;
  name: string;
  platform: AdsPlatform;
  campaignId: string;
  status: string;
  dailyBudget?: number;
  lifetimeBudget?: number;
  /** Highest price for one click, in account currency. A bid, not a budget. */
  maxCpcBid?: number;
  startDate?: string;
  endDate?: string;
  targeting?: Record<string, unknown>;
  optimizationGoal?: string;
}

export interface UnifiedAd {
  id: string;
  name: string;
  platform: AdsPlatform;
  adSetId: string;
  status: string;
  creative?: {
    title?: string;
    body?: string;
    imageUrl?: string;
    thumbnailUrl?: string;
    videoId?: string;
    linkUrl?: string;
    callToAction?: string;
  };
}

export interface UnifiedEntityResults {
  entityId: string;
  insights: UnifiedInsights;
}

export interface AdsEntityResultsParams extends AdsInsightsParams {
  level: 'campaign' | 'adset' | 'ad';
  /** Ads without a parent are every ad of the account that delivered. */
  parentId?: string;
}

export interface UnifiedInsights {
  platform: AdsPlatform;
  spend: number;
  impressions: number;
  /**
   * People who saw it, as Meta counts them. The same person can be in several
   * rows, so never add this up. Absent when the platform sent none.
   */
  reach?: number;
  clicks: number;
  ctr: number;
  cpc: number;
  cpm: number;
  conversions?: number;
  revenue?: number;
  roas?: number;
  cpa?: number;
  dateStart: string;
  dateStop: string;
}

export interface CreateCampaignInput {
  name: string;
  objective: string;
  dailyBudget?: number;
  lifetimeBudget?: number;
  status?: string;
  specialAdCategories?: string[];
}

/** A resolved update was saved. A null record means the refresh failed.
 * Use a read to get current values. Never repeat the write for this reason. */
export interface AdsUpdateResult<TEntity, TChanges> {
  id: string;
  applied: TChanges;
  record: TEntity | null;
}

/** The values the editor showed for the fields it changes. Null: none was set. */
export interface AdsReviewedValues {
  name?: string;
  dailyBudget?: number | null;
  lifetimeBudget?: number | null;
  endTime?: string | null;
}

export interface UpdateAdInput {
  name?: string;
  status?: string;
  /** With it, a field that changed since the review is a conflict, not a write. */
  expected?: AdsReviewedValues;
}

export interface UpdateAdSetInput extends UpdateCampaignInput {
  endTime?: string;
}

export interface UpdateCampaignInput extends UpdateAdInput {
  dailyBudget?: number;
  lifetimeBudget?: number;
}

export interface CreateAdSetInput {
  name: string;
  campaignId: string;
  targeting: Record<string, unknown>;
  dailyBudget?: number;
  lifetimeBudget?: number;
  /** Highest price for one click, in account currency. A bid, not a budget. */
  maxCpcBid?: number;
  billingEvent?: string;
  optimizationGoal?: string;
  startTime?: string;
  endTime?: string;
}

export interface CreateAdInput {
  name: string;
  adSetId: string;
  creative: {
    title?: string;
    body?: string;
    imageHash?: string;
    videoId?: string;
    linkUrl: string;
    callToAction?: string;
  };
}

export interface AdsInsightsParams {
  datePreset?: string;
  timeRange?: { since: string; until: string };
}

export interface AdsAdapterContext {
  organizationId: string;
  brandId?: string;
  credentialId: string;
  accessToken: string;
  accessTokenSecret?: string;
  refreshToken?: string;
  adAccountId: string;
  loginCustomerId?: string;
  developerToken?: string;
}

export interface IAdsAdapter {
  platform: AdsPlatform;
  getAdAccounts(ctx: AdsAdapterContext): Promise<UnifiedAdAccount[]>;
  listCampaigns(ctx: AdsAdapterContext): Promise<UnifiedCampaign[]>;
  listEntityResults?(
    ctx: AdsAdapterContext,
    params: AdsEntityResultsParams,
  ): Promise<UnifiedEntityResults[]>;
  /**
   * Results of the whole ad account, one row per day. A day without delivery
   * is absent. A platform that can't report by day leaves this out.
   */
  listDailyResults?(
    ctx: AdsAdapterContext,
    params: AdsInsightsParams,
  ): Promise<UnifiedInsights[]>;
  getCampaignInsights(
    ctx: AdsAdapterContext,
    campaignId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights>;
  /**
   * Insights for one ad set (Meta), ad group (Google), or ad group (TikTok).
   * Every supported platform exposes this level natively — Meta via
   * `{adSetId}/insights`, Google via a GAQL `FROM ad_group` report, TikTok via
   * `report/integrated/get` at `AUCTION_ADGROUP` data level.
   */
  getAdSetInsights(
    ctx: AdsAdapterContext,
    adSetId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights>;
  /**
   * Insights for a single ad. Meta reports on `{adId}/insights`, Google on a
   * GAQL `FROM ad_group_ad` report, TikTok at `AUCTION_AD` data level.
   */
  getAdInsights(
    ctx: AdsAdapterContext,
    adId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights>;
  createCampaign(
    ctx: AdsAdapterContext,
    input: CreateCampaignInput,
  ): Promise<UnifiedCampaign>;
  updateCampaign(
    ctx: AdsAdapterContext,
    campaignId: string,
    input: UpdateCampaignInput,
  ): Promise<UnifiedCampaign | null>;
  updateAdSet?(
    ctx: AdsAdapterContext,
    adSetId: string,
    input: UpdateAdSetInput,
  ): Promise<UnifiedAdSet | null>;
  updateAd?(
    ctx: AdsAdapterContext,
    adId: string,
    input: UpdateAdInput,
  ): Promise<UnifiedAd | null>;
  listAdSets(
    ctx: AdsAdapterContext,
    campaignId: string,
  ): Promise<UnifiedAdSet[]>;
  createAdSet(
    ctx: AdsAdapterContext,
    input: CreateAdSetInput,
  ): Promise<UnifiedAdSet>;
  listAds(ctx: AdsAdapterContext, adSetId?: string): Promise<UnifiedAd[]>;
  /** Named ads with their creatives. An ad the platform no longer has is absent. */
  listAdsByIds(ctx: AdsAdapterContext, adIds: string[]): Promise<UnifiedAd[]>;
  createAd(ctx: AdsAdapterContext, input: CreateAdInput): Promise<UnifiedAd>;
  getTopPerformers(
    ctx: AdsAdapterContext,
    params?: { metric?: string; limit?: number; datePreset?: string },
  ): Promise<
    Array<{
      id: string;
      name: string;
      metric: string;
      /** Delivery status, when the platform sends it with the ranking. */
      status?: string;
      value: number;
      insights: UnifiedInsights;
    }>
  >;
}

export interface CrossPlatformComparison {
  platforms: Array<{
    platform: AdsPlatform;
    totalSpend: number;
    totalImpressions: number;
    totalClicks: number;
    avgCtr: number;
    avgCpc: number;
    avgCpm: number;
    totalConversions?: number;
    avgRoas?: number;
    campaignCount: number;
  }>;
  bestPerformer: {
    platform: AdsPlatform;
    metric: string;
    reason: string;
  };
}
