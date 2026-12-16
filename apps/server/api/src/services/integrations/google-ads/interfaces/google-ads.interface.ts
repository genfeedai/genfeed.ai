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

export interface GoogleAdsCampaignRow {
  campaign: {
    advertisingChannelType: string;
    endDateTime?: string;
    id: string;
    name: string;
    startDateTime?: string;
    status: string;
  };
  campaignBudget?: { amountMicros?: string; totalAmountMicros?: string };
  customer?: { timeZone?: string };
}

export interface GoogleAdsTextAsset {
  text?: string;
}

/** A picture or video inside an ad, as the asset's resource name. */
export interface GoogleAdsMediaAsset {
  asset?: string;
}

export interface GoogleAdsAdRow {
  adGroup: { id: string };
  adGroupAd: {
    ad: {
      demandGenMultiAssetAd?: {
        callToActionText?: string;
        descriptions?: GoogleAdsTextAsset[];
        headlines?: GoogleAdsTextAsset[];
        marketingImages?: GoogleAdsMediaAsset[];
        squareMarketingImages?: GoogleAdsMediaAsset[];
      };
      demandGenVideoResponsiveAd?: {
        descriptions?: GoogleAdsTextAsset[];
        headlines?: GoogleAdsTextAsset[];
        longHeadlines?: GoogleAdsTextAsset[];
        videos?: GoogleAdsMediaAsset[];
      };
      finalUrls?: string[];
      id: string;
      imageAd?: { imageUrl?: string };
      name: string;
      responsiveDisplayAd?: {
        callToActionText?: string;
        descriptions?: GoogleAdsTextAsset[];
        headlines?: GoogleAdsTextAsset[];
        longHeadline?: GoogleAdsTextAsset;
        marketingImages?: GoogleAdsMediaAsset[];
      };
      responsiveSearchAd?: {
        descriptions?: GoogleAdsTextAsset[];
        headlines?: GoogleAdsTextAsset[];
      };
      videoAd?: { video?: GoogleAdsMediaAsset };
      videoResponsiveAd?: {
        descriptions?: GoogleAdsTextAsset[];
        headlines?: GoogleAdsTextAsset[];
        longHeadlines?: GoogleAdsTextAsset[];
        videos?: GoogleAdsMediaAsset[];
      };
    };
    status: string;
  };
  campaign?: { advertisingChannelType?: string };
}

export interface GoogleAdsAssetRow {
  asset: {
    imageAsset?: { fullSize?: { url?: string } };
    resourceName?: string;
    youtubeVideoAsset?: { youtubeVideoId?: string };
  };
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

export interface GoogleAdsUpdateCampaignInput {
  name?: string;
  status?: string;
  dailyBudget?: number;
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
