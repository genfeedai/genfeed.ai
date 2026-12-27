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

/** New entities carry no status: the service only ever creates drafts. */
export interface LinkedInAdsCampaignGroupDraft {
  name: string;
  objective: string;
  /** Epoch milliseconds. */
  startAt: number;
}

/** A budget in whole currency units. LinkedIn takes one type per entity. */
export interface LinkedInAdsBudget {
  amount: number;
  currency: string;
  type: 'dailyBudget' | 'totalBudget';
}

export interface LinkedInAdsLocale {
  country: string;
  language: string;
}

export interface LinkedInAdsCampaignDraft {
  budget: LinkedInAdsBudget;
  campaignGroupId: string;
  /** Epoch milliseconds. */
  endAt?: number;
  locale: LinkedInAdsLocale;
  name: string;
  objective: string;
  startAt: number;
  targeting: Record<string, unknown>;
}

export interface LinkedInAdsTextAdDraft {
  campaignId: string;
  description: string;
  headline: string;
  landingPage: string;
  name: string;
}

export interface LinkedInAdsCampaignGroupChanges {
  budget?: LinkedInAdsBudget;
  name?: string;
  /** The only status an edit can write. */
  status?: 'PAUSED';
}

type LinkedInAdsReportPivot =
  | 'ACCOUNT'
  | 'CAMPAIGN_GROUP'
  | 'CAMPAIGN'
  | 'CREATIVE';

export interface LinkedInAdsReportQuery {
  accountId: string;
  pivot: LinkedInAdsReportPivot;
  /** Inclusive UTC days, YYYY-MM-DD. */
  startDate: string;
  endDate: string;
  campaignGroupId?: string;
  campaignId?: string;
  creativeId?: string;
  /** One row per day and entity instead of one per entity. */
  isDaily?: boolean;
}

export interface LinkedInAdsReportRow {
  /** The day of the row, YYYY-MM-DD. Only in a daily report. */
  date?: string;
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

/** `amount` is a decimal string in whole currency units. */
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
interface LinkedInAdsCreativeMetadata {
  adFormat?: string;
  adHeadline?: string;
  adIntroductionText?: string;
  adLine?: string;
  assetURL?: string;
  landingPage?: string;
}

export interface LinkedInAdsAnalyticsElement {
  dateRange?: { start?: { day: number; month: number; year: number } };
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
