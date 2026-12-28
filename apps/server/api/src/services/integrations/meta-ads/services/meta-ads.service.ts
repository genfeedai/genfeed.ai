import { SERVER_TOKENS, type ServerLogger } from '@api/server.dependencies';
import type {
  CreateAdParams,
  CreateAdSetParams,
  CreateCampaignParams,
  MetaAd,
  MetaAdAccount,
  MetaAdCreative,
  MetaAdSet,
  MetaAdVideo,
  MetaCampaign,
  MetaCampaignComparison,
  MetaGraphAd,
  MetaGraphAdCreative,
  MetaGraphAdSet,
  MetaImageUploadResponse,
  MetaInsightsData,
  MetaInsightsParams,
  MetaTopPerformer,
  MetaVideoUploadResponse,
  UpdateAdSetParams,
  UpdateCampaignParams,
} from '@api/services/integrations/meta-ads/interfaces/meta-ads.interface';
import { buildMetaAdCreative } from '@api/services/integrations/meta-ads/utils/meta-ad-creative.util';
import {
  META_AD_CREATIVE_EXPANSION,
  META_AD_CREATIVE_FIELDS,
  readMetaAd,
  readMetaAdCreative,
} from '@api/services/integrations/meta-ads/utils/meta-ad-creative-read.util';
import { readMetaAdImageBytes } from '@api/services/integrations/meta-ads/utils/meta-ad-image.util';
import {
  META_AD_SET_FIELDS,
  readMetaAdSet,
} from '@api/services/integrations/meta-ads/utils/meta-ad-set.util';
import { buildMetaAdSetTargeting } from '@api/services/integrations/meta-ads/utils/meta-ads-targeting.util';
import {
  buildMetaBudget,
  getMetaBudgetOffset,
  hasMetaBudget,
  readMetaBudget,
} from '@api/services/integrations/meta-ads/utils/meta-budget.util';
import {
  buildMetaCampaign,
  type MetaGraphCampaign,
  readMetaCampaign,
} from '@api/services/integrations/meta-ads/utils/meta-campaign.util';
import { toMetaGraphParams } from '@api/services/integrations/meta-ads/utils/meta-graph-params.util';
import {
  deliveredMetaResults,
  extractMetaMetricValue,
  metaInsightsQuery,
  normalizeMetaInsights,
} from '@api/services/integrations/meta-ads/utils/meta-insights.util';
import {
  META_PIXEL_FIELDS,
  type MetaGraphPixel,
  readMetaPixels,
} from '@api/services/integrations/meta-ads/utils/meta-pixel.util';
import type {
  MetaAdPixel,
  MetaDraftDefaults,
} from '@genfeedai/contracts/interfaces';
import { sleep } from '@genfeedai/helpers/async/sleep';
import {
  getIntegrationProviderDefinition,
  IntegrationHttpClient,
  META_GRAPH_API_VERSION,
  META_GRAPH_URL,
} from '@genfeedai/integrations';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpService } from '@nestjs/axios';
import { Inject, Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import {
  assertMetaPaused,
  editMetaEntity,
  META_CAMPAIGN_FIELDS,
  type MetaEditInput,
  type MetaEditLevel,
  type MetaEditRow,
} from '../utils/meta-entity-edit.util';

interface MetaGraphPage<T> {
  data: T[];
  paging?: {
    cursors?: { after?: string };
    next?: string;
  };
}

const MAX_GRAPH_PAGE_COUNT = 25;
const VIDEO_THUMBNAIL_RETRY_DELAYS_MS = [0, 1_000, 2_000, 4_000] as const;

export class MetaGraphPaginationLimitError extends Error {
  constructor(path: string) {
    super(`Meta Graph pagination exceeded the safe page limit for ${path}.`);
    this.name = 'MetaGraphPaginationLimitError';
  }
}

@Traced()
@Injectable()
export class MetaAdsService {
  private readonly API_VERSION = META_GRAPH_API_VERSION;
  private readonly provider = getIntegrationProviderDefinition('meta_ads');
  private readonly BASE_URL =
    this.provider?.endpoints.apiBaseUrl ?? META_GRAPH_URL;
  private readonly constructorName: string = String(this.constructor.name);
  private readonly integrationHttpClient: IntegrationHttpClient;

  constructor(
    private readonly httpService: HttpService,
    @Inject(SERVER_TOKENS.logger)
    private readonly loggerService: ServerLogger,
  ) {
    this.integrationHttpClient = new IntegrationHttpClient({
      fetch: (input, init) => this.fetchViaHttpService(input, init),
      logger: this.loggerService,
    });
  }

  private getApiUrl(path: string): string {
    return `${this.BASE_URL}/${this.API_VERSION}/${path}`;
  }

  private async fetchViaHttpService(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const parsedUrl = new URL(String(input));
    const url = `${parsedUrl.origin}${parsedUrl.pathname}`;
    const params = toMetaGraphParams(parsedUrl.searchParams);
    const options = {
      headers: init?.headers as Record<string, string> | undefined,
      params,
      signal: init?.signal ?? undefined,
      timeout: 30000,
    };
    const method = init?.method ?? 'GET';
    const response = await firstValueFrom(
      method === 'POST'
        ? this.httpService.post(url, init?.body ?? null, options)
        : method === 'DELETE'
          ? this.httpService.delete(url, options)
          : this.httpService.get(url, options),
    );

    return new Response(JSON.stringify(response.data), {
      headers: { 'content-type': 'application/json' },
      status: response.status ?? 200,
    });
  }

  private buildIntegrationQuery(
    accessToken: string,
    params: Record<string, unknown> = {},
  ): Record<string, string | number | boolean | undefined> {
    return Object.fromEntries(
      Object.entries({ access_token: accessToken, ...params }).map(
        ([key, value]) => [
          key,
          typeof value === 'string' ||
          typeof value === 'number' ||
          typeof value === 'boolean' ||
          value === undefined
            ? value
            : JSON.stringify(value),
        ],
      ),
    );
  }

  private async makeRequest<T>(
    accessToken: string,
    path: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    const url = this.getApiUrl(path);
    return await this.integrationHttpClient.request<T>({
      provider: this.provider,
      query: this.buildIntegrationQuery(accessToken, params),
      timeoutMs: 30000,
      url,
    });
  }

  private async listGraphPages<T>(
    accessToken: string,
    path: string,
    params: Record<string, unknown>,
    allPages: boolean,
  ): Promise<T[]> {
    const items: T[] = [];
    const seenCursors = new Set<string>();
    let after: string | undefined;
    let pageCount = 0;
    let shouldContinue = true;

    while (shouldContinue) {
      const response = await this.makeRequest<MetaGraphPage<T>>(
        accessToken,
        path,
        { ...params, ...(after ? { after } : {}) },
      );
      pageCount += 1;
      items.push(...response.data);
      const nextCursor = response.paging?.cursors?.after;
      if (
        !allPages ||
        typeof response.paging?.next !== 'string' ||
        !nextCursor ||
        seenCursors.has(nextCursor)
      ) {
        shouldContinue = false;
        continue;
      }
      if (pageCount >= MAX_GRAPH_PAGE_COUNT) {
        throw new MetaGraphPaginationLimitError(path);
      }
      seenCursors.add(nextCursor);
      after = nextCursor;
    }

    return items;
  }

  async draftDefaults(
    accessToken: string,
    adAccountId: string,
  ): Promise<MetaDraftDefaults> {
    const account = await this.makeRequest<{
      id: string;
      currency: string;
      min_daily_budget?: number;
      business_country_code?: string;
    }>(accessToken, adAccountId, {
      fields: 'id,currency,min_daily_budget,business_country_code',
    });
    if (account.id !== adAccountId || !account.currency)
      throw new Error('Meta account unavailable.');
    return {
      country: account.business_country_code,
      currency: account.currency,
      minDailyBudget: readMetaBudget(
        String(account.min_daily_budget),
        getMetaBudgetOffset(account.currency),
      ),
    };
  }

  /** Every pixel this ad account can use for its ads. */
  async listAdPixels(
    accessToken: string,
    adAccountId: string,
  ): Promise<MetaAdPixel[]> {
    try {
      const pixels = await this.listGraphPages<MetaGraphPixel>(
        accessToken,
        `${adAccountId}/adspixels`,
        { fields: META_PIXEL_FIELDS, limit: 100 },
        true,
      );
      return readMetaPixels(pixels);
    } catch (error: unknown) {
      this.loggerService.error('Meta pixels could not be read', error);
      throw error;
    }
  }

  async getAdAccounts(accessToken: string): Promise<MetaAdAccount[]> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const response = await this.makeRequest<{
        data: Array<{
          id: string;
          name: string;
          account_id: string;
          currency: string;
          timezone_name: string;
          account_status: number;
        }>;
      }>(accessToken, 'me/adaccounts', {
        fields: 'id,name,account_id,currency,timezone_name,account_status',
        limit: 100,
      });

      return response.data.map((account) => ({
        accountId: account.account_id,
        currency: account.currency,
        id: account.id,
        name: account.name,
        status: account.account_status,
        timezone: account.timezone_name,
      }));
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  private async getBudgetOffset(
    accessToken: string,
    adAccountId: string,
  ): Promise<number> {
    const { currency } = await this.makeRequest<{ currency?: string }>(
      accessToken,
      adAccountId,
      { fields: 'currency' },
    );
    if (!currency) {
      throw new Error('Meta did not return the currency of the ad account.');
    }
    return getMetaBudgetOffset(currency);
  }

  private async buildAccountBudget(
    accessToken: string,
    adAccountId: string,
    params: { dailyBudget?: number; lifetimeBudget?: number },
  ): Promise<ReturnType<typeof buildMetaBudget>> {
    if (!hasMetaBudget(params)) return {};
    return buildMetaBudget(
      params,
      await this.getBudgetOffset(accessToken, adAccountId),
    );
  }

  /** For updates, which know the campaign or ad set but not its account. */
  private async buildObjectBudget(
    accessToken: string,
    objectId: string,
    params: { dailyBudget?: number; lifetimeBudget?: number },
  ): Promise<ReturnType<typeof buildMetaBudget>> {
    if (!hasMetaBudget(params)) return {};
    const { account_id } = await this.makeRequest<{ account_id: string }>(
      accessToken,
      objectId,
      { fields: 'account_id' },
    );
    return this.buildAccountBudget(accessToken, `act_${account_id}`, params);
  }

  async listCampaigns(
    accessToken: string,
    adAccountId: string,
    params?: {
      allPages?: boolean;
      limit?: number;
      name?: string;
      status?: string;
    },
  ): Promise<MetaCampaign[]> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const filtering = [
        ...(params?.status
          ? [
              {
                field: 'effective_status',
                operator: 'IN',
                value: [params.status],
              },
            ]
          : []),
        ...(params?.name
          ? [{ field: 'name', operator: 'EQUAL', value: params.name }]
          : []),
      ];
      const campaigns = await this.listGraphPages<MetaGraphCampaign>(
        accessToken,
        `${adAccountId}/campaigns`,
        {
          fields: META_CAMPAIGN_FIELDS,
          limit: params?.limit || 50,
          ...(filtering.length > 0 && {
            filtering: JSON.stringify(filtering),
          }),
        },
        Boolean(params?.allPages),
      );

      const offset = campaigns.some((c) => c.daily_budget || c.lifetime_budget)
        ? await this.getBudgetOffset(accessToken, adAccountId)
        : 1;

      return campaigns.map((campaign) => readMetaCampaign(campaign, offset));
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /** A name lookup only finds one object again, so it skips the details. */
  async listAdSets(
    accessToken: string,
    adAccountId: string,
    campaignId?: string,
    options?: { allPages?: boolean; name?: string },
  ): Promise<MetaAdSet[]> {
    const items = await this.listGraphPages<MetaGraphAdSet>(
      accessToken,
      campaignId ? `${campaignId}/adsets` : `${adAccountId}/adsets`,
      {
        fields: options?.name
          ? 'id,name,status,campaign_id'
          : META_AD_SET_FIELDS,
        limit: options?.name ? 1 : 200,
        ...(options?.name && {
          filtering: JSON.stringify([
            { field: 'name', operator: 'EQUAL', value: options.name },
          ]),
        }),
      },
      Boolean(options?.allPages),
    );
    const offset = items.some(
      (item) => item.daily_budget || item.lifetime_budget,
    )
      ? await this.getBudgetOffset(accessToken, adAccountId)
      : 1;

    return items
      .filter((item) => !campaignId || item.campaign_id === campaignId)
      .map((item) => readMetaAdSet(item, offset));
  }

  /**
   * Creatives come only with the ads of one ad set: they make each row much
   * larger, and Meta refuses a page that holds too much data.
   */
  async listAds(
    accessToken: string,
    adAccountId: string,
    adSetId?: string,
    options?: { allPages?: boolean; name?: string },
  ): Promise<MetaAd[]> {
    const hasCreatives = Boolean(adSetId) && !options?.name;
    const pageSize = hasCreatives ? 50 : 200;
    const items = await this.listGraphPages<MetaGraphAd>(
      accessToken,
      adSetId ? `${adSetId}/ads` : `${adAccountId}/ads`,
      {
        fields: hasCreatives
          ? `id,name,status,adset_id,${META_AD_CREATIVE_EXPANSION}`
          : 'id,name,status,adset_id',
        limit: options?.name ? 1 : pageSize,
        ...(options?.name && {
          filtering: JSON.stringify([
            { field: 'name', operator: 'EQUAL', value: options.name },
          ]),
        }),
      },
      Boolean(options?.allPages),
    );
    return items
      .filter((item) => !adSetId || item.adset_id === adSetId)
      .map(readMetaAd);
  }

  /** Reading by id also finds archived ads, which the ads list leaves out. */
  async listAdsByIds(
    accessToken: string,
    adAccountId: string,
    adIds: string[],
  ): Promise<MetaAd[]> {
    const ads = await this.makeRequest<Record<string, MetaGraphAd>>(
      accessToken,
      '',
      {
        fields: `id,name,status,adset_id,account_id,${META_AD_CREATIVE_EXPANSION}`,
        ids: adIds.join(','),
      },
    );
    return Object.values(ads)
      .filter((ad) => `act_${ad.account_id}` === adAccountId)
      .map(readMetaAd);
  }

  async listAdVideos(
    accessToken: string,
    adAccountId: string,
    options?: { allPages?: boolean },
  ): Promise<MetaAdVideo[]> {
    return this.listGraphPages<MetaAdVideo>(
      accessToken,
      `${adAccountId}/advideos`,
      { fields: 'id,title', limit: 200 },
      Boolean(options?.allPages),
    );
  }

  async getAdVideoThumbnailUrl(
    accessToken: string,
    videoId: string,
  ): Promise<string> {
    for (const delayMs of VIDEO_THUMBNAIL_RETRY_DELAYS_MS) {
      if (delayMs > 0) {
        await sleep(delayMs);
      }
      const response = await this.makeRequest<
        MetaGraphPage<{ is_preferred?: boolean; uri?: string }>
      >(accessToken, `${videoId}/thumbnails`, {
        fields: 'is_preferred,uri',
        limit: 100,
      });
      const thumbnail =
        response.data.find((item) => item.is_preferred && item.uri)?.uri ??
        response.data.find((item) => item.uri)?.uri;
      if (thumbnail) return thumbnail;
    }
    throw new Error(
      'Meta video processing did not produce a usable thumbnail in time.',
    );
  }

  async getCampaignInsights(
    accessToken: string,
    campaignId: string,
    params?: MetaInsightsParams,
  ): Promise<MetaInsightsData[]> {
    return this.getInsights(accessToken, `${campaignId}/insights`, params);
  }

  async getAdSetInsights(
    accessToken: string,
    adSetId: string,
    params?: MetaInsightsParams,
  ): Promise<MetaInsightsData[]> {
    return this.getInsights(accessToken, `${adSetId}/insights`, params);
  }

  async getAdInsights(
    accessToken: string,
    adId: string,
    params?: MetaInsightsParams,
  ): Promise<MetaInsightsData[]> {
    return this.getInsights(accessToken, `${adId}/insights`, params);
  }

  async listEntityResults(
    accessToken: string,
    adAccountId: string,
    params: MetaInsightsParams & {
      level: NonNullable<MetaInsightsParams['level']>;
      parentId?: string;
    },
  ) {
    const { level, parentId } = params;
    const entityField = `${level}_id`;
    const parentField = level === 'ad' ? 'adset_id' : 'campaign_id';
    const query = metaInsightsQuery(params);
    const rows = await this.listGraphPages<Record<string, unknown>>(
      accessToken,
      `${parentId ?? adAccountId}/insights`,
      {
        ...query,
        level,
        limit: 200,
        fields: [
          query.fields,
          'account_id',
          entityField,
          ...(parentId ? [parentField] : []),
        ].join(','),
      },
      true,
    );
    return deliveredMetaResults(
      rows,
      adAccountId,
      entityField,
      parentField,
      parentId,
    );
  }

  /** The whole account, one row per day it delivered. */
  async listDailyInsights(
    accessToken: string,
    adAccountId: string,
    params: MetaInsightsParams,
  ): Promise<MetaInsightsData[]> {
    const rows = await this.listGraphPages<Record<string, unknown>>(
      accessToken,
      `${adAccountId}/insights`,
      { ...metaInsightsQuery(params), limit: 200, time_increment: 1 },
      true,
    );
    return rows.map(normalizeMetaInsights);
  }

  private async getInsights(
    accessToken: string,
    path: string,
    params?: MetaInsightsParams,
  ): Promise<MetaInsightsData[]> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const queryParams = metaInsightsQuery(params);
      const response = await this.makeRequest<{
        data: Array<Record<string, unknown>>;
      }>(accessToken, path, queryParams);

      return response.data.map((row) => normalizeMetaInsights(row));
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed for ${path}`, error);
      throw error;
    }
  }

  async getAdCreatives(
    accessToken: string,
    adAccountId: string,
    params?: { limit?: number },
  ): Promise<MetaAdCreative[]> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const response = await this.makeRequest<{ data: MetaGraphAdCreative[] }>(
        accessToken,
        `${adAccountId}/adcreatives`,
        { fields: META_AD_CREATIVE_FIELDS, limit: params?.limit || 50 },
      );

      return response.data.map(readMetaAdCreative);
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  async compareCampaigns(
    accessToken: string,
    campaignIds: string[],
    params?: MetaInsightsParams,
  ): Promise<MetaCampaignComparison> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const campaigns = await Promise.all(
        campaignIds.map(async (id) => {
          const insights = await this.getCampaignInsights(
            accessToken,
            id,
            params,
          );
          const campaignDetails = await this.makeRequest<{
            id: string;
            name: string;
          }>(accessToken, id, { fields: 'id,name' });

          return {
            id: campaignDetails.id,
            insights: insights[0] || ({} as MetaInsightsData),
            name: campaignDetails.name,
          };
        }),
      );

      return { campaigns };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  async getTopPerformers(
    accessToken: string,
    adAccountId: string,
    metric: string,
    limit: number = 10,
  ): Promise<MetaTopPerformer[]> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const response = await this.makeRequest<{
        data: Array<{
          id: string;
          name: string;
          insights?: { data: Array<Record<string, unknown>> };
        }>;
      }>(accessToken, `${adAccountId}/ads`, {
        fields: `id,name,insights{spend,impressions,clicks,ctr,cpc,cpm,actions,action_values}`,
        limit: 100,
      });

      const adsWithMetrics = response.data
        .flatMap((ad) => {
          const insightData = ad.insights?.data[0];
          if (!insightData) return [];
          const insights = normalizeMetaInsights(insightData);
          const value = extractMetaMetricValue(insights, metric);
          return [
            {
              id: ad.id,
              insights,
              metric,
              name: ad.name,
              value,
            },
          ];
        })
        .sort((a, b) => b.value - a.value)
        .slice(0, limit);

      return adsWithMetrics;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  // Write Operations

  private async makePostRequest<T>(
    accessToken: string,
    path: string,
    data: Record<string, unknown>,
  ): Promise<T> {
    const url = this.getApiUrl(path);
    return await this.integrationHttpClient.request<T>({
      // A lost response can still mean Graph created the object. Never replay a POST.
      method: 'POST',
      retry: { maxAttempts: 1 },
      provider: this.provider,
      query: this.buildIntegrationQuery(accessToken, data),
      timeoutMs: 30000,
      url,
    });
  }

  private async makeDeleteRequest<T>(
    accessToken: string,
    path: string,
  ): Promise<T> {
    const url = this.getApiUrl(path);
    return await this.integrationHttpClient.request<T>({
      method: 'DELETE',
      provider: this.provider,
      query: this.buildIntegrationQuery(accessToken),
      timeoutMs: 30000,
      url,
    });
  }

  async createCampaign(
    accessToken: string,
    adAccountId: string,
    params: CreateCampaignParams,
  ): Promise<string> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      assertMetaPaused(params.status);
      const data = buildMetaCampaign(
        params,
        await this.buildAccountBudget(accessToken, adAccountId, params),
      );
      const response = await this.makePostRequest<{ id: string }>(
        accessToken,
        `${adAccountId}/campaigns`,
        data,
      );

      this.loggerService.log(
        `${caller} created campaign ${response.id} for ${adAccountId}`,
      );
      return response.id;
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async updateCampaign(
    accessToken: string,
    campaignId: string,
    params: UpdateCampaignParams,
  ): Promise<void> {
    assertMetaPaused(params.status);
    const data: Record<string, unknown> = {
      ...(await this.buildObjectBudget(accessToken, campaignId, params)),
    };
    if (params.name !== undefined) data.name = params.name;
    if (params.status !== undefined) data.status = params.status;
    await this.saveEdit(accessToken, campaignId, data);
  }

  private async saveEdit(
    accessToken: string,
    id: string,
    data: Record<string, unknown>,
  ) {
    try {
      await this.makePostRequest(accessToken, id, data);
    } catch (error: unknown) {
      this.loggerService.error('Meta ad edit failed', error);
      throw error;
    }
  }

  async editEntity(
    accessToken: string,
    adAccountId: string,
    level: MetaEditLevel,
    id: string,
    input: MetaEditInput,
  ) {
    return editMetaEntity(level, id, adAccountId, input, {
      read: (fields) =>
        this.makeRequest<MetaEditRow>(accessToken, id, { fields }),
      write: (data) => this.saveEdit(accessToken, id, data),
      refreshFailed: () =>
        this.loggerService.warn(`Meta ${level} saved but refresh failed`),
      offset: () => this.getBudgetOffset(accessToken, adAccountId),
    });
  }

  async pauseCampaign(accessToken: string, campaignId: string): Promise<void> {
    return this.saveEdit(accessToken, campaignId, { status: 'PAUSED' });
  }

  async createAdSet(
    accessToken: string,
    adAccountId: string,
    params: CreateAdSetParams,
  ): Promise<string> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const data: Record<string, unknown> = {
        billing_event: params.billingEvent,
        campaign_id: params.campaignId,
        name: params.name,
        optimization_goal: params.optimizationGoal,
        status: 'PAUSED',
        targeting: buildMetaAdSetTargeting(params.targeting, true),
      };

      Object.assign(
        data,
        await this.buildAccountBudget(accessToken, adAccountId, params),
      );
      if (params.promotedObject) {
        data.promoted_object = JSON.stringify({
          custom_event_type: params.promotedObject.customEventType,
          pixel_id: params.promotedObject.pixelId,
        });
      }
      if (params.startTime) {
        data.start_time = params.startTime;
      }
      if (params.endTime) {
        data.end_time = params.endTime;
      }

      const response = await this.makePostRequest<{ id: string }>(
        accessToken,
        `${adAccountId}/adsets`,
        data,
      );

      this.loggerService.log(
        `${caller} created adset ${response.id} for ${adAccountId}`,
      );
      return response.id;
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async updateAdSet(
    accessToken: string,
    adSetId: string,
    params: UpdateAdSetParams,
  ): Promise<void> {
    assertMetaPaused(params.status);
    const data: Record<string, unknown> = {
      ...(await this.buildObjectBudget(accessToken, adSetId, params)),
    };
    if (params.name !== undefined) data.name = params.name;
    if (params.status !== undefined) data.status = params.status;
    if (params.targeting !== undefined)
      data.targeting = buildMetaAdSetTargeting(params.targeting);
    await this.saveEdit(accessToken, adSetId, data);
  }

  async pauseAdSet(accessToken: string, adSetId: string): Promise<void> {
    await this.saveEdit(accessToken, adSetId, { status: 'PAUSED' });
  }

  async createAd(
    accessToken: string,
    adAccountId: string,
    params: CreateAdParams,
  ): Promise<string> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const creativeSpec = buildMetaAdCreative(params.creative);
      const data: Record<string, unknown> = {
        adset_id: params.adSetId,
        creative: creativeSpec,
        name: params.name,
        status: 'PAUSED',
      };

      const response = await this.makePostRequest<{ id: string }>(
        accessToken,
        `${adAccountId}/ads`,
        data,
      );

      this.loggerService.log(
        `${caller} created ad ${response.id} for ${adAccountId}`,
      );
      return response.id;
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async pauseAd(accessToken: string, adId: string): Promise<void> {
    return this.saveEdit(accessToken, adId, { status: 'PAUSED' });
  }

  async deleteAd(accessToken: string, adId: string): Promise<void> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      await this.makeDeleteRequest(accessToken, adId);

      this.loggerService.log(`${caller} deleted ad ${adId}`);
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async uploadAdImage(
    accessToken: string,
    adAccountId: string,
    imageUrl: string,
  ): Promise<MetaImageUploadResponse> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const bytes = await readMetaAdImageBytes(imageUrl);
      const response = await this.integrationHttpClient.request<{
        images: Record<string, { hash: string; url: string }>;
      }>({
        body: new URLSearchParams({
          bytes,
        }),
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        method: 'POST',
        retry: { maxAttempts: 1 },
        provider: this.provider,
        query: this.buildIntegrationQuery(accessToken),
        timeoutMs: 30_000,
        url: this.getApiUrl(`${adAccountId}/adimages`),
      });

      const imageData = Object.values(response.images)[0];
      if (!imageData?.hash || !imageData.url) {
        throw new Error('Meta did not return a usable uploaded image.');
      }
      this.loggerService.log(
        `${caller} uploaded image for ${adAccountId}, hash: ${imageData.hash}`,
      );
      return { hash: imageData.hash, url: imageData.url };
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async uploadAdVideo(
    accessToken: string,
    adAccountId: string,
    videoUrl: string,
    title?: string,
  ): Promise<MetaVideoUploadResponse> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const data: Record<string, unknown> = {
        file_url: videoUrl,
      };
      if (title) {
        data.title = title;
      }

      const response = await this.makePostRequest<{ id: string }>(
        accessToken,
        `${adAccountId}/advideos`,
        data,
      );

      this.loggerService.log(
        `${caller} uploaded video ${response.id} for ${adAccountId}`,
      );
      return { videoId: response.id };
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }
}
