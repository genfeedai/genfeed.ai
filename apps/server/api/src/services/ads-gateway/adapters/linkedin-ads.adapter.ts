import {
  type AdsInsightsDateRange,
  emptyUnifiedInsights,
  resolveAdsInsightsDateRange,
} from '@api/services/ads-gateway/ads-insights-range.util';
import type {
  LinkedInAdsCampaign,
  LinkedInAdsCampaignGroup,
  LinkedInAdsCreative,
  LinkedInAdsReportQuery,
  LinkedInAdsReportRow,
} from '@api/services/integrations/linkedin-ads/interfaces/linkedin-ads.interface';
import { LinkedInAdsService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads.service';
import {
  type AdsAdapterContext,
  type AdsEntityResultsParams,
  type AdsInsightsParams,
  AdsPlatform,
  type IAdsAdapter,
  type UnifiedAd,
  type UnifiedAdAccount,
  type UnifiedAdSet,
  type UnifiedCampaign,
  type UnifiedEntityResults,
  type UnifiedInsights,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

/** LinkedIn serves previews one creative at a time, so both are bounded. */
const PREVIEW_BATCH_SIZE = 5;
const MAX_PREVIEWS = 100;

/**
 * LinkedIn's three levels are named one step off the unified ones: a campaign
 * group is the unified campaign, a campaign is the ad set, a creative the ad.
 */
@Traced()
@Injectable()
export class LinkedInAdsAdapter implements IAdsAdapter {
  readonly platform = AdsPlatform.LINKEDIN;

  constructor(
    private readonly linkedInAdsService: LinkedInAdsService,
    private readonly logger: LoggerService,
  ) {}

  async getAdAccounts(ctx: AdsAdapterContext): Promise<UnifiedAdAccount[]> {
    const accounts = await this.linkedInAdsService.getAdAccounts(
      ctx.accessToken,
    );

    return accounts.map((account) => ({
      ...account,
      platform: this.platform,
      // LinkedIn accounts have no timezone: budgets and reports run on UTC days.
      timezone: 'UTC',
    }));
  }

  async listCampaigns(ctx: AdsAdapterContext): Promise<UnifiedCampaign[]> {
    const groups = await this.linkedInAdsService.listCampaignGroups(
      ctx.accessToken,
      ctx.adAccountId,
    );
    return groups.map((group) => this.toUnifiedCampaign(group));
  }

  async listAdSets(
    ctx: AdsAdapterContext,
    campaignId: string,
  ): Promise<UnifiedAdSet[]> {
    const campaigns = await this.linkedInAdsService.listCampaigns(
      ctx.accessToken,
      ctx.adAccountId,
      campaignId,
    );
    return campaigns.map((campaign) => this.toUnifiedAdSet(campaign));
  }

  async listAds(
    ctx: AdsAdapterContext,
    adSetId?: string,
  ): Promise<UnifiedAd[]> {
    const creatives = await this.linkedInAdsService.listCreatives(
      ctx.accessToken,
      ctx.adAccountId,
      adSetId,
    );
    const detailed = await this.readCreatives(
      ctx,
      creatives.slice(0, MAX_PREVIEWS).map(({ id }) => id),
    );
    return creatives.map((creative) =>
      this.toUnifiedAd(creative, detailed.get(creative.id)),
    );
  }

  async listEntityResults(
    ctx: AdsAdapterContext,
    { level, parentId, ...params }: AdsEntityResultsParams,
  ): Promise<UnifiedEntityResults[]> {
    const range = resolveAdsInsightsDateRange(params, {
      defaultPreset: 'last_30d',
    });
    const rows = await this.linkedInAdsService.getReport(ctx.accessToken, {
      ...range,
      ...this.toReportScope(level, parentId),
      accountId: ctx.adAccountId,
    });

    return rows
      .filter((row) => row.impressions > 0 || row.spend > 0)
      .map((row) => ({
        entityId: row.entityId,
        insights: this.toUnifiedInsights(row, range),
      }));
  }

  async getCampaignInsights(
    ctx: AdsAdapterContext,
    campaignId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    return this.readInsights(ctx, params, {
      campaignGroupId: campaignId,
      pivot: 'CAMPAIGN_GROUP',
    });
  }

  async getAdSetInsights(
    ctx: AdsAdapterContext,
    adSetId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    return this.readInsights(ctx, params, {
      campaignId: adSetId,
      pivot: 'CAMPAIGN',
    });
  }

  async getAdInsights(
    ctx: AdsAdapterContext,
    adId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    return this.readInsights(ctx, params, {
      creativeId: adId,
      pivot: 'CREATIVE',
    });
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
    const results = await this.listEntityResults(ctx, {
      datePreset: params?.datePreset,
      level: 'ad',
    });
    const top = results
      .map(({ entityId, insights }) => ({
        id: entityId,
        insights,
        metric,
        value: this.readMetric(insights, metric),
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, params?.limit || 10);
    const creatives = await this.readCreatives(
      ctx,
      top.map(({ id }) => id),
    );

    return top.map((performer) => ({
      ...performer,
      name: this.toAdName(performer.id, creatives.get(performer.id)),
    }));
  }

  async createCampaign(): Promise<UnifiedCampaign> {
    return this.refuseWrite();
  }

  async updateCampaign(): Promise<UnifiedCampaign> {
    return this.refuseWrite();
  }

  async createAdSet(): Promise<UnifiedAdSet> {
    return this.refuseWrite();
  }

  async createAd(): Promise<UnifiedAd> {
    return this.refuseWrite();
  }

  private refuseWrite(): never {
    throw new BadRequestException({
      detail: 'LinkedIn Ads accounts are read-only in Genfeed.',
      title: 'Unsupported LinkedIn Ads operation',
    });
  }

  private toReportScope(
    level: AdsEntityResultsParams['level'],
    parentId: string | undefined,
  ): Pick<LinkedInAdsReportQuery, 'campaignGroupId' | 'campaignId' | 'pivot'> {
    switch (level) {
      case 'campaign':
        return { pivot: 'CAMPAIGN_GROUP' };
      case 'adset':
        return { campaignGroupId: parentId, pivot: 'CAMPAIGN' };
      case 'ad':
        return { campaignId: parentId, pivot: 'CREATIVE' };
    }
  }

  private async readInsights(
    ctx: AdsAdapterContext,
    params: AdsInsightsParams | undefined,
    scope: Pick<
      LinkedInAdsReportQuery,
      'campaignGroupId' | 'campaignId' | 'creativeId' | 'pivot'
    >,
  ): Promise<UnifiedInsights> {
    const range = resolveAdsInsightsDateRange(params, {
      defaultPreset: 'last_30d',
    });
    const [row] = await this.linkedInAdsService.getReport(ctx.accessToken, {
      ...range,
      ...scope,
      accountId: ctx.adAccountId,
    });
    return row
      ? this.toUnifiedInsights(row, range)
      : emptyUnifiedInsights(this.platform);
  }

  /** Previews are an extra: when LinkedIn refuses them, the ads still list. */
  private async readCreatives(
    ctx: AdsAdapterContext,
    ids: string[],
  ): Promise<Map<string, LinkedInAdsCreative>> {
    const creatives = new Map<string, LinkedInAdsCreative>();

    for (let start = 0; start < ids.length; start += PREVIEW_BATCH_SIZE) {
      const settled = await Promise.allSettled(
        ids
          .slice(start, start + PREVIEW_BATCH_SIZE)
          .map((id) =>
            this.linkedInAdsService.getCreative(
              ctx.accessToken,
              ctx.adAccountId,
              id,
            ),
          ),
      );
      const read = settled.filter((result) => result.status === 'fulfilled');
      for (const { value } of read) {
        creatives.set(value.id, value);
      }
      if (read.length === 0) {
        this.logger.warn('LinkedInAdsAdapter: ad previews are unavailable');
        break;
      }
    }

    return creatives;
  }

  private toUnifiedCampaign(group: LinkedInAdsCampaignGroup): UnifiedCampaign {
    return {
      dailyBudget: group.dailyBudget,
      endDate: group.endDate,
      id: group.id,
      lifetimeBudget: group.totalBudget,
      name: group.name,
      objective: group.objective ?? '',
      platform: this.platform,
      startDate: group.startDate,
      status: group.status,
    };
  }

  private toUnifiedAdSet(campaign: LinkedInAdsCampaign): UnifiedAdSet {
    return {
      campaignId: campaign.campaignGroupId,
      dailyBudget: campaign.dailyBudget,
      endDate: campaign.endDate,
      id: campaign.id,
      lifetimeBudget: campaign.totalBudget,
      name: campaign.name,
      optimizationGoal: campaign.optimizationTarget,
      platform: this.platform,
      startDate: campaign.startDate,
      status: campaign.status,
      targeting: campaign.targeting,
    };
  }

  private toUnifiedAd(
    listed: LinkedInAdsCreative,
    detailed: LinkedInAdsCreative | undefined,
  ): UnifiedAd {
    const preview = detailed?.preview ?? listed.preview;

    return {
      adSetId: listed.campaignId,
      creative: preview && {
        body: preview.body,
        imageUrl: preview.imageUrl,
        linkUrl: preview.landingPage,
        title: preview.headline,
      },
      id: listed.id,
      name: this.toAdName(listed.id, detailed ?? listed),
      platform: this.platform,
      status: listed.status,
    };
  }

  private toAdName(
    id: string,
    creative: LinkedInAdsCreative | undefined,
  ): string {
    return creative?.name || creative?.preview?.headline || id;
  }

  private toUnifiedInsights(
    row: LinkedInAdsReportRow,
    range: AdsInsightsDateRange,
  ): UnifiedInsights {
    const { clicks, conversions, conversionValue, impressions, spend } = row;

    return {
      clicks,
      conversions,
      cpa: conversions ? spend / conversions : undefined,
      cpc: clicks > 0 ? spend / clicks : 0,
      cpm: impressions > 0 ? (spend / impressions) * 1000 : 0,
      ctr: impressions > 0 ? (clicks / impressions) * 100 : 0,
      dateStart: range.startDate,
      dateStop: range.endDate,
      impressions,
      platform: this.platform,
      revenue: conversionValue,
      roas: conversionValue && spend > 0 ? conversionValue / spend : undefined,
      spend,
    };
  }

  private readMetric(insights: UnifiedInsights, metric: string): number {
    const values: Record<string, number | undefined> = {
      clicks: insights.clicks,
      conversions: insights.conversions,
      cpc: insights.cpc,
      cpm: insights.cpm,
      ctr: insights.ctr,
      impressions: insights.impressions,
      roas: insights.roas,
      spend: insights.spend,
    };
    return values[metric] ?? 0;
  }
}
