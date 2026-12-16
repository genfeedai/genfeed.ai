export interface LinkedInAdsOAuthTokens {
  accessToken: string;
  expiresIn: number;
  /** Raw `scope` field, absent when LinkedIn did not name the grants. */
  scope?: unknown;
}

export interface LinkedInAdsAccount {
  id: string;
  name: string;
  currency: string;
  status: string;
}

export interface LinkedInAdsCampaignGroup {
  id: string;
  name: string;
  status: string;
  objective?: string;
  /** Whole currency units, not micros. */
  dailyBudget?: number;
  totalBudget?: number;
  startDate?: string;
  endDate?: string;
}

export interface LinkedInAdsCampaign extends LinkedInAdsCampaignGroup {
  campaignGroupId: string;
  optimizationTarget?: string;
  targeting?: Record<string, unknown>;
}

export interface LinkedInAdsCreative {
  id: string;
  campaignId: string;
  name?: string;
  status: string;
  preview?: LinkedInAdsCreativePreview;
}

export interface LinkedInAdsCreativePreview {
  body?: string;
  headline?: string;
  imageUrl?: string;
  landingPage?: string;
}

export type LinkedInAdsReportPivot = 'CAMPAIGN_GROUP' | 'CAMPAIGN' | 'CREATIVE';

export interface LinkedInAdsReportQuery {
  accountId: string;
  pivot: LinkedInAdsReportPivot;
  /** Inclusive UTC days, YYYY-MM-DD. */
  startDate: string;
  endDate: string;
  campaignGroupId?: string;
  campaignId?: string;
  creativeId?: string;
}

export interface LinkedInAdsReportRow {
  entityId: string;
  clicks: number;
  conversions?: number;
  conversionValue?: number;
  impressions: number;
  spend: number;
}

export interface LinkedInAdsAccountElement {
  id: number;
  name?: string;
  currency?: string;
  status?: string;
}

interface LinkedInAdsMoney {
  amount?: string;
  currencyCode?: string;
}

interface LinkedInAdsRunSchedule {
  /** Epoch milliseconds. */
  start?: number;
  end?: number;
}

export interface LinkedInAdsCampaignGroupElement {
  id: number;
  name?: string;
  status?: string;
  objectiveType?: string;
  dailyBudget?: LinkedInAdsMoney;
  totalBudget?: LinkedInAdsMoney;
  runSchedule?: LinkedInAdsRunSchedule;
}

export interface LinkedInAdsCampaignElement
  extends LinkedInAdsCampaignGroupElement {
  campaignGroup?: string;
  optimizationTargetType?: string;
  targetingCriteria?: Record<string, unknown>;
}

export interface LinkedInAdsCreativeElement {
  id: string;
  campaign?: string;
  content?: LinkedInAdsCreativeContent;
  intendedStatus?: string;
  metadata?: LinkedInAdsCreativeMetadata;
  name?: string;
}

interface LinkedInAdsCreativeContent {
  textAd?: LinkedInAdsTextAd;
}

interface LinkedInAdsTextAd {
  description?: string;
  headline?: string;
  landingPage?: string;
}

/** Only on a single-creative read; fields a format lacks are left out. */
export interface LinkedInAdsCreativeMetadata {
  adFormat?: string;
  adHeadline?: string;
  adIntroductionText?: string;
  adLine?: string;
  assetURL?: string;
  landingPage?: string;
}

export interface LinkedInAdsAnalyticsElement {
  pivotValues?: string[];
  clicks?: number;
  /** LinkedIn sends money as a decimal string in the account's currency. */
  conversionValueInLocalCurrency?: string;
  costInLocalCurrency?: string;
  externalWebsiteConversions?: number;
  impressions?: number;
}

export interface LinkedInAdsListResponse<T> {
  elements?: T[];
  metadata?: LinkedInAdsPageMetadata;
}

interface LinkedInAdsPageMetadata {
  nextPageToken?: string;
}
