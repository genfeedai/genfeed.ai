import {
  INVALID_CAMPAIGN_STATUS_MESSAGE,
  isAcceptedCampaignStatus,
  resolveProviderPausedStatus,
} from '@api/services/ads-gateway/ads-campaign-status.util';
import { emptyUnifiedInsights } from '@api/services/ads-gateway/ads-insights-range.util';
import type {
  MetaAd,
  MetaAdSet,
  MetaCampaign,
  MetaInsightsData,
  MetaInsightsParams,
} from '@api/services/integrations/meta-ads/interfaces/meta-ads.interface';
import { MetaAdsService } from '@api/services/integrations/meta-ads/services/meta-ads.service';
import { readMetaAdCreative } from '@api/services/integrations/meta-ads/utils/meta-ad-creative-read.util';
import { readMetaAdSet } from '@api/services/integrations/meta-ads/utils/meta-ad-set.util';
import { readMetaBudget } from '@api/services/integrations/meta-ads/utils/meta-budget.util';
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
  type UpdateAdInput,
  type UpdateAdSetInput,
  type UpdateCampaignInput,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const META_ACCOUNT_ID = /^act_\d+$/;
const META_OBJECT_ID = /^\d+$/;

@Traced()
@Injectable()
export class MetaAdsAdapter implements IAdsAdapter {
  readonly platform = AdsPlatform.META;

  constructor(private readonly metaAdsService: MetaAdsService) {}

  async getAdAccounts(ctx: AdsAdapterContext): Promise<UnifiedAdAccount[]> {
    const accounts = await this.metaAdsService.getAdAccounts(ctx.accessToken);

    return accounts.map((account) => ({
      currency: account.currency,
      id: account.id,
      name: account.name,
      platform: this.platform,
      status: String(account.status),
      timezone: account.timezone,
    }));
  }

  async listCampaigns(ctx: AdsAdapterContext): Promise<UnifiedCampaign[]> {
    const campaigns = await this.metaAdsService.listCampaigns(
      ctx.accessToken,
      ctx.adAccountId,
      { allPages: true },
    );

    return campaigns.map((c) => this.toCampaign(c));
  }
  private toCampaign(c: MetaCampaign): UnifiedCampaign {
    return {
      dailyBudget: c.dailyBudget,
      endDate: c.stopTime,
      id: c.id,
      lifetimeBudget: c.lifetimeBudget,
      name: c.name,
      objective: c.objective,
      platform: this.platform,
      startDate: c.startTime,
      status: c.status,
    };
  }

  async listEntityResults(
    ctx: AdsAdapterContext,
    params: AdsEntityResultsParams,
  ): Promise<UnifiedEntityResults[]> {
    if (
      !META_ACCOUNT_ID.test(ctx.adAccountId) ||
      (params.parentId !== undefined && !META_OBJECT_ID.test(params.parentId))
    )
      throw new BadRequestException('Invalid Meta account or parent ID.');
    const rows = await this.metaAdsService.listEntityResults(
      ctx.accessToken,
      ctx.adAccountId,
      {
        ...this.toMetaInsightsParams(params),
        level: params.level,
        parentId: params.parentId,
      },
    );
    return rows.map(({ entityId, insights }) => ({
      entityId,
      insights: this.toUnifiedInsights([insights]),
    }));
  }

  async listDailyResults(
    ctx: AdsAdapterContext,
    params: AdsInsightsParams,
  ): Promise<UnifiedInsights[]> {
    this.assertAccountId(ctx);
    const rows = await this.metaAdsService.listDailyInsights(
      ctx.accessToken,
      ctx.adAccountId,
      this.toMetaInsightsParams(params),
    );
    return rows.map((row) => this.toUnifiedInsights([row]));
  }

  async getCampaignInsights(
    ctx: AdsAdapterContext,
    campaignId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    const insights = await this.metaAdsService.getCampaignInsights(
      ctx.accessToken,
      campaignId,
      this.toMetaInsightsParams(params),
    );

    return this.toUnifiedInsights(insights);
  }

  async getAdSetInsights(
    ctx: AdsAdapterContext,
    adSetId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    const insights = await this.metaAdsService.getAdSetInsights(
      ctx.accessToken,
      adSetId,
      this.toMetaInsightsParams(params),
    );

    return this.toUnifiedInsights(insights);
  }

  async getAdInsights(
    ctx: AdsAdapterContext,
    adId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    const insights = await this.metaAdsService.getAdInsights(
      ctx.accessToken,
      adId,
      this.toMetaInsightsParams(params),
    );

    return this.toUnifiedInsights(insights);
  }

  async createCampaign(
    ctx: AdsAdapterContext,
    input: CreateCampaignInput,
  ): Promise<UnifiedCampaign> {
    this.assertPausedOnlyStatus(input.status);

    // Creation always sends the provider's paused value explicitly rather than
    // relying on a Meta-side default, so an omitted status cannot launch spend.
    const pausedStatus = resolveProviderPausedStatus(this.platform);

    const id = await this.metaAdsService.createCampaign(
      ctx.accessToken,
      ctx.adAccountId,
      {
        dailyBudget: input.dailyBudget,
        lifetimeBudget: input.lifetimeBudget,
        name: input.name,
        objective: input.objective,
        specialAdCategories: input.specialAdCategories,
        status: pausedStatus,
      },
    );

    return {
      dailyBudget: input.dailyBudget,
      id,
      lifetimeBudget: input.lifetimeBudget,
      name: input.name,
      objective: input.objective,
      platform: this.platform,
      status: pausedStatus,
    };
  }

  async updateCampaign(
    ctx: AdsAdapterContext,
    campaignId: string,
    input: UpdateCampaignInput,
  ): Promise<UnifiedCampaign | null> {
    this.assertEdit(ctx, campaignId, input.status);
    const saved = await this.metaAdsService.editEntity(
      ctx.accessToken,
      ctx.adAccountId,
      'campaign',
      campaignId,
      input,
    );
    if (!saved) return null;
    const { row, offset, identityValue } = saved;
    return this.toCampaign({
      dailyBudget: readMetaBudget(row.daily_budget, offset),
      lifetimeBudget: readMetaBudget(row.lifetime_budget, offset),
      id: row.id,
      name: row.name,
      objective: identityValue,
      status: row.status,
      startTime: row.start_time,
      stopTime: row.stop_time,
    });
  }

  async updateAdSet(
    ctx: AdsAdapterContext,
    adSetId: string,
    input: UpdateAdSetInput,
  ): Promise<UnifiedAdSet | null> {
    this.assertEdit(ctx, adSetId, input.status);
    const saved = await this.metaAdsService.editEntity(
      ctx.accessToken,
      ctx.adAccountId,
      'adset',
      adSetId,
      input,
    );
    if (!saved) return null;
    const { row, offset, identityValue } = saved;
    return this.toAdSet(readMetaAdSet(row, offset), identityValue);
  }

  async updateAd(
    ctx: AdsAdapterContext,
    adId: string,
    input: UpdateAdInput,
  ): Promise<UnifiedAd | null> {
    this.assertEdit(ctx, adId, input.status);
    const saved = await this.metaAdsService.editEntity(
      ctx.accessToken,
      ctx.adAccountId,
      'ad',
      adId,
      input,
    );
    if (!saved) return null;
    const { row } = saved;
    return this.toAd({
      id: row.id,
      name: row.name,
      status: row.status,
      adSetId: row.adset_id,
      creative: row.creative && readMetaAdCreative(row.creative),
    });
  }

  private assertEdit(ctx: AdsAdapterContext, id: string, status: unknown) {
    this.assertPausedOnlyStatus(status);
    if (!META_ACCOUNT_ID.test(ctx.adAccountId) || !META_OBJECT_ID.test(id))
      throw new BadRequestException('Invalid Meta account or object ID.');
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
    const adSets = await this.metaAdsService.listAdSets(
      ctx.accessToken,
      ctx.adAccountId,
      campaignId,
      { allPages: true },
    );

    return adSets.map((adSet) => this.toAdSet(adSet, campaignId));
  }
  private toAdSet(adSet: MetaAdSet, campaignId: string): UnifiedAdSet {
    return {
      campaignId: adSet.campaignId ?? campaignId,
      dailyBudget: adSet.dailyBudget,
      endDate: adSet.endTime,
      id: adSet.id,
      lifetimeBudget: adSet.lifetimeBudget,
      name: adSet.name,
      optimizationGoal: adSet.optimizationGoal,
      platform: this.platform,
      startDate: adSet.startTime,
      status: adSet.status,
      targeting: adSet.targeting,
    };
  }

  async createAdSet(
    ctx: AdsAdapterContext,
    input: CreateAdSetInput,
  ): Promise<UnifiedAdSet> {
    const targeting = input.targeting as Record<string, unknown>;
    const id = await this.metaAdsService.createAdSet(
      ctx.accessToken,
      ctx.adAccountId,
      {
        billingEvent: input.billingEvent || 'IMPRESSIONS',
        campaignId: input.campaignId,
        dailyBudget: input.dailyBudget,
        endTime: input.endTime,
        lifetimeBudget: input.lifetimeBudget,
        name: input.name,
        optimizationGoal: input.optimizationGoal || 'LINK_CLICKS',
        startTime: input.startTime,
        targeting: {
          ageMax: targeting.ageMax as number | undefined,
          ageMin: targeting.ageMin as number | undefined,
          customAudiences: targeting.customAudiences as
            | Array<{ id: string }>
            | undefined,
          genders: targeting.genders as number[] | undefined,
          geoLocations: targeting.geoLocations as
            | Record<string, unknown>
            | undefined,
          interests: targeting.interests as
            | Array<{ id: string; name: string }>
            | undefined,
        },
      },
    );

    return {
      campaignId: input.campaignId,
      dailyBudget: input.dailyBudget,
      id,
      name: input.name,
      optimizationGoal: input.optimizationGoal,
      platform: this.platform,
      status: 'PAUSED',
      targeting: input.targeting,
    };
  }

  async listAds(
    ctx: AdsAdapterContext,
    adSetId?: string,
  ): Promise<UnifiedAd[]> {
    const ads = await this.metaAdsService.listAds(
      ctx.accessToken,
      ctx.adAccountId,
      adSetId,
      { allPages: Boolean(adSetId) },
    );

    return ads.map((ad) => this.toAd(ad, adSetId));
  }

  async listAdsByIds(
    ctx: AdsAdapterContext,
    adIds: string[],
  ): Promise<UnifiedAd[]> {
    this.assertAccountId(ctx);
    const ads = await this.metaAdsService.listAdsByIds(
      ctx.accessToken,
      ctx.adAccountId,
      adIds,
    );
    return ads.map((ad) => this.toAd(ad));
  }

  private assertAccountId({ adAccountId }: AdsAdapterContext): void {
    if (!META_ACCOUNT_ID.test(adAccountId))
      throw new BadRequestException('Invalid Meta ad account ID.');
  }

  private toAd(ad: MetaAd, adSetId?: string): UnifiedAd {
    return {
      adSetId: ad.adSetId ?? adSetId ?? '',
      creative: ad.creative && {
        body: ad.creative.body,
        callToAction: ad.creative.callToActionType,
        imageUrl: ad.creative.imageUrl,
        linkUrl: ad.creative.linkUrl,
        thumbnailUrl: ad.creative.thumbnailUrl,
        title: ad.creative.title,
        videoId: ad.creative.videoId,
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
    const id = await this.metaAdsService.createAd(
      ctx.accessToken,
      ctx.adAccountId,
      {
        adSetId: input.adSetId,
        creative: {
          body: input.creative.body,
          callToAction: input.creative.callToAction,
          imageHash: input.creative.imageHash,
          linkUrl: input.creative.linkUrl,
          title: input.creative.title,
          videoId: input.creative.videoId,
        },
        name: input.name,
      },
    );

    return {
      adSetId: input.adSetId,
      creative: {
        body: input.creative.body,
        callToAction: input.creative.callToAction,
        linkUrl: input.creative.linkUrl,
        title: input.creative.title,
        videoId: input.creative.videoId,
      },
      id,
      name: input.name,
      platform: this.platform,
      status: 'PAUSED',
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
      value: number;
      insights: UnifiedInsights;
    }>
  > {
    const metric = params?.metric || 'ctr';
    const performers = await this.metaAdsService.getTopPerformers(
      ctx.accessToken,
      ctx.adAccountId,
      metric,
      params?.limit,
    );

    return performers.map((p) => ({
      id: p.id,
      insights: {
        clicks: p.insights.clicks,
        conversions: p.insights.conversions,
        cpc: p.insights.cpc,
        cpm: p.insights.cpm,
        ctr: p.insights.ctr,
        dateStart: p.insights.dateStart,
        dateStop: p.insights.dateStop,
        impressions: p.insights.impressions,
        platform: this.platform,
        spend: p.insights.spend,
      },
      metric: p.metric,
      name: p.name,
      value: p.value,
    }));
  }

  private toMetaInsightsParams(params?: AdsInsightsParams): MetaInsightsParams {
    return {
      datePreset: params?.datePreset as MetaInsightsParams['datePreset'],
      timeRange: params?.timeRange,
    };
  }

  private toUnifiedInsights(rows: MetaInsightsData[]): UnifiedInsights {
    const row = rows[0];
    if (!row) {
      return emptyUnifiedInsights(this.platform);
    }

    return {
      clicks: row.clicks,
      conversions: row.conversions,
      cpc: row.cpc,
      cpm: row.cpm,
      ctr: row.ctr,
      dateStart: row.dateStart,
      dateStop: row.dateStop,
      impressions: row.impressions,
      platform: this.platform,
      ...(row.reach === undefined ? {} : { reach: row.reach }),
      spend: row.spend,
    };
  }
}
