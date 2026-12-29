export type {
  GoogleAdsCampaignInput as GoogleAdsCampaign,
  GoogleAdsCampaignMetricsInput as GoogleAdsCampaignMetrics,
  GoogleAdsCustomerInput as GoogleAdsCustomer,
} from '@genfeedai/integrations/ads';

/**
 * An account the operator can connect: a client account that runs campaigns.
 * Manager accounts only group other accounts, so they are never selectable;
 * their clients are, carrying the manager's id as `managerId` because every
 * read of a manager-linked client sends it as the `login-customer-id` header.
 */
export interface GoogleAdsSelectableAccount {
  currencyCode?: string;
  id: string;
  managerId?: string;
  managerName?: string;
  name: string;
  timeZone?: string;
}

/** Counts and rates of one report row; `ctr` is clicks over impressions (0-1). */
export interface GoogleAdsMetrics {
  averageCpc: number;
  clicks: number;
  conversions: number;
  conversionsValue: number;
  costMicros: number;
  ctr: number;
  impressions: number;
}

/** `metrics` as Google returns it: whole numbers are strings. */
export interface GoogleAdsMetricsRow {
  averageCpc?: number;
  averageCpm?: number;
  clicks?: string;
  conversions?: number;
  conversionsValue?: number;
  costMicros?: string;
  ctr?: number;
  impressions?: string;
}

interface GoogleAdsCampaignFields {
  advertisingChannelType: string;
  endDateTime?: string;
  id: string;
  name: string;
  startDateTime?: string;
  status: string;
}

export interface GoogleAdsCampaignRow {
  campaign: GoogleAdsCampaignFields;
  campaignBudget?: { amountMicros?: string; totalAmountMicros?: string };
  customer?: { timeZone?: string };
}

export interface GoogleAdsTextAsset {
  text?: string;
}

/** A picture, video or button inside an ad, as the asset's resource name. */
interface GoogleAdsMediaAsset {
  asset?: string;
}

interface GoogleAdsSearchAd {
  descriptions?: GoogleAdsTextAsset[];
  headlines?: GoogleAdsTextAsset[];
}

interface GoogleAdsDisplayAd extends GoogleAdsSearchAd {
  callToActionText?: string;
  longHeadline?: GoogleAdsTextAsset;
  marketingImages?: GoogleAdsMediaAsset[];
}

interface GoogleAdsMultiAssetAd extends GoogleAdsSearchAd {
  callToActionText?: string;
  marketingImages?: GoogleAdsMediaAsset[];
  squareMarketingImages?: GoogleAdsMediaAsset[];
}

interface GoogleAdsResponsiveVideoAd extends GoogleAdsSearchAd {
  /** Holds one text: Google supports a single button. */
  callToActions?: GoogleAdsTextAsset[];
  longHeadlines?: GoogleAdsTextAsset[];
  videos?: GoogleAdsMediaAsset[];
}

/** Unlike the other video ads, its buttons are assets of their own. */
interface GoogleAdsDemandGenVideoAd extends GoogleAdsSearchAd {
  callToActions?: GoogleAdsMediaAsset[];
  longHeadlines?: GoogleAdsTextAsset[];
  videos?: GoogleAdsMediaAsset[];
}

interface GoogleAdsVideoButton {
  actionButtonLabel?: string;
}

interface GoogleAdsVideoAd {
  bumper?: GoogleAdsVideoButton;
  inStream?: GoogleAdsVideoButton;
  nonSkippable?: GoogleAdsVideoButton;
  video?: GoogleAdsMediaAsset;
}

interface GoogleAdsAdFields {
  demandGenMultiAssetAd?: GoogleAdsMultiAssetAd;
  demandGenVideoResponsiveAd?: GoogleAdsDemandGenVideoAd;
  finalUrls?: string[];
  id: string;
  imageAd?: { imageUrl?: string };
  name: string;
  responsiveDisplayAd?: GoogleAdsDisplayAd;
  responsiveSearchAd?: GoogleAdsSearchAd;
  videoAd?: GoogleAdsVideoAd;
  videoResponsiveAd?: GoogleAdsResponsiveVideoAd;
}

export interface GoogleAdsAdRow {
  adGroup: { id: string };
  adGroupAd: { ad: GoogleAdsAdFields; status: string };
  campaign?: { advertisingChannelType?: string };
}

interface GoogleAdsAssetFields {
  callToActionAsset?: { callToAction?: string };
  imageAsset?: { fullSize?: { url?: string } };
  resourceName?: string;
  youtubeVideoAsset?: { youtubeVideoId?: string };
}

export interface GoogleAdsAssetRow {
  asset: GoogleAdsAssetFields;
}

export interface GoogleAdsAdGroupInsights extends GoogleAdsMetrics {
  adGroupId: string;
  adGroupName: string;
  campaignName: string;
}

export interface GoogleAdsAdInsights extends GoogleAdsMetrics {
  adId: string;
  adName: string;
  adGroupName: string;
  campaignName: string;
}

export interface GoogleAdsDailyMetrics extends GoogleAdsMetrics {
  date: string;
}

export interface GoogleAdsEntityMetrics extends GoogleAdsMetrics {
  id: string;
}

export interface GoogleAdsEntityMetricsParams {
  dateRange?: GoogleAdsMetricsParams['dateRange'];
  level: 'campaign' | 'adset' | 'ad';
  /** The campaign of the ad groups, or the ad group of the ads. Absent: the account. */
  parentId?: string;
}

/** One report row; only the resource the report is about is present. */
export interface GoogleAdsEntityMetricsRow {
  adGroup?: { id: string };
  adGroupAd?: { ad: { id: string } };
  campaign?: { id: string };
  metrics: GoogleAdsMetricsRow;
}

export interface GoogleAdsAdGroup {
  id: string;
  name: string;
  campaignId: string;
  status: string;
  cpcBidMicros?: string;
}

export interface GoogleAdsAd {
  id: string;
  adGroupId: string;
  name: string;
  status: string;
  advertisingChannelType?: string;
  finalUrls?: string[];
  headlines?: string[];
  descriptions?: string[];
  callToAction?: string;
  imageUrl?: string;
  youtubeVideoId?: string;
}

export interface GoogleAdsListCampaignsParams {
  /** Removed campaigns are left out unless asked for; they still hold spend. */
  isRemovedIncluded?: boolean;
  limit?: number;
  status?: string;
}

export interface GoogleAdsUpdateCampaignInput {
  name?: string;
  status?: string;
  dailyBudget?: number;
  lifetimeBudget?: number;
}

interface GoogleAdsBudgetFields {
  period?: string;
  /** How many campaigns spend from this budget. */
  referenceCount?: string;
  resourceName: string;
}

export interface GoogleAdsBudgetRow {
  campaignBudget?: GoogleAdsBudgetFields;
}

interface GoogleAdsBudgetAmount {
  amountMicros?: number;
  resourceName: string;
  totalAmountMicros?: number;
}

export interface GoogleAdsBudgetUpdate {
  update: GoogleAdsBudgetAmount;
  updateMask: string;
}

export interface GoogleAdsCreateAdGroupInput {
  campaignId: string;
  name: string;
  cpcBidMicros?: number;
}

export interface GoogleAdsCreateResponsiveSearchAdInput {
  adGroupId: string;
  name: string;
  finalUrl: string;
  headlines: string[];
  descriptions: string[];
}

export interface GoogleAdsKeywordPerformance {
  keywordText: string;
  matchType: string;
  impressions: number;
  clicks: number;
  costMicros: number;
  conversions: number;
  ctr: number;
  averageCpc: number;
  qualityScore?: number;
}

export interface GoogleAdsSearchTerm {
  searchTerm: string;
  keywordText: string;
  impressions: number;
  clicks: number;
  costMicros: number;
  conversions: number;
  ctr: number;
}

export interface GoogleAdsMetricsParams {
  dateRange?: {
    startDate: string;
    endDate: string;
  };
  segmentByDate?: boolean;
  limit?: number;
}

export interface GoogleAdsOAuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  tokenType: string;
}
