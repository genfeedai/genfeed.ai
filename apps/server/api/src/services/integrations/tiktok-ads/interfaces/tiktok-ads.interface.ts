export interface TikTokAdAccount {
  advertiserId: string;
  advertiserName: string;
  currency: string;
  timezone: string;
  status: string;
}

export interface TikTokOAuthToken {
  access_token?: string;
}

export interface TikTokAuthorizedAdvertisers {
  list?: { advertiser_id: string }[];
}

export interface TikTokCampaign {
  campaignId: string;
  campaignName: string;
  objective: string;
  status: string;
  budgetMode: string;
  /** In the account's currency, not in micros. */
  budget: number;
}

export interface TikTokAd {
  adId: string;
  adName: string;
  adGroupId: string;
  status: string;
  text?: string;
  callToAction?: string;
  landingPageUrl?: string;
  videoId?: string;
  thumbnailUrl?: string;
  imageUrl?: string;
}

export interface TikTokInsightsData {
  entityId: string;
  entityName: string;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cpc: number;
  cpm: number;
  conversions: number;
  costPerConversion: number;
  /** Empty when the report was not split by day. */
  statTimeDay: string;
}

export interface TikTokDateRange {
  startDate: string;
  endDate: string;
}

export interface TikTokReportingParams extends TikTokDateRange {
  pageSize?: number;
}

export type TikTokReportLevel = 'campaign' | 'adgroup' | 'ad';

export interface TikTokEntityReportParams extends TikTokReportingParams {
  level: TikTokReportLevel;
  filter?: { field: 'campaign_ids' | 'adgroup_ids' | 'ad_ids'; id: string };
}

export interface TikTokApiResponse<T> {
  code: number;
  message: string;
  data: T;
  request_id: string;
}

interface TikTokPageInfo {
  page: number;
  page_size: number;
  total_number: number;
  total_page: number;
}

interface TikTokCampaignListResponse {
  list: Array<{
    campaign_id: string;
    campaign_name: string;
    objective_type: string;
    operation_status: string;
    budget_mode: string;
    budget: number;
  }>;
  page_info: TikTokPageInfo;
}

interface TikTokAdGroupListResponse {
  list: Array<{
    adgroup_id: string;
    adgroup_name: string;
    campaign_id: string;
    operation_status: string;
    budget: number;
    budget_mode: string;
    optimization_goal: string;
    schedule_type: string;
    /** UTC, as `YYYY-MM-DD HH:MM:SS`. */
    schedule_start_time?: string;
    schedule_end_time?: string;
  }>;
  page_info: TikTokPageInfo;
}

interface TikTokAdListResponse {
  list: Array<{
    ad_id: string;
    ad_name: string;
    adgroup_id: string;
    operation_status: string;
    ad_text?: string;
    image_ids?: string[];
    video_id?: string;
    call_to_action?: string;
    landing_page_url?: string;
  }>;
  page_info: TikTokPageInfo;
}

export type TikTokCampaignRow = TikTokCampaignListResponse['list'][number];
export type TikTokAdGroupRow = TikTokAdGroupListResponse['list'][number];
export type TikTokAdRow = TikTokAdListResponse['list'][number];

/** Any TikTok list. An empty one can come back as null. */
export interface TikTokListResponse<T> {
  list: T[] | null;
  page_info?: TikTokPageInfo;
}

export interface TikTokAdvertiserRow {
  advertiser_id: string;
  name: string;
  currency: string;
  timezone: string;
  status: string;
}

export interface TikTokMediaRow {
  image_id?: string;
  image_url?: string;
  video_id?: string;
  video_cover_url?: string;
}

export interface TikTokReportRow {
  dimensions: {
    stat_time_day?: string;
    advertiser_id?: string;
    campaign_id?: string;
    adgroup_id?: string;
    ad_id?: string;
  };
  metrics: {
    campaign_name?: string;
    adgroup_name?: string;
    ad_name?: string;
    spend: string;
    impressions: string;
    clicks: string;
    ctr: string;
    cpc: string;
    cpm: string;
    conversion: string;
    cost_per_conversion: string;
  };
}

export interface TikTokCreateCampaignParams {
  campaignName: string;
  objectiveType: string;
  budgetMode: string;
  budget?: number;
}

export interface TikTokUpdateCampaignParams {
  campaignName?: string;
  budget?: number;
}

export interface TikTokCreateAdGroupParams {
  campaignId: string;
  adgroupName: string;
  budget: number;
  budgetMode: string;
  optimizationGoal: string;
  billingEvent: string;
  /** UTC, as `YYYY-MM-DD HH:MM:SS`. */
  scheduleStartTime: string;
  /** UTC, as `YYYY-MM-DD HH:MM:SS`. */
  scheduleEndTime?: string;
  /** TikTok's own ad group fields, such as `location_ids`. */
  targeting?: Record<string, unknown>;
}

export interface TikTokCreateAdParams {
  adgroupId: string;
  adName: string;
  adText?: string;
  imageIds?: string[];
  videoId?: string;
  callToAction?: string;
  landingPageUrl: string;
}

export interface TikTokImageUploadResponse {
  imageId: string;
  imageUrl: string;
}

export interface TikTokVideoUploadResponse {
  videoId: string;
}
