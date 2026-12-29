export type {
  MetaAdAccountInput as MetaAdAccount,
  MetaCampaignInput as MetaCampaign,
} from '@genfeedai/integrations/ads';

export interface MetaInsightsData {
  actions?: Array<{ action_type?: string; value?: string }>;
  actionValues?: Array<{ action_type?: string; value?: string }>;
  clicks: number;
  conversions?: number;
  costPerResult: number;
  cpc: number;
  cpm: number;
  ctr: number;
  dateStart: string;
  dateStop: string;
  frequency: number;
  impressions: number;
  reach?: number;
  spend: number;
}

export interface MetaInsightsParams {
  datePreset?:
    | 'today'
    | 'yesterday'
    | 'last_7d'
    | 'last_14d'
    | 'last_30d'
    | 'last_90d';
  timeRange?: { since: string; until: string };
  level?: 'campaign' | 'adset' | 'ad';
  fields?: string[];
}

export interface MetaAdCreative {
  id: string;
  name?: string;
  title?: string;
  body?: string;
  callToActionType?: string;
  imageUrl?: string;
  videoId?: string;
  linkUrl?: string;
  thumbnailUrl?: string;
}

export interface MetaCampaignComparison {
  campaigns: Array<{
    id: string;
    name: string;
    insights: MetaInsightsData;
  }>;
}

export interface MetaTopPerformer {
  id: string;
  name: string;
  metric: string;
  value: number;
  insights: MetaInsightsData;
}

export interface CreateCampaignParams {
  name: string;
  objective: string;
  specialAdCategories?: string[];
  /** ISO country codes Meta needs beside a declared category. */
  specialAdCategoryCountries?: string[];
  dailyBudget?: number;
  lifetimeBudget?: number;
  status?: string;
}

export interface UpdateCampaignParams {
  name?: string;
  status?: string;
  dailyBudget?: number;
  lifetimeBudget?: number;
}

export interface MetaAdSetTargeting {
  geoLocations?: {
    countries?: string[];
    regions?: Array<{ key: string }>;
    cities?: Array<{ key: string; radius?: number; distanceUnit?: string }>;
  };
  ageMin?: number;
  ageMax?: number;
  genders?: number[];
  interests?: Array<{ id: string; name: string }>;
  customAudiences?: Array<{ id: string }>;
}

export interface CreateAdSetParams {
  name: string;
  campaignId: string;
  targeting: MetaAdSetTargeting;
  dailyBudget?: number;
  lifetimeBudget?: number;
  billingEvent: string;
  optimizationGoal: string;
  /** The pixel event to optimize for. */
  promotedObject?: { pixelId: string; customEventType: 'PURCHASE' };
  startTime?: string;
  endTime?: string;
}

export interface UpdateAdSetParams {
  name?: string;
  targeting?: MetaAdSetTargeting;
  dailyBudget?: number;
  status?: string;
}

export interface CreateAdCreativeInput {
  title?: string;
  body?: string;
  imageHash?: string;
  videoId?: string;
  linkUrl: string;
  pageId?: string;
  callToAction?: string;
  thumbnailUrl?: string;
}

interface MetaNamedAdObject {
  id: string;
  name: string;
  status: string;
  campaignId?: string;
  adSetId?: string;
}

export interface MetaAdSet extends MetaNamedAdObject {
  dailyBudget?: number;
  lifetimeBudget?: number;
  startTime?: string;
  endTime?: string;
  optimizationGoal?: string;
  /** Meta's own targeting spec, unchanged so no restriction is hidden. */
  targeting?: Record<string, unknown>;
}

export interface MetaAd extends MetaNamedAdObject {
  creative?: MetaAdCreative;
}

export interface MetaGraphAdSet {
  id: string;
  name: string;
  status: string;
  campaign_id?: string;
  daily_budget?: string;
  lifetime_budget?: string;
  start_time?: string;
  end_time?: string;
  optimization_goal?: string;
  targeting?: Record<string, unknown>;
}

interface MetaGraphCallToAction {
  type?: string;
  value?: { link?: string };
}

interface MetaGraphLinkData {
  call_to_action?: MetaGraphCallToAction;
  link?: string;
  message?: string;
  name?: string;
  picture?: string;
}

/** Meta keeps ad text in one of three places, depending on how it was made. */
export interface MetaGraphAdCreative {
  id: string;
  name?: string;
  title?: string;
  body?: string;
  call_to_action_type?: string;
  image_url?: string;
  video_id?: string;
  link_url?: string;
  thumbnail_url?: string;
  object_story_spec?: {
    link_data?: MetaGraphLinkData;
    template_data?: MetaGraphLinkData;
    video_data?: {
      call_to_action?: MetaGraphCallToAction;
      image_url?: string;
      message?: string;
      title?: string;
      video_id?: string;
    };
  };
  asset_feed_spec?: {
    bodies?: Array<{ text?: string }>;
    call_to_action_types?: string[];
    images?: Array<{ url?: string }>;
    link_urls?: Array<{ website_url?: string }>;
    titles?: Array<{ text?: string }>;
    videos?: Array<{ thumbnail_url?: string; video_id?: string }>;
  };
}

export interface MetaAdVideo {
  id: string;
  title: string;
}

export interface CreateAdParams {
  name: string;
  adSetId: string;
  creative: CreateAdCreativeInput;
}

export interface MetaImageUploadResponse {
  hash: string;
  url: string;
}

export interface MetaVideoUploadResponse {
  videoId: string;
}

export interface MetaGraphAd {
  account_id?: string;
  adset_id?: string;
  creative?: MetaGraphAdCreative;
  id: string;
  name: string;
  status: string;
}
