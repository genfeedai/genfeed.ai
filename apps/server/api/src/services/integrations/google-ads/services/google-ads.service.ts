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
  GoogleAdsAdRow,
  GoogleAdsAssetRow,
  GoogleAdsBudgetRow,
  GoogleAdsCampaign,
  GoogleAdsCampaignMetrics,
  GoogleAdsCampaignRow,
  GoogleAdsCreateAdGroupInput,
  GoogleAdsCreateResponsiveSearchAdInput,
  GoogleAdsCustomer,
  GoogleAdsDailyMetrics,
  GoogleAdsEntityMetrics,
  GoogleAdsEntityMetricsParams,
  GoogleAdsEntityMetricsRow,
  GoogleAdsKeywordPerformance,
  GoogleAdsListCampaignsParams,
  GoogleAdsMetricsParams,
  GoogleAdsMetricsRow,
  GoogleAdsSearchTerm,
  GoogleAdsUpdateCampaignInput,
} from '@api/services/integrations/google-ads/interfaces/google-ads.interface';
import { isGoogleLoginWithoutAdsAccountError } from '@api/services/integrations/google-ads/services/google-ads-no-account-error.util';
import { CredentialPlatform } from '@genfeedai/contracts';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { Inject, Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { logTokenRefreshFailure } from '../../_shared/token-refresh-failure.util';
import {
  GOOGLE_ADS_BUDGET_FIELDS,
  toGoogleAdsBudgetUpdate,
} from './google-ads-budget.util';
import {
  GOOGLE_ADS_CAMPAIGN_FIELDS,
  toGoogleAdsCampaign,
} from './google-ads-campaign.util';
import {
  buildGoogleAdsAssetQueries,
  GOOGLE_ADS_AD_FIELDS,
  toGoogleAdsAd,
} from './google-ads-creative.util';
import { normalizeGoogleAdsCustomerId } from './google-ads-customer-id.util';
import {
  buildGoogleAdsDailyMetricsQuery,
  buildGoogleAdsEntityMetricsQuery,
  GOOGLE_ADS_METRIC_FIELDS,
  toGoogleAdsEntityMetrics,
  toGoogleAdsMetrics,
} from './google-ads-metrics.util';
import { isGoogleRefreshTokenRejectedError } from './google-ads-refresh-error.util';

/** An ad's resource name ends in "<ad group id>~<ad id>". */
const RESOURCE_NAME_SEPARATOR = /[/~]/;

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
          await sleep(delay);
          continue;
        }

        if (attempt < this.MAX_RETRIES - 1) {
          const delay = 2 ** attempt * 1000;
          await sleep(delay);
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

    const segments = resourceName.split(RESOURCE_NAME_SEPARATOR);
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
      if (isGoogleLoginWithoutAdsAccountError(error)) {
        return [];
      }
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
    params?: GoogleAdsListCampaignsParams,
    loginCustomerId?: string,
  ): Promise<GoogleAdsCampaign[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      let query = `SELECT ${GOOGLE_ADS_CAMPAIGN_FIELDS} FROM campaign`;
      if (params?.status) {
        query += ` WHERE campaign.status = '${params.status}'`;
      } else if (!params?.isRemovedIncluded) {
        query += ` WHERE campaign.status != 'REMOVED'`;
      }
      query += ` ORDER BY campaign.name`;
      if (params?.limit) {
        query += ` LIMIT ${params.limit}`;
      }

      const results = await this.executeGaql<GoogleAdsCampaignRow>(
        accessToken,
        customerId,
        query,
        loginCustomerId,
      );

      return results.map(toGoogleAdsCampaign);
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
      const query = `SELECT ${GOOGLE_ADS_CAMPAIGN_FIELDS} FROM campaign WHERE campaign.id = ${campaignId} LIMIT 1`;

      const results = await this.executeGaql<GoogleAdsCampaignRow>(
        accessToken,
        customerId,
        query,
        loginCustomerId,
      );

      return results[0] ? toGoogleAdsCampaign(results[0]) : null;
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

      if (
        input.dailyBudget !== undefined ||
        input.lifetimeBudget !== undefined
      ) {
        const [row] = await this.executeGaql<GoogleAdsBudgetRow>(
          accessToken,
          customerId,
          `SELECT ${GOOGLE_ADS_BUDGET_FIELDS} FROM campaign WHERE campaign.id = ${campaignId} LIMIT 1`,
          loginCustomerId,
        );
        mutateOperations.push({
          campaignBudgetOperation: toGoogleAdsBudgetUpdate(
            row?.campaignBudget,
            input,
          ),
        });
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
      let query = `SELECT campaign.id, campaign.name, ${GOOGLE_ADS_METRIC_FIELDS}, metrics.average_cpm`;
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
        metrics: GoogleAdsMetricsRow;
        segments?: { date: string };
      }>(accessToken, customerId, query, loginCustomerId);

      return results.map((r) => ({
        ...toGoogleAdsMetrics(r.metrics),
        averageCpm: r.metrics.averageCpm ?? 0,
        campaignId: r.campaign.id,
        campaignName: r.campaign.name,
        date: r.segments?.date,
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
      let query = `SELECT ad_group.id, ad_group.name, ad_group.status, ad_group.campaign, ad_group.cpc_bid_micros FROM ad_group WHERE ad_group.status != 'REMOVED'`;
      if (campaignId) {
        query += ` AND campaign.id = ${campaignId}`;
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
    adIds?: string[],
  ): Promise<GoogleAdsAd[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      // An ad named by id may be removed by now and still have results.
      let query = `SELECT ${GOOGLE_ADS_AD_FIELDS} FROM ad_group_ad WHERE ${
        adIds
          ? `ad_group_ad.ad.id IN (${adIds.join(', ')})`
          : "ad_group_ad.status != 'REMOVED'"
      }`;
      if (adGroupId) {
        query += ` AND ad_group.id = ${adGroupId}`;
      }
      query += ` ORDER BY ad_group_ad.ad.id DESC`;

      const rows = await this.executeGaql<GoogleAdsAdRow>(
        accessToken,
        customerId,
        query,
        loginCustomerId,
      );
      const assets = await this.readAdAssets(
        accessToken,
        customerId,
        rows,
        loginCustomerId,
      );

      return rows.map((row) => toGoogleAdsAd(row, assets));
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  /** An ad is still worth listing without its preview, so a failure is logged. */
  private async readAdAssets(
    accessToken: string,
    customerId: string,
    ads: GoogleAdsAdRow[],
    loginCustomerId?: string,
  ): Promise<Map<string, GoogleAdsAssetRow['asset']>> {
    const assets = new Map<string, GoogleAdsAssetRow['asset']>();

    for (const query of buildGoogleAdsAssetQueries(ads)) {
      try {
        const rows = await this.executeGaql<GoogleAdsAssetRow>(
          accessToken,
          customerId,
          query,
          loginCustomerId,
        );
        for (const { asset } of rows) {
          if (asset.resourceName) {
            assets.set(asset.resourceName, asset);
          }
        }
      } catch (error: unknown) {
        this.loggerService.warn(
          `${this.constructorName}: Could not read ad previews`,
          { error },
        );
      }
    }

    return assets;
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
      let query = `SELECT ad_group.id, ad_group.name, campaign.name, ${GOOGLE_ADS_METRIC_FIELDS} FROM ad_group WHERE ad_group.id = ${adGroupId}`;
      if (params?.dateRange) {
        query += ` AND segments.date BETWEEN '${params.dateRange.startDate}' AND '${params.dateRange.endDate}'`;
      }

      const results = await this.executeGaql<{
        adGroup: { id: string; name: string };
        campaign: { name: string };
        metrics: GoogleAdsMetricsRow;
      }>(accessToken, customerId, query, loginCustomerId);

      return results.map((r) => ({
        ...toGoogleAdsMetrics(r.metrics),
        adGroupId: r.adGroup.id,
        adGroupName: r.adGroup.name,
        campaignName: r.campaign.name,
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
      let query = `SELECT ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group.name, campaign.name, ${GOOGLE_ADS_METRIC_FIELDS} FROM ad_group_ad WHERE ad_group_ad.ad.id = ${adId}`;
      if (params?.dateRange) {
        query += ` AND segments.date BETWEEN '${params.dateRange.startDate}' AND '${params.dateRange.endDate}'`;
      }

      const results = await this.executeGaql<{
        adGroup: { name: string };
        adGroupAd: { ad: { id: string; name: string } };
        campaign: { name: string };
        metrics: GoogleAdsMetricsRow;
      }>(accessToken, customerId, query, loginCustomerId);

      return results.map((r) => ({
        ...toGoogleAdsMetrics(r.metrics),
        adGroupName: r.adGroup.name,
        adId: r.adGroupAd.ad.id,
        adName: r.adGroupAd.ad.name,
        campaignName: r.campaign.name,
      }));
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  /** Results of every campaign, ad group or ad of one parent, in one report. */
  async listEntityMetrics(
    accessToken: string,
    customerId: string,
    params: GoogleAdsEntityMetricsParams,
    loginCustomerId?: string,
  ): Promise<GoogleAdsEntityMetrics[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const results = await this.executeGaql<GoogleAdsEntityMetricsRow>(
        accessToken,
        customerId,
        buildGoogleAdsEntityMetricsQuery(params),
        loginCustomerId,
      );

      return results.flatMap(toGoogleAdsEntityMetrics);
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  /** The whole account, one row per day it delivered. */
  async listDailyMetrics(
    accessToken: string,
    customerId: string,
    dateRange: GoogleAdsMetricsParams['dateRange'],
    loginCustomerId?: string,
  ): Promise<GoogleAdsDailyMetrics[]> {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const results = await this.executeGaql<{
        metrics: GoogleAdsMetricsRow;
        segments: { date: string };
      }>(
        accessToken,
        customerId,
        buildGoogleAdsDailyMetricsQuery(dateRange),
        loginCustomerId,
      );

      return results.map((row) => ({
        ...toGoogleAdsMetrics(row.metrics),
        date: row.segments.date,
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
