import type {
  TikTokAd,
  TikTokAdAccount,
  TikTokAdGroupRow,
  TikTokAdRow,
  TikTokAdvertiserRow,
  TikTokApiResponse,
  TikTokCampaign,
  TikTokCampaignRow,
  TikTokCreateAdGroupParams,
  TikTokCreateAdParams,
  TikTokCreateCampaignParams,
  TikTokDateRange,
  TikTokEntityReportParams,
  TikTokImageUploadResponse,
  TikTokInsightsData,
  TikTokListResponse,
  TikTokMediaRow,
  TikTokReportingParams,
  TikTokReportLevel,
  TikTokReportRow,
  TikTokUpdateCampaignParams,
  TikTokVideoUploadResponse,
} from '@api/services/integrations/tiktok-ads/interfaces/tiktok-ads.interface';
import {
  isTikTokAdsAuthorizationError,
  toTikTokAdsApiError,
} from '@api/services/integrations/tiktok-ads/utils/tiktok-ads-authorization.error';
import { splitDateRange } from '@api/services/integrations/tiktok-ads/utils/tiktok-ads-date-range.util';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

/** TikTok starts a new item running unless this is sent. */
const PAUSED_STATUS = 'DISABLE';
const RATE_LIMIT_DELAY_MS = 2000;
const PAGE_SIZE = 1000;
const ACCOUNT_ADS_PAGE_SIZE = 100;
const ADVERTISER_INFO_BATCH_SIZE = 100;
const PREVIEW_BATCH_SIZE = { image: 100, video: 60 } as const;
const DAILY_REPORT_MAX_DAYS = 30;
const TOTAL_REPORT_MAX_DAYS = 365;
const REPORT_METRICS = [
  'spend',
  'impressions',
  'clicks',
  'ctr',
  'cpc',
  'cpm',
  'conversion',
  'cost_per_conversion',
];
const REPORT_DATA_LEVELS = {
  ad: 'AUCTION_AD',
  adgroup: 'AUCTION_ADGROUP',
  advertiser: 'AUCTION_ADVERTISER',
  campaign: 'AUCTION_CAMPAIGN',
} as const;

@Traced()
@Injectable()
export class TikTokAdsService {
  private readonly BASE_URL = 'https://business-api.tiktok.com/open_api/v1.3';
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly logger: LoggerService,
  ) {}

  async getAdAccounts(
    accessToken: string,
    advertiserIds: string[],
  ): Promise<TikTokAdAccount[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const accounts = await this.getByIds<TikTokAdvertiserRow>(
        accessToken,
        'advertiser/info',
        'advertiser_ids',
        advertiserIds,
        ADVERTISER_INFO_BATCH_SIZE,
      );

      return accounts.map((account) => ({
        advertiserId: account.advertiser_id,
        advertiserName: account.name,
        currency: account.currency,
        status: account.status,
        timezone: account.timezone,
      }));
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  async listCampaigns(
    accessToken: string,
    advertiserId: string,
    params?: { campaignId?: string; pageSize?: number },
  ): Promise<TikTokCampaign[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const campaigns = await this.getAllPages<TikTokCampaignRow>(
        accessToken,
        'campaign/get',
        {
          advertiser_id: advertiserId,
          ...(params?.campaignId && {
            filtering: JSON.stringify({ campaign_ids: [params.campaignId] }),
          }),
        },
        params?.pageSize,
      );

      return campaigns.map((campaign) => ({
        budget: campaign.budget,
        budgetMode: campaign.budget_mode,
        campaignId: campaign.campaign_id,
        campaignName: campaign.campaign_name,
        objective: campaign.objective_type,
        status: campaign.operation_status,
      }));
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  async listAdGroups(
    accessToken: string,
    advertiserId: string,
    campaignId: string,
  ): Promise<TikTokAdGroupRow[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      return await this.getAllPages<TikTokAdGroupRow>(
        accessToken,
        'adgroup/get',
        {
          advertiser_id: advertiserId,
          filtering: JSON.stringify({ campaign_ids: [campaignId] }),
        },
      );
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  /** Named ads, every ad of one ad group, or one page of the account's ads. */
  async listAds(
    accessToken: string,
    advertiserId: string,
    scope: { adGroupId?: string; adIds?: string[] } = {},
  ): Promise<TikTokAd[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const { adGroupId, adIds } = scope;
      const filter = adIds
        ? { ad_ids: adIds }
        : adGroupId && { adgroup_ids: [adGroupId] };
      const ads = filter
        ? await this.getAllPages<TikTokAdRow>(accessToken, 'ad/get', {
            advertiser_id: advertiserId,
            filtering: JSON.stringify(filter),
          })
        : ((
            await this.makeRequest<TikTokListResponse<TikTokAdRow>>(
              accessToken,
              'ad/get',
              {
                advertiser_id: advertiserId,
                page_size: ACCOUNT_ADS_PAGE_SIZE,
              },
            )
          ).list ?? []);

      const videoCovers = await this.getPreviewUrls(
        accessToken,
        advertiserId,
        'video',
        ads.flatMap((ad) => ad.video_id || []),
      );
      const images = await this.getPreviewUrls(
        accessToken,
        advertiserId,
        'image',
        ads.flatMap((ad) => ad.image_ids?.[0] || []),
      );

      return ads.map((ad) => ({
        adGroupId: ad.adgroup_id,
        adId: ad.ad_id,
        adName: ad.ad_name,
        callToAction: ad.call_to_action || undefined,
        imageUrl: images.get(ad.image_ids?.[0] ?? ''),
        landingPageUrl: ad.landing_page_url || undefined,
        status: ad.operation_status,
        text: ad.ad_text || undefined,
        thumbnailUrl: videoCovers.get(ad.video_id ?? ''),
        videoId: ad.video_id || undefined,
      }));
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  /** One row per day for one campaign. */
  async getCampaignInsights(
    accessToken: string,
    advertiserId: string,
    campaignId: string,
    params: TikTokReportingParams,
  ): Promise<TikTokInsightsData[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      return await this.getReport(accessToken, advertiserId, {
        ...params,
        filter: { field: 'campaign_ids', id: campaignId },
        isDaily: true,
        level: 'campaign',
      });
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  /**
   * Results per campaign, ad group or ad, from one report. A range of more than
   * a year takes several reports, and then an entity can have several rows.
   */
  async getEntityReport(
    accessToken: string,
    advertiserId: string,
    params: TikTokEntityReportParams,
  ): Promise<TikTokInsightsData[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      return await this.getReport(accessToken, advertiserId, params);
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  /** The whole advertiser, one row per day. */
  async getDailyReport(
    accessToken: string,
    advertiserId: string,
    range: TikTokDateRange,
  ): Promise<TikTokInsightsData[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      return await this.getReport(accessToken, advertiserId, {
        ...range,
        isDaily: true,
        level: 'advertiser',
      });
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  // Write Operations

  async createCampaign(
    accessToken: string,
    advertiserId: string,
    params: TikTokCreateCampaignParams,
  ): Promise<string> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const data: Record<string, unknown> = {
        advertiser_id: advertiserId,
        budget_mode: params.budgetMode,
        campaign_name: params.campaignName,
        objective_type: params.objectiveType,
        operation_status: PAUSED_STATUS,
      };

      if (params.budget !== undefined) data.budget = params.budget;

      const response = await this.makePostRequest<{
        campaign_id: string;
      }>(accessToken, 'campaign/create', data);

      this.logger.log(
        `${caller} created campaign ${response.campaign_id} for ${advertiserId}`,
      );
      return response.campaign_id;
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  async updateCampaign(
    accessToken: string,
    advertiserId: string,
    campaignId: string,
    params: TikTokUpdateCampaignParams,
  ): Promise<void> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const data: Record<string, unknown> = {
        advertiser_id: advertiserId,
        campaign_id: campaignId,
      };

      if (params.campaignName) data.campaign_name = params.campaignName;
      if (params.budget !== undefined) data.budget = params.budget;

      await this.makePostRequest(accessToken, 'campaign/update', data);

      this.logger.log(`${caller} updated campaign ${campaignId}`);
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  async pauseCampaign(
    accessToken: string,
    advertiserId: string,
    campaignId: string,
  ): Promise<void> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      await this.makePostRequest(accessToken, 'campaign/status/update', {
        advertiser_id: advertiserId,
        campaign_ids: [campaignId],
        operation_status: PAUSED_STATUS,
      });

      this.logger.log(`${caller} paused campaign ${campaignId}`);
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  async createAdGroup(
    accessToken: string,
    advertiserId: string,
    params: TikTokCreateAdGroupParams,
  ): Promise<string> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      // Targeting comes first, so it cannot replace the status or the budget.
      const data: Record<string, unknown> = {
        ...params.targeting,
        adgroup_name: params.adgroupName,
        advertiser_id: advertiserId,
        billing_event: params.billingEvent,
        budget: params.budget,
        budget_mode: params.budgetMode,
        campaign_id: params.campaignId,
        operation_status: PAUSED_STATUS,
        optimization_goal: params.optimizationGoal,
        pacing: 'PACING_MODE_SMOOTH',
        schedule_end_time: params.scheduleEndTime,
        schedule_start_time: params.scheduleStartTime,
        schedule_type: params.scheduleEndTime
          ? 'SCHEDULE_START_END'
          : 'SCHEDULE_FROM_NOW',
      };

      const response = await this.makePostRequest<{
        adgroup_id: string;
      }>(accessToken, 'adgroup/create', data);

      this.logger.log(
        `${caller} created ad group ${response.adgroup_id} for ${advertiserId}`,
      );
      return response.adgroup_id;
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  async createAd(
    accessToken: string,
    advertiserId: string,
    params: TikTokCreateAdParams,
  ): Promise<string> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const creative: Record<string, unknown> = {
        ad_format: params.videoId ? 'SINGLE_VIDEO' : 'SINGLE_IMAGE',
        ad_name: params.adName,
        landing_page_url: params.landingPageUrl,
        operation_status: PAUSED_STATUS,
      };

      if (params.adText) creative.ad_text = params.adText;
      if (params.imageIds) creative.image_ids = params.imageIds;
      if (params.videoId) creative.video_id = params.videoId;
      if (params.callToAction) creative.call_to_action = params.callToAction;

      const { ad_ids: adIds } = await this.makePostRequest<{
        ad_ids: string[];
      }>(accessToken, 'ad/create', {
        adgroup_id: params.adgroupId,
        advertiser_id: advertiserId,
        creatives: [creative],
      });

      this.logger.log(`${caller} created ad ${adIds[0]} for ${advertiserId}`);
      return adIds[0];
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  async uploadImage(
    accessToken: string,
    advertiserId: string,
    imageUrl: string,
  ): Promise<TikTokImageUploadResponse> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const response = await this.makePostRequest<{
        id: string;
        image_url: string;
      }>(accessToken, 'file/image/ad/upload', {
        advertiser_id: advertiserId,
        image_url: imageUrl,
        upload_type: 'UPLOAD_BY_URL',
      });

      this.logger.log(
        `${caller} uploaded image ${response.id} for ${advertiserId}`,
      );
      return { imageId: response.id, imageUrl: response.image_url };
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  async uploadVideo(
    accessToken: string,
    advertiserId: string,
    videoUrl: string,
  ): Promise<TikTokVideoUploadResponse> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const response = await this.makePostRequest<{
        video_id: string;
      }>(accessToken, 'file/video/ad/upload', {
        advertiser_id: advertiserId,
        upload_type: 'UPLOAD_BY_URL',
        video_url: videoUrl,
      });

      this.logger.log(
        `${caller} uploaded video ${response.video_id} for ${advertiserId}`,
      );
      return { videoId: response.video_id };
    } catch (error: unknown) {
      this.logFailure(caller, error);
      throw error;
    }
  }

  // Private Helpers

  private async getAllPages<T>(
    accessToken: string,
    path: string,
    params: Record<string, unknown>,
    pageSize = PAGE_SIZE,
  ): Promise<T[]> {
    const rows: T[] = [];
    let totalPages = 1;

    for (let page = 1; page <= totalPages; page++) {
      const response = await this.makeRequest<TikTokListResponse<T>>(
        accessToken,
        path,
        { ...params, page, page_size: pageSize },
      );
      rows.push(...(response.list ?? []));
      totalPages = response.page_info?.total_page ?? 1;
    }

    return rows;
  }

  private async getByIds<T>(
    accessToken: string,
    path: string,
    idsParam: string,
    ids: string[],
    batchSize: number,
    params: Record<string, unknown> = {},
  ): Promise<T[]> {
    const uniqueIds = [...new Set(ids)];
    const rows: T[] = [];

    for (let index = 0; index < uniqueIds.length; index += batchSize) {
      const { list } = await this.makeRequest<{ list: T[] | null }>(
        accessToken,
        path,
        {
          ...params,
          [idsParam]: JSON.stringify(uniqueIds.slice(index, index + batchSize)),
        },
      );
      rows.push(...(list ?? []));
    }

    return rows;
  }

  /**
   * Reading the media library is a separate permission, so a token that can
   * read ads may not be able to read their previews.
   */
  private async getPreviewUrls(
    accessToken: string,
    advertiserId: string,
    media: 'image' | 'video',
    ids: string[],
  ): Promise<Map<string, string>> {
    const urls = new Map<string, string>();

    try {
      const files = await this.getByIds<TikTokMediaRow>(
        accessToken,
        `file/${media}/ad/info`,
        `${media}_ids`,
        ids,
        PREVIEW_BATCH_SIZE[media],
        { advertiser_id: advertiserId },
      );

      for (const file of files) {
        const id = media === 'video' ? file.video_id : file.image_id;
        const url = media === 'video' ? file.video_cover_url : file.image_url;
        if (id && url) urls.set(id, url);
      }
    } catch (error: unknown) {
      this.logger.warn(
        `${this.constructorName} could not read ${media} previews`,
        { error: error instanceof Error ? error.message : String(error) },
      );
    }

    return urls;
  }

  private async getReport(
    accessToken: string,
    advertiserId: string,
    params: Omit<TikTokEntityReportParams, 'level'> & {
      isDaily?: boolean;
      level: TikTokReportLevel | 'advertiser';
    },
  ): Promise<TikTokInsightsData[]> {
    const { filter, isDaily, level, pageSize } = params;
    const idDimension = `${level}_id` as const;
    const rows: TikTokInsightsData[] = [];

    for (const range of splitDateRange(
      params,
      isDaily ? DAILY_REPORT_MAX_DAYS : TOTAL_REPORT_MAX_DAYS,
    )) {
      const reportRows = await this.getAllPages<TikTokReportRow>(
        accessToken,
        'report/integrated/get',
        {
          advertiser_id: advertiserId,
          data_level: REPORT_DATA_LEVELS[level],
          dimensions: JSON.stringify(
            isDaily ? [idDimension, 'stat_time_day'] : [idDimension],
          ),
          end_date: range.endDate,
          metrics: JSON.stringify(
            level === 'advertiser'
              ? REPORT_METRICS
              : [...REPORT_METRICS, `${level}_name`],
          ),
          report_type: 'BASIC',
          start_date: range.startDate,
          ...(filter && {
            filtering: JSON.stringify([
              {
                field_name: filter.field,
                filter_type: 'IN',
                filter_value: JSON.stringify([filter.id]),
              },
            ]),
          }),
        },
        pageSize,
      );

      rows.push(
        ...reportRows.map((row) => this.normalizeReportRow(row, level)),
      );
    }

    return rows;
  }

  private async makeRequest<T>(
    accessToken: string,
    path: string,
    params: Record<string, unknown>,
  ): Promise<T> {
    await this.rateLimit();
    const url = `${this.BASE_URL}/${path}/`;
    const response = await firstValueFrom(
      this.httpService.get<TikTokApiResponse<T>>(url, {
        headers: this.getHeaders(accessToken),
        params,
        timeout: 30000,
      }),
    );

    this.validateResponse(response.data);
    return response.data.data;
  }

  private async makePostRequest<T>(
    accessToken: string,
    path: string,
    data: Record<string, unknown>,
  ): Promise<T> {
    await this.rateLimit();
    const url = `${this.BASE_URL}/${path}/`;
    const response = await firstValueFrom(
      this.httpService.post<TikTokApiResponse<T>>(url, data, {
        headers: this.getHeaders(accessToken),
        timeout: 30000,
      }),
    );

    this.validateResponse(response.data);
    return response.data.data;
  }

  private getHeaders(accessToken: string): Record<string, string> {
    return {
      'Access-Token': accessToken,
      'Content-Type': 'application/json',
    };
  }

  /**
   * A rejected or revoked token is an expected state the advertiser fixes by
   * reconnecting, so it is a warning. Every other failure stays an error.
   */
  private logFailure(caller: string, error: unknown): void {
    if (isTikTokAdsAuthorizationError(error)) {
      this.logger.warn(`${caller} failed: reconnect TikTok Ads`, {
        code: error.code,
        requestId: error.requestId,
      });
      return;
    }
    this.logger.error(`${caller} failed`, error);
  }

  private validateResponse<T>(response: TikTokApiResponse<T>): void {
    if (response.code !== 0) {
      throw toTikTokAdsApiError(
        response.code,
        response.message,
        response.request_id,
      );
    }
  }

  private normalizeReportRow(
    row: TikTokReportRow,
    level: TikTokReportLevel | 'advertiser',
  ): TikTokInsightsData {
    return {
      clicks: Number(row.metrics.clicks || 0),
      conversions: Number(row.metrics.conversion || 0),
      costPerConversion: Number(row.metrics.cost_per_conversion || 0),
      cpc: Number(row.metrics.cpc || 0),
      cpm: Number(row.metrics.cpm || 0),
      ctr: Number(row.metrics.ctr || 0),
      entityId: row.dimensions[`${level}_id`] || '',
      entityName:
        (level === 'advertiser' ? undefined : row.metrics[`${level}_name`]) ||
        '',
      impressions: Number(row.metrics.impressions || 0),
      spend: Number(row.metrics.spend || 0),
      statTimeDay: row.dimensions.stat_time_day || '',
    };
  }

  private lastRequestTime = 0;

  private async rateLimit(): Promise<void> {
    const now = Date.now();
    const elapsed = now - this.lastRequestTime;
    if (elapsed < RATE_LIMIT_DELAY_MS) {
      await sleep(RATE_LIMIT_DELAY_MS - elapsed);
    }
    this.lastRequestTime = Date.now();
  }
}
