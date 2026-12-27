import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  INVALID_CAMPAIGN_STATUS_MESSAGE,
  isAcceptedCampaignStatus,
  resolveProviderCampaignStatus,
  resolveProviderPausedStatus,
} from '@api/services/ads-gateway/ads-campaign-status.util';
import {
  type AdsInsightsDateRange,
  emptyUnifiedInsights,
  resolveAdsInsightsDateRange,
} from '@api/services/ads-gateway/ads-insights-range.util';
import type {
  TikTokAd,
  TikTokInsightsData,
  TikTokReportLevel,
} from '@api/services/integrations/tiktok-ads/interfaces/tiktok-ads.interface';
import { TikTokAdsService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads.service';
import { TikTokAdsOAuthService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads-oauth.service';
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
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const TIKTOK_ID = /^\d+$/;

/** TikTok sends budgets in the account's currency, and 0 for no budget. */
function readBudget(
  mode: string,
  budget: number,
): { dailyBudget?: number; lifetimeBudget?: number } {
  if (!(budget > 0)) return {};
  if (mode === 'BUDGET_MODE_TOTAL') return { lifetimeBudget: budget };
  if (mode === 'BUDGET_MODE_DAY' || mode === 'BUDGET_MODE_DYNAMIC_DAILY_BUDGET')
    return { dailyBudget: budget };
  return {};
}

/** TikTok sends UTC times as `YYYY-MM-DD HH:MM:SS`. */
function readUtcTime(time?: string): string | undefined {
  return time ? `${time.replace(' ', 'T')}Z` : undefined;
}

function writeUtcTime(time: string): string {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(`"${time}" is not a valid time.`);
  }
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

/** A TikTok item has one budget: an amount per day or one for its lifetime. */
function resolveBudget(input: {
  dailyBudget?: number;
  lifetimeBudget?: number;
}): { budget: number; budgetMode: string } | undefined {
  const { dailyBudget, lifetimeBudget } = input;
  if (dailyBudget !== undefined && lifetimeBudget !== undefined) {
    throw new BadRequestException(
      'Set a daily budget or a lifetime budget, not both.',
    );
  }

  const budget = dailyBudget ?? lifetimeBudget;
  if (budget === undefined) return undefined;
  if (!(budget > 0)) {
    throw new BadRequestException('A TikTok budget must be more than 0.');
  }
  return {
    budget,
    budgetMode:
      dailyBudget === undefined ? 'BUDGET_MODE_TOTAL' : 'BUDGET_MODE_DAY',
  };
}

function readParentId(parentId?: string): string {
  if (!parentId || !TIKTOK_ID.test(parentId))
    throw new BadRequestException('Invalid TikTok Ads parent ID.');
  return parentId;
}

function groupByEntity(
  rows: TikTokInsightsData[],
): Map<string, TikTokInsightsData[]> {
  const groups = new Map<string, TikTokInsightsData[]>();
  for (const row of rows) {
    const group = groups.get(row.entityId);
    if (group) group.push(row);
    else groups.set(row.entityId, [row]);
  }
  return groups;
}

@Traced()
@Injectable()
export class TikTokAdsAdapter implements IAdsAdapter {
  readonly platform = AdsPlatform.TIKTOK;

  constructor(
    private readonly tiktokAdsService: TikTokAdsService,
    private readonly tiktokAdsOAuthService: TikTokAdsOAuthService,
  ) {}

  async getAdAccounts(ctx: AdsAdapterContext): Promise<UnifiedAdAccount[]> {
    const accounts = await this.tiktokAdsService.getAdAccounts(
      ctx.accessToken,
      await this.tiktokAdsOAuthService.listAuthorizedAdvertiserIds(
        ctx.accessToken,
      ),
    );

    return accounts.map((a) => ({
      currency: a.currency,
      id: a.advertiserId,
      name: a.advertiserName,
      platform: this.platform,
      status: a.status,
      timezone: a.timezone,
    }));
  }

  async listCampaigns(ctx: AdsAdapterContext): Promise<UnifiedCampaign[]> {
    const campaigns = await this.tiktokAdsService.listCampaigns(
      ctx.accessToken,
      ctx.adAccountId,
    );

    return campaigns.map((c) => ({
      ...readBudget(c.budgetMode, c.budget),
      id: c.campaignId,
      name: c.campaignName,
      objective: c.objective,
      platform: this.platform,
      status: c.status,
    }));
  }

  async listEntityResults(
    ctx: AdsAdapterContext,
    params: AdsEntityResultsParams,
  ): Promise<UnifiedEntityResults[]> {
    const { level, parentId } = params;
    const dateRange = resolveAdsInsightsDateRange(params, {
      defaultPreset: 'last_30d',
    });

    const rows = await this.tiktokAdsService.getEntityReport(
      ctx.accessToken,
      ctx.adAccountId,
      level === 'campaign' || (level === 'ad' && parentId === undefined)
        ? { ...dateRange, level }
        : {
            ...dateRange,
            filter: {
              field: level === 'adset' ? 'campaign_ids' : 'adgroup_ids',
              id: readParentId(parentId),
            },
            level: level === 'adset' ? 'adgroup' : 'ad',
          },
    );

    return [...groupByEntity(rows)]
      .map(([entityId, entityRows]) => ({
        entityId,
        insights: this.aggregateInsights(entityRows, dateRange),
      }))
      .filter(({ insights }) => insights.impressions > 0 || insights.spend > 0);
  }

  async listDailyResults(
    ctx: AdsAdapterContext,
    params: AdsInsightsParams,
  ): Promise<UnifiedInsights[]> {
    const rows = await this.tiktokAdsService.getDailyReport(
      ctx.accessToken,
      ctx.adAccountId,
      resolveAdsInsightsDateRange(params, { defaultPreset: 'last_30d' }),
    );
    return rows
      .filter((row) => row.impressions > 0 || row.spend > 0)
      .map((row) => {
        // TikTok writes a day as "2026-03-01 00:00:00".
        const day = row.statTimeDay.slice(0, 10);
        return this.aggregateInsights([row], { endDate: day, startDate: day });
      })
      .sort((a, b) => a.dateStart.localeCompare(b.dateStart));
  }

  async getCampaignInsights(
    ctx: AdsAdapterContext,
    campaignId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    return this.getEntityInsights(ctx, 'campaign', campaignId, params);
  }

  async getAdSetInsights(
    ctx: AdsAdapterContext,
    adSetId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    return this.getEntityInsights(ctx, 'adgroup', adSetId, params);
  }

  async getAdInsights(
    ctx: AdsAdapterContext,
    adId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    return this.getEntityInsights(ctx, 'ad', adId, params);
  }

  async createCampaign(
    ctx: AdsAdapterContext,
    input: CreateCampaignInput,
  ): Promise<UnifiedCampaign> {
    this.assertPausedOnlyStatus(input.status);

    const campaignId = await this.tiktokAdsService.createCampaign(
      ctx.accessToken,
      ctx.adAccountId,
      {
        ...(resolveBudget(input) ?? { budgetMode: 'BUDGET_MODE_INFINITE' }),
        campaignName: input.name,
        objectiveType: input.objective,
      },
    );

    return {
      dailyBudget: input.dailyBudget,
      id: campaignId,
      lifetimeBudget: input.lifetimeBudget,
      name: input.name,
      objective: input.objective,
      platform: this.platform,
      status: resolveProviderPausedStatus(this.platform),
    };
  }

  async updateCampaign(
    ctx: AdsAdapterContext,
    campaignId: string,
    input: UpdateCampaignInput,
  ): Promise<UnifiedCampaign> {
    this.assertPausedOnlyStatus(input.status);
    if (input.dailyBudget !== undefined && input.lifetimeBudget !== undefined) {
      throw new BadRequestException(
        'A TikTok campaign has either a daily or a lifetime budget, not both. Nothing was changed.',
      );
    }

    const providerStatus = resolveProviderCampaignStatus(
      this.platform,
      input.status,
    );

    const budget = resolveBudget(input)?.budget;
    if (budget !== undefined) {
      await this.assertBudgetType(ctx, campaignId, input);
    }

    // The status has its own endpoint. Pausing comes first, so a later failure
    // leaves the campaign paused.
    if (providerStatus) {
      await this.tiktokAdsService.pauseCampaign(
        ctx.accessToken,
        ctx.adAccountId,
        campaignId,
      );
    }
    if (input.name || budget !== undefined) {
      await this.tiktokAdsService.updateCampaign(
        ctx.accessToken,
        ctx.adAccountId,
        campaignId,
        { budget, campaignName: input.name },
      );
    }

    return {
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

  /**
   * TikTok's update takes an amount without its type, so a daily amount sent to
   * a campaign with a lifetime budget would replace the lifetime amount.
   */
  private async assertBudgetType(
    ctx: AdsAdapterContext,
    campaignId: string,
    input: UpdateCampaignInput,
  ): Promise<void> {
    const [campaign] = await this.tiktokAdsService.listCampaigns(
      ctx.accessToken,
      ctx.adAccountId,
      { campaignId },
    );
    if (!campaign) throw new NotFoundException('TikTok campaign', campaignId);

    const current = readBudget(campaign.budgetMode, campaign.budget);
    const type = input.dailyBudget === undefined ? 'lifetime' : 'daily';
    if (current[`${type}Budget`] === undefined) {
      throw new BadRequestException(
        `This TikTok campaign has no ${type} budget, and its budget type cannot be changed here.`,
      );
    }
  }

  async listAdSets(
    ctx: AdsAdapterContext,
    campaignId: string,
  ): Promise<UnifiedAdSet[]> {
    const adGroups = await this.tiktokAdsService.listAdGroups(
      ctx.accessToken,
      ctx.adAccountId,
      campaignId,
    );

    return adGroups.map((ag) => ({
      ...readBudget(ag.budget_mode, ag.budget),
      campaignId: ag.campaign_id,
      endDate:
        ag.schedule_type === 'SCHEDULE_START_END'
          ? readUtcTime(ag.schedule_end_time)
          : undefined,
      id: ag.adgroup_id,
      name: ag.adgroup_name,
      optimizationGoal: ag.optimization_goal,
      platform: this.platform,
      startDate: readUtcTime(ag.schedule_start_time),
      status: ag.operation_status,
    }));
  }

  async createAdSet(
    ctx: AdsAdapterContext,
    input: CreateAdSetInput,
  ): Promise<UnifiedAdSet> {
    const budget = resolveBudget(input);
    if (!budget) {
      throw new BadRequestException('A TikTok ad group needs a budget.');
    }
    if (input.lifetimeBudget !== undefined && !input.endTime) {
      throw new BadRequestException(
        'A TikTok ad group with a lifetime budget needs an end time.',
      );
    }

    const id = await this.tiktokAdsService.createAdGroup(
      ctx.accessToken,
      ctx.adAccountId,
      {
        ...budget,
        adgroupName: input.name,
        billingEvent: input.billingEvent || 'CPC',
        campaignId: input.campaignId,
        optimizationGoal: input.optimizationGoal || 'CLICK',
        scheduleEndTime: input.endTime && writeUtcTime(input.endTime),
        scheduleStartTime: writeUtcTime(
          input.startTime ?? new Date().toISOString(),
        ),
        targeting: input.targeting,
      },
    );

    return {
      campaignId: input.campaignId,
      dailyBudget: input.dailyBudget,
      id,
      lifetimeBudget: input.lifetimeBudget,
      name: input.name,
      optimizationGoal: input.optimizationGoal,
      platform: this.platform,
      status: resolveProviderPausedStatus(this.platform),
      targeting: input.targeting,
    };
  }

  async listAds(
    ctx: AdsAdapterContext,
    adSetId?: string,
  ): Promise<UnifiedAd[]> {
    const ads = await this.tiktokAdsService.listAds(
      ctx.accessToken,
      ctx.adAccountId,
      { adGroupId: adSetId },
    );

    return ads.map((ad) => this.toUnifiedAd(ad));
  }

  async listAdsByIds(
    ctx: AdsAdapterContext,
    adIds: string[],
  ): Promise<UnifiedAd[]> {
    const ads = await this.tiktokAdsService.listAds(
      ctx.accessToken,
      ctx.adAccountId,
      { adIds },
    );
    return ads.map((ad) => this.toUnifiedAd(ad));
  }

  private toUnifiedAd(ad: TikTokAd): UnifiedAd {
    return {
      adSetId: ad.adGroupId,
      creative: {
        body: ad.text,
        callToAction: ad.callToAction,
        imageUrl: ad.imageUrl,
        linkUrl: ad.landingPageUrl,
        thumbnailUrl: ad.thumbnailUrl,
        videoId: ad.videoId,
      },
      id: ad.adId,
      name: ad.adName,
      platform: this.platform,
      status: ad.status,
    };
  }

  async createAd(
    ctx: AdsAdapterContext,
    input: CreateAdInput,
  ): Promise<UnifiedAd> {
    const id = await this.tiktokAdsService.createAd(
      ctx.accessToken,
      ctx.adAccountId,
      {
        adgroupId: input.adSetId,
        adName: input.name,
        adText: input.creative.body,
        callToAction: input.creative.callToAction,
        imageIds: input.creative.imageHash
          ? [input.creative.imageHash]
          : undefined,
        landingPageUrl: input.creative.linkUrl,
        videoId: input.creative.videoId,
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
      status: resolveProviderPausedStatus(this.platform),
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
    const dateRange = resolveAdsInsightsDateRange(
      { datePreset: params?.datePreset },
      { defaultPreset: 'last_30d' },
    );
    const metric = params?.metric || 'ctr';

    const rows = await this.tiktokAdsService.getEntityReport(
      ctx.accessToken,
      ctx.adAccountId,
      { ...dateRange, level: 'campaign' },
    );

    return [...groupByEntity(rows)]
      .map(([id, campaignRows]) => {
        const insights = this.aggregateInsights(campaignRows, dateRange);
        const metricMap: Record<string, number> = {
          clicks: insights.clicks,
          conversions: insights.conversions ?? 0,
          cpc: insights.cpc,
          cpm: insights.cpm,
          ctr: insights.ctr,
          impressions: insights.impressions,
          spend: insights.spend,
        };

        return {
          id,
          insights,
          metric,
          name: campaignRows[0].entityName,
          value: metricMap[metric] || 0,
        };
      })
      .sort((a, b) => b.value - a.value)
      .slice(0, params?.limit || 10);
  }

  private async getEntityInsights(
    ctx: AdsAdapterContext,
    level: TikTokReportLevel,
    id: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    const dateRange = resolveAdsInsightsDateRange(params, {
      defaultPreset: 'last_30d',
    });

    const rows = await this.tiktokAdsService.getEntityReport(
      ctx.accessToken,
      ctx.adAccountId,
      { ...dateRange, filter: { field: `${level}_ids`, id }, level },
    );

    return this.aggregateInsights(rows, dateRange);
  }

  /**
   * A long date range comes back as several rows. Ratio metrics are recomputed
   * from the totals rather than averaged, which would weight every row equally
   * regardless of volume.
   */
  private aggregateInsights(
    rows: TikTokInsightsData[],
    dateRange: AdsInsightsDateRange,
  ): UnifiedInsights {
    if (rows.length === 0) {
      return emptyUnifiedInsights(this.platform);
    }

    let totalSpend = 0;
    let totalImpressions = 0;
    let totalClicks = 0;
    let totalConversions = 0;

    for (const row of rows) {
      totalSpend += row.spend;
      totalImpressions += row.impressions;
      totalClicks += row.clicks;
      totalConversions += row.conversions;
    }

    return {
      clicks: totalClicks,
      conversions: totalConversions || undefined,
      cpa: totalConversions > 0 ? totalSpend / totalConversions : undefined,
      cpc: totalClicks > 0 ? totalSpend / totalClicks : 0,
      cpm: totalImpressions > 0 ? (totalSpend / totalImpressions) * 1000 : 0,
      ctr: totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0,
      dateStart: dateRange.startDate,
      dateStop: dateRange.endDate,
      impressions: totalImpressions,
      platform: this.platform,
      spend: totalSpend,
    };
  }
}
