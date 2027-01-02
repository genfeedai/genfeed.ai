import {
  INVALID_CAMPAIGN_STATUS_MESSAGE,
  isAcceptedCampaignStatus,
  resolveProviderCampaignStatus,
} from '@api/services/ads-gateway/ads-campaign-status.util';
import {
  type AdsInsightsDateRange,
  emptyUnifiedInsights,
  resolveAdsInsightsDateRange,
} from '@api/services/ads-gateway/ads-insights-range.util';
import type {
  GoogleAdsAd,
  GoogleAdsCampaign,
  GoogleAdsMetrics,
} from '@api/services/integrations/google-ads/interfaces/google-ads.interface';
import { GoogleAdsService } from '@api/services/integrations/google-ads/services/google-ads.service';
import { GoogleAdsAccountsService } from '@api/services/integrations/google-ads/services/google-ads-accounts.service';
import {
  type AdsAdapterContext,
  type AdsEntityResultsParams,
  type AdsInsightsParams,
  AdsPlatform,
  type CreateAdInput,
  type CreateAdSetInput,
  type CreateCampaignInput,
  type IAdsAdapter,
  type UnifiedAd,
  type UnifiedAdAccount,
  type UnifiedAdSet,
  type UnifiedCampaign,
  type UnifiedEntityResults,
  type UnifiedInsights,
  type UpdateCampaignInput,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const GOOGLE_ADS_ID = /^\d+$/;
const MICROS_DIVISOR = 1_000_000;

/** An absent or zero bid means the ad group has none of its own. */
function readBid(cpcBidMicros?: string): number | undefined {
  const bid = Number(cpcBidMicros ?? 0) / MICROS_DIVISOR;
  return bid > 0 ? bid : undefined;
}

@Traced()
@Injectable()
export class GoogleAdsAdapter implements IAdsAdapter {
  readonly platform = AdsPlatform.GOOGLE;

  constructor(
    private readonly googleAdsService: GoogleAdsService,
    private readonly googleAdsAccountsService: GoogleAdsAccountsService,
    private readonly logger: LoggerService,
  ) {}

  async getAdAccounts(ctx: AdsAdapterContext): Promise<UnifiedAdAccount[]> {
    const accounts = await this.googleAdsAccountsService.listSelectable(
      ctx.accessToken,
    );

    return accounts.map((account) => ({
      currency: account.currencyCode ?? '',
      id: account.id,
      ...(account.managerId ? { loginCustomerId: account.managerId } : {}),
      name: account.name,
      platform: this.platform,
      status: 'ACTIVE',
      timezone: account.timeZone ?? '',
    }));
  }

  async listCampaigns(ctx: AdsAdapterContext): Promise<UnifiedCampaign[]> {
    const campaigns = await this.googleAdsService.listCampaigns(
      ctx.accessToken,
      ctx.adAccountId,
      undefined,
      ctx.loginCustomerId,
    );

    return campaigns.map((campaign) => this.toUnifiedCampaign(campaign));
  }

  async listEntityResults(
    ctx: AdsAdapterContext,
    { level, parentId, ...params }: AdsEntityResultsParams,
  ): Promise<UnifiedEntityResults[]> {
    // The parent goes into a GAQL query, so it must be a plain Google id.
    const isParentOptional = level === 'ad' && parentId === undefined;
    if (
      level !== 'campaign' &&
      !isParentOptional &&
      !GOOGLE_ADS_ID.test(parentId ?? '')
    ) {
      throw new BadRequestException('Invalid Google Ads parent ID.');
    }
    const dateRange = resolveAdsInsightsDateRange(params);
    const rows = await this.googleAdsService.listEntityMetrics(
      ctx.accessToken,
      ctx.adAccountId,
      { dateRange, level, parentId },
      ctx.loginCustomerId,
    );

    return rows
      .filter((row) => row.impressions > 0 || row.costMicros > 0)
      .map((row) => ({
        entityId: row.id,
        insights: this.toUnifiedInsights(row, dateRange),
      }));
  }

  async listDailyResults(
    ctx: AdsAdapterContext,
    params: AdsInsightsParams,
  ): Promise<UnifiedInsights[]> {
    const rows = await this.googleAdsService.listDailyMetrics(
      ctx.accessToken,
      ctx.adAccountId,
      resolveAdsInsightsDateRange(params, { defaultPreset: 'last_30d' }),
      ctx.loginCustomerId,
    );
    return rows
      .filter((row) => row.impressions > 0 || row.costMicros > 0)
      .map((row) =>
        this.toUnifiedInsights(row, { endDate: row.date, startDate: row.date }),
      )
      .sort((a, b) => a.dateStart.localeCompare(b.dateStart));
  }

  async getCampaignInsights(
    ctx: AdsAdapterContext,
    campaignId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    const dateRange = resolveAdsInsightsDateRange(params);

    const metrics = await this.googleAdsService.getCampaignMetrics(
      ctx.accessToken,
      ctx.adAccountId,
      campaignId,
      dateRange ? { dateRange } : undefined,
      ctx.loginCustomerId,
    );

    return this.toUnifiedInsights(metrics[0], dateRange);
  }

  async getAdSetInsights(
    ctx: AdsAdapterContext,
    adSetId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    const dateRange = resolveAdsInsightsDateRange(params);

    const rows = await this.googleAdsService.getAdGroupInsights(
      ctx.accessToken,
      ctx.adAccountId,
      adSetId,
      dateRange ? { dateRange } : undefined,
      ctx.loginCustomerId,
    );

    return this.toUnifiedInsights(rows[0], dateRange);
  }

  async getAdInsights(
    ctx: AdsAdapterContext,
    adId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    const dateRange = resolveAdsInsightsDateRange(params);

    const rows = await this.googleAdsService.getAdInsights(
      ctx.accessToken,
      ctx.adAccountId,
      adId,
      dateRange ? { dateRange } : undefined,
      ctx.loginCustomerId,
    );

    return this.toUnifiedInsights(rows[0], dateRange);
  }

  async createCampaign(
    _ctx: AdsAdapterContext,
    _input: CreateCampaignInput,
  ): Promise<UnifiedCampaign> {
    this.logger.warn(
      'GoogleAdsAdapter.createCampaign: unsupported because campaign creation requires coordinated budget + ad group + ad setup flow',
    );

    throw new BadRequestException(
      'Google Ads does not support this unified createCampaign operation. Campaign setup must include budget, bidding strategy, and ad group configuration in a coordinated workflow.',
    );
  }

  async updateCampaign(
    ctx: AdsAdapterContext,
    campaignId: string,
    input: UpdateCampaignInput,
  ): Promise<UnifiedCampaign> {
    this.assertPausedOnlyStatus(input.status);

    // Omitted stays omitted — a budget rename must not flip a Google campaign's
    // serving state as a side effect.
    const providerStatus = resolveProviderCampaignStatus(
      this.platform,
      input.status,
    );

    await this.googleAdsService.updateCampaign(
      ctx.accessToken,
      ctx.adAccountId,
      campaignId,
      {
        dailyBudget: input.dailyBudget,
        lifetimeBudget: input.lifetimeBudget,
        name: input.name,
        status: providerStatus,
      },
      ctx.loginCustomerId,
    );

    const updatedCampaign = await this.googleAdsService.getCampaign(
      ctx.accessToken,
      ctx.adAccountId,
      campaignId,
      ctx.loginCustomerId,
    );

    return updatedCampaign
      ? this.toUnifiedCampaign(updatedCampaign)
      : {
          dailyBudget: input.dailyBudget,
          id: campaignId,
          lifetimeBudget: input.lifetimeBudget,
          name: input.name || '',
          objective: '',
          platform: this.platform,
          status: providerStatus || '',
        };
  }

  /**
   * Direct adapter callers bypass the gateway controller, so every write path
   * re-asserts the paused-only contract before touching the provider.
   */
  private assertPausedOnlyStatus(status: unknown): void {
    if (!isAcceptedCampaignStatus(status)) {
      throw new BadRequestException(INVALID_CAMPAIGN_STATUS_MESSAGE);
    }
  }

  async listAdSets(
    ctx: AdsAdapterContext,
    campaignId: string,
  ): Promise<UnifiedAdSet[]> {
    const adGroups = await this.googleAdsService.listAdGroups(
      ctx.accessToken,
      ctx.adAccountId,
      campaignId,
      ctx.loginCustomerId,
    );

    return adGroups.map((group) => ({
      campaignId: group.campaignId,
      id: group.id,
      maxCpcBid: readBid(group.cpcBidMicros),
      name: group.name,
      platform: this.platform,
      status: group.status,
    }));
  }

  async createAdSet(
    ctx: AdsAdapterContext,
    input: CreateAdSetInput,
  ): Promise<UnifiedAdSet> {
    const hasBudget = [input.dailyBudget, input.lifetimeBudget].some(
      (budget) => typeof budget === 'number',
    );
    if (hasBudget) {
      throw new BadRequestException(
        'Google ad groups have no budget. Set the budget on the campaign.',
      );
    }

    const adGroup = await this.googleAdsService.createAdGroup(
      ctx.accessToken,
      ctx.adAccountId,
      {
        campaignId: input.campaignId,
        cpcBidMicros: input.maxCpcBid
          ? Math.round(input.maxCpcBid * MICROS_DIVISOR)
          : undefined,
        name: input.name,
      },
      ctx.loginCustomerId,
    );

    return {
      campaignId: input.campaignId,
      id: adGroup.id,
      maxCpcBid: readBid(adGroup.cpcBidMicros),
      name: adGroup.name,
      optimizationGoal: input.optimizationGoal,
      platform: this.platform,
      status: adGroup.status,
      targeting: input.targeting,
    };
  }

  async listAds(
    ctx: AdsAdapterContext,
    adSetId?: string,
  ): Promise<UnifiedAd[]> {
    const ads = await this.googleAdsService.listAds(
      ctx.accessToken,
      ctx.adAccountId,
      adSetId,
      ctx.loginCustomerId,
    );

    return ads.map((ad) => this.toUnifiedAd(ad));
  }

  async listAdsByIds(
    ctx: AdsAdapterContext,
    adIds: string[],
  ): Promise<UnifiedAd[]> {
    // The ids go into a GAQL query, so they must be plain Google ids.
    if (!adIds.every((id) => GOOGLE_ADS_ID.test(id))) {
      throw new BadRequestException('Invalid Google Ads ad ID.');
    }
    const ads = await this.googleAdsService.listAds(
      ctx.accessToken,
      ctx.adAccountId,
      undefined,
      ctx.loginCustomerId,
      adIds,
    );
    return ads.map((ad) => this.toUnifiedAd(ad));
  }

  private toUnifiedAd(ad: GoogleAdsAd): UnifiedAd {
    const videoThumbnailUrl = ad.youtubeVideoId
      ? `https://img.youtube.com/vi/${ad.youtubeVideoId}/hqdefault.jpg`
      : undefined;

    return {
      adSetId: ad.adGroupId,
      creative: {
        body: ad.descriptions?.[0],
        callToAction: ad.callToAction,
        imageUrl: ad.imageUrl ?? videoThumbnailUrl,
        linkUrl: ad.finalUrls?.[0],
        thumbnailUrl: videoThumbnailUrl ?? ad.imageUrl,
        title: ad.headlines?.[0],
        videoId: ad.youtubeVideoId,
      },
      id: ad.id,
      name: ad.name,
      platform: this.platform,
      status: ad.status,
    };
  }

  async createAd(
    ctx: AdsAdapterContext,
    input: CreateAdInput,
  ): Promise<UnifiedAd> {
    const firstHeadline = input.creative.title || input.name;
    const firstDescription = input.creative.body || 'Learn more';

    const createdAd = await this.googleAdsService.createResponsiveSearchAd(
      ctx.accessToken,
      ctx.adAccountId,
      {
        adGroupId: input.adSetId,
        descriptions: [firstDescription],
        finalUrl: input.creative.linkUrl,
        headlines: [firstHeadline],
        name: input.name,
      },
      ctx.loginCustomerId,
    );

    return {
      adSetId: createdAd.adGroupId,
      creative: {
        body: createdAd.descriptions?.[0],
        linkUrl: createdAd.finalUrls?.[0],
        title: createdAd.headlines?.[0],
      },
      id: createdAd.id,
      name: createdAd.name,
      platform: this.platform,
      status: createdAd.status,
    };
  }

  async getTopPerformers(
    ctx: AdsAdapterContext,
    params?: { metric?: string; limit?: number; datePreset?: string },
  ): Promise<
    Array<{
      id: string;
      name: string;
      metric: string;
      status?: string;
      value: number;
      insights: UnifiedInsights;
    }>
  > {
    const campaigns = await this.googleAdsService.listCampaigns(
      ctx.accessToken,
      ctx.adAccountId,
      undefined,
      ctx.loginCustomerId,
    );

    const dateRange = resolveAdsInsightsDateRange({
      datePreset: params?.datePreset,
    });
    const metric = params?.metric || 'ctr';

    const performers = await Promise.all(
      campaigns.map(async (campaign) => {
        const metrics = await this.googleAdsService.getCampaignMetrics(
          ctx.accessToken,
          ctx.adAccountId,
          campaign.id,
          dateRange ? { dateRange, limit: 1 } : { limit: 1 },
          ctx.loginCustomerId,
        );

        const insights = this.toUnifiedInsights(metrics[0], dateRange);
        const value = this.resolveMetricValue(metric, insights);

        return {
          id: campaign.id,
          insights,
          metric,
          name: campaign.name,
          status: campaign.status,
          value,
        };
      }),
    );

    return performers
      .sort((a, b) => b.value - a.value)
      .slice(0, params?.limit || 10);
  }

  private toUnifiedCampaign(campaign: GoogleAdsCampaign): UnifiedCampaign {
    return {
      dailyBudget: this.readBudget(campaign.budgetAmountMicros),
      endDate: campaign.endDate,
      id: campaign.id,
      lifetimeBudget: this.readBudget(campaign.totalBudgetAmountMicros),
      name: campaign.name,
      objective: campaign.advertisingChannelType,
      platform: this.platform,
      startDate: campaign.startDate,
      status: campaign.status,
    };
  }

  /** A campaign has a daily or a total budget; the other one is absent or 0. */
  private readBudget(micros?: string): number | undefined {
    return Number(micros) > 0 ? Number(micros) / MICROS_DIVISOR : undefined;
  }

  /** Google reports CTR as a fraction; the gateway reports a percentage. */
  private toUnifiedInsights(
    row: GoogleAdsMetrics | undefined,
    dateRange?: AdsInsightsDateRange,
  ): UnifiedInsights {
    if (!row) {
      return emptyUnifiedInsights(this.platform);
    }

    const spend = row.costMicros / MICROS_DIVISOR;

    return {
      clicks: row.clicks,
      conversions: row.conversions,
      cpa: row.conversions > 0 ? spend / row.conversions : undefined,
      cpc: row.averageCpc / MICROS_DIVISOR,
      cpm: row.impressions > 0 ? (spend / row.impressions) * 1000 : 0,
      ctr: row.ctr * 100,
      dateStart: dateRange?.startDate || '',
      dateStop: dateRange?.endDate || '',
      impressions: row.impressions,
      platform: this.platform,
      revenue: row.conversionsValue,
      roas:
        spend > 0 && row.conversionsValue > 0
          ? row.conversionsValue / spend
          : undefined,
      spend,
    };
  }

  private resolveMetricValue(
    metric: string,
    insights: UnifiedInsights,
  ): number {
    const metricMap: Record<string, number> = {
      clicks: insights.clicks,
      conversions: insights.conversions || 0,
      cpc: insights.cpc,
      cpm: insights.cpm,
      ctr: insights.ctr,
      impressions: insights.impressions,
      revenue: insights.revenue || 0,
      roas: insights.roas || 0,
      spend: insights.spend,
    };

    return metricMap[metric] || 0;
  }
}
