import type { ConditionalCredentialWriter } from '@api/collections/credentials/credentials.port';
import { disconnectBrandAccountUnlessRefreshedByPeer } from '@api/collections/credentials/utils/credential-refresh-disconnect.util';
import {
  SERVER_TOKENS,
  type ServerCredentialStore,
} from '@api/server.dependencies';
import type {
  GoogleAdsAd,
  GoogleAdsAdGroup,
  GoogleAdsAdGroupInsights,
  GoogleAdsAdInsights,
  GoogleAdsCampaign,
  GoogleAdsCampaignMetrics,
  GoogleAdsCreateAdGroupInput,
  GoogleAdsCreateResponsiveSearchAdInput,
  GoogleAdsCustomer,
  GoogleAdsKeywordPerformance,
  GoogleAdsMetricsParams,
  GoogleAdsSearchTerm,
  GoogleAdsUpdateCampaignInput,
} from '@api/services/integrations/google-ads/interfaces/google-ads.interface';
import { CredentialPlatform } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { Inject, Injectable } from '@nestjs/common';
import { isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import { logTokenRefreshFailure } from '../../_shared/token-refresh-failure.util';
import { normalizeGoogleAdsCustomerId } from './google-ads-customer-id.util';

/**
 * True only when Google's token endpoint definitively rejected the stored
 * refresh token (revoked, expired, or the user removed access): HTTP 400/401
 * with `error: invalid_grant`. Network failures, 5xx, rate limits and
 * `invalid_client` (this deployment's own OAuth app config) leave the grant
 * intact, so they must never disconnect the account.
 */
function isGoogleRefreshTokenRejectedError(error: unknown): boolean {
  if (!isAxiosError(error)) {
    return false;
  }

  const status = error.response?.status;
  const data: unknown = error.response?.data;
  const oauthError =
    typeof data === 'object' && data !== null && 'error' in data
      ? (data as { error?: unknown }).error
      : undefined;

  return (status === 400 || status === 401) && oauthError === 'invalid_grant';
}

@Traced()
@Injectable()
export class GoogleAdsService {
  private readonly API_VERSION = 'v25';
  private readonly BASE_URL = 'https://googleads.googleapis.com';
  private readonly constructorName: string = String(this.constructor.name);
  private readonly MAX_RETRIES = 3;

  constructor(
    private readonly configService: ConfigService,
    @Inject(SERVER_TOKENS.credentials)
    private readonly credentialsService: ServerCredentialStore &
      ConditionalCredentialWriter,
    private readonly httpService: HttpService,
    private readonly loggerService: LoggerService,
  ) {}

  private getHeaders(
    accessToken: string,
    loginCustomerId?: string,
  ): Record<string, string> {
    const developerToken = this.configService.get('GOOGLE_ADS_DEVELOPER_TOKEN');
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'developer-token': developerToken || '',
    };
    if (loginCustomerId) {
      headers['login-customer-id'] =
        normalizeGoogleAdsCustomerId(loginCustomerId);
    }
    return headers;
  }

  async executeGaql<T>(
    accessToken: string,
    customerId: string,
    query: string,
    loginCustomerId?: string,
  ): Promise<T[]> {
    const url = `${this.BASE_URL}/${this.API_VERSION}/customers/${normalizeGoogleAdsCustomerId(customerId)}/googleAds:searchStream`;
    let lastError: Error | undefined;

    for (let attempt = 0; attempt < this.MAX_RETRIES; attempt++) {
      try {
        const response = await firstValueFrom(
          this.httpService.post<Array<{ results: T[] }>>(
            url,
            { query },
            {
              headers: this.getHeaders(accessToken, loginCustomerId),
              timeout: 30000,
            },
          ),
        );

        return response.data.flatMap((batch) => batch.results || []);
      } catch (error: unknown) {
        lastError = error as Error;
        const status = (error as { response?: { status?: number } })?.response
          ?.status;

        if (status === 401) {
          throw error;
        }

        if (status === 429) {
          const delay = 2 ** attempt * 1000;
          await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }

        if (attempt < this.MAX_RETRIES - 1) {
          const delay = 2 ** attempt * 1000;
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }

    throw lastError || new Error('Google Ads API request failed');
  }

  private async executeMutate(
    accessToken: string,
    customerId: string,
    mutateOperations: Array<Record<string, unknown>>,
    loginCustomerId?: string,
  ): Promise<{ mutateOperationResponses?: Array<Record<string, unknown>> }> {
    const url = `${this.BASE_URL}/${this.API_VERSION}/customers/${normalizeGoogleAdsCustomerId(customerId)}/googleAds:mutate`;

    const response = await firstValueFrom(
      this.httpService.post<{
        mutateOperationResponses?: Array<Record<string, unknown>>;
      }>(
        url,
        {
          mutateOperations,
          partialFailure: false,
          validateOnly: false,
        },
        {
          headers: this.getHeaders(accessToken, loginCustomerId),
          timeout: 30000,
        },
      ),
    );

    return response.data;
  }

  private parseIdFromResourceName(resourceName?: string): string {
    if (!resourceName) {
      return '';
    }

    const segments = resourceName.split('/');
    return segments[segments.length - 1] || '';
  }

  async listAccessibleCustomers(
    accessToken: string,
  ): Promise<GoogleAdsCustomer[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const url = `${this.BASE_URL}/${this.API_VERSION}/customers:listAccessibleCustomers`;
      const developerToken = this.configService.get(
        'GOOGLE_ADS_DEVELOPER_TOKEN',
      );

      const response = await firstValueFrom(
        this.httpService.get<{ resourceNames: string[] }>(url, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'developer-token': developerToken || '',
          },
          timeout: 10000,
        }),
      );

      const customers: GoogleAdsCustomer[] = [];
      for (const resourceName of response.data.resourceNames) {
        const customerId = resourceName.replace('customers/', '');
        try {
          const details = await this.executeGaql<{
            customer: {
              id: string;
              descriptiveName: string;
              currencyCode: string;
              timeZone: string;
              manager: boolean;
            };
          }>(
            accessToken,
            customerId,
            `SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.manager FROM customer LIMIT 1`,
          );
          if (details[0]) {
            customers.push({
              currencyCode: details[0].customer.currencyCode,
              descriptiveName: details[0].customer.descriptiveName,
              id: details[0].customer.id,
              isManager: details[0].customer.manager,
              timeZone: details[0].customer.timeZone,
            });
          }
        } catch {
          this.loggerService.warn(
            `${this.constructorName}: Could not fetch details for customer ${customerId}`,
          );
        }
      }

      return customers;
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async refreshToken(
    organizationId: string,
    brandId: string,
    credentialId?: string,
  ): Promise<Record<string, unknown>> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const credential = await this.credentialsService.resolveBrandAccount({
      brandId,
      credentialId,
      // Token repair has to find the row even after a failed refresh
      // flipped `isConnected` off.
      isDisconnectedIncluded: true,
      organizationId,
      platform: CredentialPlatform.GOOGLE_ADS,
    });

    if (!credential?.refreshToken) {
      throw new Error('Google Ads credential not found');
    }

    try {
      const refreshToken = EncryptionUtil.decrypt(credential.refreshToken);
      const refreshed = await firstValueFrom(
        this.httpService.post<{
          access_token: string;
          expires_in: number;
        }>('https://oauth2.googleapis.com/token', {
          client_id: this.configService.get('GOOGLE_OAUTH_CLIENT_ID'),
          client_secret: this.configService.get('GOOGLE_OAUTH_CLIENT_SECRET'),
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        }),
      );

      return await this.credentialsService.patch(credential.id, {
        accessToken: refreshed.data.access_token,
        accessTokenExpiry: refreshed.data.expires_in
          ? new Date(Date.now() + refreshed.data.expires_in * 1000)
          : undefined,
        isConnected: true,
        isDeleted: false,
      });
    } catch (error: unknown) {
      logTokenRefreshFailure(this.loggerService, caller, error);

      // Only a revoked or expired grant needs a reconnect. A transient failure
      // must leave `isConnected` alone: the hourly refresh cron skips
      // disconnected rows, so one network blip would disconnect it for good.
      if (isGoogleRefreshTokenRejectedError(error)) {
        const { refreshed } = await disconnectBrandAccountUnlessRefreshedByPeer(
          {
            brandId,
            credentialId: credential.id,
            organizationId,
            platform: CredentialPlatform.GOOGLE_ADS,
            store: this.credentialsService,
            usedAccessToken: credential.accessToken,
            usedRefreshToken: credential.refreshToken,
          },
        );
        if (refreshed) {
          return refreshed;
        }
      }

      throw error;
    }
  }

  async listCampaigns(
    accessToken: string,
    customerId: string,
    params?: { status?: string; limit?: number },
    loginCustomerId?: string,
  ): Promise<GoogleAdsCampaign[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      let query = `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros, campaign.start_date_time, campaign.end_date_time FROM campaign`;
      if (params?.status) {
        query += ` WHERE campaign.status = '${params.status}'`;
      }
      query += ` ORDER BY campaign.name`;
      if (params?.limit) {
        query += ` LIMIT ${params.limit}`;
      }

      const results = await this.executeGaql<{
        campaign: {
          id: string;
          name: string;
          status: string;
          advertisingChannelType: string;
          startDateTime?: string;
          endDateTime?: string;
        };
        campaignBudget?: { amountMicros?: string };
      }>(accessToken, customerId, query, loginCustomerId);

      return results.map((r) => ({
        advertisingChannelType: r.campaign.advertisingChannelType,
        budgetAmountMicros: r.campaignBudget?.amountMicros,
        endDate: r.campaign.endDateTime,
        id: r.campaign.id,
        name: r.campaign.name,
        startDate: r.campaign.startDateTime,
        status: r.campaign.status,
      }));
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async getCampaign(
    accessToken: string,
    customerId: string,
    campaignId: string,
    loginCustomerId?: string,
  ): Promise<GoogleAdsCampaign | null> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const query = `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.start_date_time, campaign.end_date_time, campaign_budget.amount_micros FROM campaign WHERE campaign.id = ${campaignId} LIMIT 1`;

      const results = await this.executeGaql<{
        campaign: {
          id: string;
          name: string;
          status: string;
          advertisingChannelType: string;
          startDateTime?: string;
          endDateTime?: string;
        };
        campaignBudget?: { amountMicros?: string };
      }>(accessToken, customerId, query, loginCustomerId);

      const row = results[0];
      if (!row) {
        return null;
      }

      return {
        advertisingChannelType: row.campaign.advertisingChannelType,
        budgetAmountMicros: row.campaignBudget?.amountMicros,
        endDate: row.campaign.endDateTime,
        id: row.campaign.id,
        name: row.campaign.name,
        startDate: row.campaign.startDateTime,
        status: row.campaign.status,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async updateCampaign(
    accessToken: string,
    customerId: string,
    campaignId: string,
    input: GoogleAdsUpdateCampaignInput,
    loginCustomerId?: string,
  ): Promise<void> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const normalizedCustomerId = normalizeGoogleAdsCustomerId(customerId);
      const campaignResource = `customers/${normalizedCustomerId}/campaigns/${campaignId}`;
      const mutateOperations: Array<Record<string, unknown>> = [];

      const campaignUpdate: Record<string, unknown> = {
        resourceName: campaignResource,
      };
      const updateMaskPaths: string[] = [];

      if (input.name) {
        campaignUpdate.name = input.name;
        updateMaskPaths.push('name');
      }

      if (input.status) {
        campaignUpdate.status = input.status;
        updateMaskPaths.push('status');
      }

      if (updateMaskPaths.length > 0) {
        mutateOperations.push({
          campaignOperation: {
            update: campaignUpdate,
            updateMask: updateMaskPaths.join(','),
          },
        });
      }

      if (typeof input.dailyBudget === 'number') {
        const budgetQuery = `SELECT campaign.campaign_budget FROM campaign WHERE campaign.id = ${campaignId} LIMIT 1`;
        const budgetResults = await this.executeGaql<{
          campaign: { campaignBudget: string };
        }>(accessToken, customerId, budgetQuery, loginCustomerId);
        const budgetResourceName = budgetResults[0]?.campaign.campaignBudget;

        if (budgetResourceName) {
          mutateOperations.push({
            campaignBudgetOperation: {
              update: {
                amountMicros: Math.round(input.dailyBudget * 1_000_000),
                resourceName: budgetResourceName,
              },
              updateMask: 'amount_micros',
            },
          });
        }
      }

      if (mutateOperations.length === 0) {
        return;
      }

      await this.executeMutate(
        accessToken,
        customerId,
        mutateOperations,
        loginCustomerId,
      );
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async pauseCampaign(
    accessToken: string,
    customerId: string,
    campaignId: string,
    loginCustomerId?: string,
  ): Promise<void> {
    await this.updateCampaign(
      accessToken,
      customerId,
      campaignId,
      { status: 'PAUSED' },
      loginCustomerId,
    );
  }

  async getCampaignMetrics(
    accessToken: string,
    customerId: string,
    campaignId: string,
    params?: GoogleAdsMetricsParams,
    loginCustomerId?: string,
  ): Promise<GoogleAdsCampaignMetrics[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      let query = `SELECT campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value, metrics.ctr, metrics.average_cpc, metrics.average_cpm`;
      if (params?.segmentByDate) {
        query += `, segments.date`;
      }
      query += ` FROM campaign WHERE campaign.id = ${campaignId}`;
      if (params?.dateRange) {
        query += ` AND segments.date BETWEEN '${params.dateRange.startDate}' AND '${params.dateRange.endDate}'`;
      }
      if (params?.segmentByDate) {
        query += ` ORDER BY segments.date DESC`;
      }
      if (params?.limit) {
        query += ` LIMIT ${params.limit}`;
      }

      const results = await this.executeGaql<{
        campaign: { id: string; name: string };
        metrics: {
          impressions: string;
          clicks: string;
          costMicros: string;
          conversions: number;
          conversionsValue: number;
          ctr: number;
          averageCpc: number;
          averageCpm: number;
        };
        segments?: { date: string };
      }>(accessToken, customerId, query, loginCustomerId);

      return results.map((r) => ({
        averageCpc: r.metrics.averageCpc,
        averageCpm: r.metrics.averageCpm,
        campaignId: r.campaign.id,
        campaignName: r.campaign.name,
        clicks: Number(r.metrics.clicks),
        conversions: r.metrics.conversions,
        conversionsValue: r.metrics.conversionsValue,
        costMicros: Number(r.metrics.costMicros),
        ctr: r.metrics.ctr,
        date: r.segments?.date,
        impressions: Number(r.metrics.impressions),
      }));
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async listAdGroups(
    accessToken: string,
    customerId: string,
    campaignId?: string,
    loginCustomerId?: string,
  ): Promise<GoogleAdsAdGroup[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      let query = `SELECT ad_group.id, ad_group.name, ad_group.status, ad_group.campaign, ad_group.cpc_bid_micros FROM ad_group`;
      if (campaignId) {
        query += ` WHERE campaign.id = ${campaignId}`;
      }
      query += ` ORDER BY ad_group.name`;

      const results = await this.executeGaql<{
        adGroup: {
          id: string;
          name: string;
          status: string;
          campaign: string;
          cpcBidMicros?: string;
        };
      }>(accessToken, customerId, query, loginCustomerId);

      return results.map((row) => ({
        campaignId: this.parseIdFromResourceName(row.adGroup.campaign),
        cpcBidMicros: row.adGroup.cpcBidMicros,
        id: row.adGroup.id,
        name: row.adGroup.name,
        status: row.adGroup.status,
      }));
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async createAdGroup(
    accessToken: string,
    customerId: string,
    input: GoogleAdsCreateAdGroupInput,
    loginCustomerId?: string,
  ): Promise<GoogleAdsAdGroup> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const normalizedCustomerId = normalizeGoogleAdsCustomerId(customerId);
      const campaignResource = `customers/${normalizedCustomerId}/campaigns/${input.campaignId}`;
      const mutateResponse = await this.executeMutate(
        accessToken,
        customerId,
        [
          {
            adGroupOperation: {
              create: {
                campaign: campaignResource,
                cpcBidMicros: input.cpcBidMicros,
                name: input.name,
                status: 'PAUSED',
                type: 'SEARCH_STANDARD',
              },
            },
          },
        ],
        loginCustomerId,
      );

      const response = mutateResponse.mutateOperationResponses?.[0] as
        | {
            adGroupResult?: { resourceName?: string };
          }
        | undefined;

      const id = this.parseIdFromResourceName(
        response?.adGroupResult?.resourceName,
      );

      return {
        campaignId: input.campaignId,
        cpcBidMicros:
          input.cpcBidMicros !== undefined
            ? String(input.cpcBidMicros)
            : undefined,
        id,
        name: input.name,
        status: 'PAUSED',
      };
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async listAds(
    accessToken: string,
    customerId: string,
    adGroupId?: string,
    loginCustomerId?: string,
  ): Promise<GoogleAdsAd[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      let query = `SELECT ad_group.id, campaign.advertising_channel_type, ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.status, ad_group_ad.ad.final_urls, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions, ad_group_ad.ad.video_responsive_ad.headlines, ad_group_ad.ad.video_responsive_ad.long_headlines, ad_group_ad.ad.video_ad.video.asset FROM ad_group_ad`;
      if (adGroupId) {
        query += ` WHERE ad_group.id = ${adGroupId}`;
      }
      query += ` ORDER BY ad_group_ad.ad.id DESC`;

      const results = await this.executeGaql<{
        adGroup: { id: string };
        campaign?: { advertisingChannelType?: string };
        adGroupAd: {
          status: string;
          ad: {
            id: string;
            name: string;
            finalUrls?: string[];
            responsiveSearchAd?: {
              headlines?: Array<{ text?: string }>;
              descriptions?: Array<{ text?: string }>;
            };
            videoResponsiveAd?: {
              headlines?: Array<{ text?: string }>;
              longHeadlines?: Array<{ text?: string }>;
            };
            videoAd?: { video?: { asset?: string } };
          };
        };
      }>(accessToken, customerId, query, loginCustomerId);

      const youtubeVideoIds = await this.listYoutubeVideoIdsByAsset(
        accessToken,
        customerId,
        loginCustomerId,
      );

      return results.map((row) => {
        const videoHeadlines = (
          row.adGroupAd.ad.videoResponsiveAd?.headlines || []
        )
          .map((headline) => headline.text || '')
          .filter(Boolean);
        const videoLongHeadlines = (
          row.adGroupAd.ad.videoResponsiveAd?.longHeadlines || []
        )
          .map((headline) => headline.text || '')
          .filter(Boolean);
        const searchHeadlines = (
          row.adGroupAd.ad.responsiveSearchAd?.headlines || []
        )
          .map((headline) => headline.text || '')
          .filter(Boolean);
        const assetName = row.adGroupAd.ad.videoAd?.video?.asset;
        return {
          adGroupId: row.adGroup.id,
          advertisingChannelType: row.campaign?.advertisingChannelType,
          descriptions: (
            row.adGroupAd.ad.responsiveSearchAd?.descriptions || []
          )
            .map((description) => description.text || '')
            .filter(Boolean),
          finalUrls: row.adGroupAd.ad.finalUrls,
          headlines:
            searchHeadlines.length > 0
              ? searchHeadlines
              : videoHeadlines.length > 0
                ? videoHeadlines
                : videoLongHeadlines,
          id: row.adGroupAd.ad.id,
          name: row.adGroupAd.ad.name,
          status: row.adGroupAd.status,
          youtubeVideoId: assetName
            ? youtubeVideoIds.get(assetName)
            : undefined,
        };
      });
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  private async listYoutubeVideoIdsByAsset(
    accessToken: string,
    customerId: string,
    loginCustomerId?: string,
  ): Promise<Map<string, string>> {
    try {
      const assets = await this.executeGaql<{
        asset: {
          resourceName?: string;
          youtubeVideoAsset?: { youtubeVideoId?: string };
        };
      }>(
        accessToken,
        customerId,
        `SELECT asset.resource_name, asset.youtube_video_asset.youtube_video_id FROM asset WHERE asset.type = 'YOUTUBE_VIDEO'`,
        loginCustomerId,
      );
      const ids = new Map<string, string>();
      for (const row of assets) {
        const resourceName = row.asset.resourceName;
        const youtubeVideoId = row.asset.youtubeVideoAsset?.youtubeVideoId;
        if (resourceName && youtubeVideoId) {
          ids.set(resourceName, youtubeVideoId);
        }
      }
      return ids;
    } catch {
      return new Map();
    }
  }

  async createResponsiveSearchAd(
    accessToken: string,
    customerId: string,
    input: GoogleAdsCreateResponsiveSearchAdInput,
    loginCustomerId?: string,
  ): Promise<GoogleAdsAd> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const normalizedCustomerId = normalizeGoogleAdsCustomerId(customerId);
      const adGroupResource = `customers/${normalizedCustomerId}/adGroups/${input.adGroupId}`;
      const mutateResponse = await this.executeMutate(
        accessToken,
        customerId,
        [
          {
            adGroupAdOperation: {
              create: {
                ad: {
                  finalUrls: [input.finalUrl],
                  name: input.name,
                  responsiveSearchAd: {
                    descriptions: input.descriptions.map((description) => ({
                      text: description,
                    })),
                    headlines: input.headlines.map((headline) => ({
                      text: headline,
                    })),
                  },
                },
                adGroup: adGroupResource,
                status: 'PAUSED',
              },
            },
          },
        ],
        loginCustomerId,
      );

      const response = mutateResponse.mutateOperationResponses?.[0] as
        | {
            adGroupAdResult?: { resourceName?: string };
          }
        | undefined;

      const id = this.parseIdFromResourceName(
        response?.adGroupAdResult?.resourceName,
      );

      return {
        adGroupId: input.adGroupId,
        descriptions: input.descriptions,
        finalUrls: [input.finalUrl],
        headlines: input.headlines,
        id,
        name: input.name,
        status: 'PAUSED',
      };
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async getAdGroupInsights(
    accessToken: string,
    customerId: string,
    adGroupId: string,
    params?: GoogleAdsMetricsParams,
    loginCustomerId?: string,
  ): Promise<GoogleAdsAdGroupInsights[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      let query = `SELECT ad_group.id, ad_group.name, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.ctr, metrics.average_cpc FROM ad_group WHERE ad_group.id = ${adGroupId}`;
      if (params?.dateRange) {
        query += ` AND segments.date BETWEEN '${params.dateRange.startDate}' AND '${params.dateRange.endDate}'`;
      }

      const results = await this.executeGaql<{
        adGroup: { id: string; name: string };
        campaign: { name: string };
        metrics: {
          impressions: string;
          clicks: string;
          costMicros: string;
          conversions: number;
          ctr: number;
          averageCpc: number;
        };
      }>(accessToken, customerId, query, loginCustomerId);

      return results.map((r) => ({
        adGroupId: r.adGroup.id,
        adGroupName: r.adGroup.name,
        averageCpc: r.metrics.averageCpc,
        campaignName: r.campaign.name,
        clicks: Number(r.metrics.clicks),
        conversions: r.metrics.conversions,
        costMicros: Number(r.metrics.costMicros),
        ctr: r.metrics.ctr,
        impressions: Number(r.metrics.impressions),
      }));
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async getAdInsights(
    accessToken: string,
    customerId: string,
    adId: string,
    params?: GoogleAdsMetricsParams,
    loginCustomerId?: string,
  ): Promise<GoogleAdsAdInsights[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      let query = `SELECT ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group.name, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.ctr, metrics.average_cpc FROM ad_group_ad WHERE ad_group_ad.ad.id = ${adId}`;
      if (params?.dateRange) {
        query += ` AND segments.date BETWEEN '${params.dateRange.startDate}' AND '${params.dateRange.endDate}'`;
      }

      const results = await this.executeGaql<{
        adGroup: { name: string };
        adGroupAd: { ad: { id: string; name: string } };
        campaign: { name: string };
        metrics: {
          impressions: string;
          clicks: string;
          costMicros: string;
          conversions: number;
          ctr: number;
          averageCpc: number;
        };
      }>(accessToken, customerId, query, loginCustomerId);

      return results.map((r) => ({
        adGroupName: r.adGroup.name,
        adId: r.adGroupAd.ad.id,
        adName: r.adGroupAd.ad.name,
        averageCpc: r.metrics.averageCpc,
        campaignName: r.campaign.name,
        clicks: Number(r.metrics.clicks),
        conversions: r.metrics.conversions,
        costMicros: Number(r.metrics.costMicros),
        ctr: r.metrics.ctr,
        impressions: Number(r.metrics.impressions),
      }));
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async getKeywordPerformance(
    accessToken: string,
    customerId: string,
    params?: GoogleAdsMetricsParams,
    loginCustomerId?: string,
  ): Promise<GoogleAdsKeywordPerformance[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      let query = `SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.ctr, metrics.average_cpc, ad_group_criterion.quality_info.quality_score FROM keyword_view`;
      const conditions: string[] = [];
      if (params?.dateRange) {
        conditions.push(
          `segments.date BETWEEN '${params.dateRange.startDate}' AND '${params.dateRange.endDate}'`,
        );
      }
      if (conditions.length > 0) {
        query += ` WHERE ${conditions.join(' AND ')}`;
      }
      query += ` ORDER BY metrics.impressions DESC`;
      if (params?.limit) {
        query += ` LIMIT ${params.limit}`;
      }

      const results = await this.executeGaql<{
        adGroupCriterion: {
          keyword: { text: string; matchType: string };
          qualityInfo?: { qualityScore: number };
        };
        metrics: {
          impressions: string;
          clicks: string;
          costMicros: string;
          conversions: number;
          ctr: number;
          averageCpc: number;
        };
      }>(accessToken, customerId, query, loginCustomerId);

      return results.map((r) => ({
        averageCpc: r.metrics.averageCpc,
        clicks: Number(r.metrics.clicks),
        conversions: r.metrics.conversions,
        costMicros: Number(r.metrics.costMicros),
        ctr: r.metrics.ctr,
        impressions: Number(r.metrics.impressions),
        keywordText: r.adGroupCriterion.keyword.text,
        matchType: r.adGroupCriterion.keyword.matchType,
        qualityScore: r.adGroupCriterion.qualityInfo?.qualityScore,
      }));
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  async getSearchTermsReport(
    accessToken: string,
    customerId: string,
    campaignId: string,
    params?: GoogleAdsMetricsParams,
    loginCustomerId?: string,
  ): Promise<GoogleAdsSearchTerm[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      let query = `SELECT search_term_view.search_term, segments.keyword.info.text, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.ctr FROM search_term_view WHERE campaign.id = ${campaignId}`;
      if (params?.dateRange) {
        query += ` AND segments.date BETWEEN '${params.dateRange.startDate}' AND '${params.dateRange.endDate}'`;
      }
      query += ` ORDER BY metrics.impressions DESC`;
      if (params?.limit) {
        query += ` LIMIT ${params.limit}`;
      }

      const results = await this.executeGaql<{
        searchTermView: { searchTerm: string };
        segments: { keyword: { info: { text: string } } };
        metrics: {
          impressions: string;
          clicks: string;
          costMicros: string;
          conversions: number;
          ctr: number;
        };
      }>(accessToken, customerId, query, loginCustomerId);

      return results.map((r) => ({
        clicks: Number(r.metrics.clicks),
        conversions: r.metrics.conversions,
        costMicros: Number(r.metrics.costMicros),
        ctr: r.metrics.ctr,
        impressions: Number(r.metrics.impressions),
        keywordText: r.segments.keyword.info.text,
        searchTerm: r.searchTermView.searchTerm,
      }));
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }
}
