import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  INVALID_CAMPAIGN_STATUS_MESSAGE,
  isAcceptedCampaignStatus,
  UNIFIED_PAUSED_CAMPAIGN_STATUS,
} from '@api/services/ads-gateway/ads-campaign-status.util';
import {
  type AdsInsightsDateRange,
  emptyUnifiedInsights,
  resolveAdsInsightsDateRange,
} from '@api/services/ads-gateway/ads-insights-range.util';
import type {
  LinkedInAdsBudget,
  LinkedInAdsCampaign,
  LinkedInAdsCampaignDraft,
  LinkedInAdsCampaignGroup,
  LinkedInAdsCampaignGroupChanges,
  LinkedInAdsCreative,
  LinkedInAdsReportQuery,
  LinkedInAdsReportRow,
} from '@api/services/integrations/linkedin-ads/interfaces/linkedin-ads.interface';
import { LinkedInAdsService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads.service';
import { readLinkedInAdsTargetingLocale } from '@api/services/integrations/linkedin-ads/services/linkedin-ads-targeting.util';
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
import { BadRequestException, HttpStatus, Injectable } from '@nestjs/common';
import { isAxiosError } from 'axios';

/** LinkedIn serves previews one creative at a time, so both are bounded. */
const PREVIEW_BATCH_SIZE = 5;
const MAX_PREVIEWS = 100;

const ACTIVE_STATUS = 'ACTIVE';
const DRAFT_STATUS = 'DRAFT';
const REFUSED_EDIT_STATUSES: readonly number[] = [
  HttpStatus.BAD_REQUEST,
  HttpStatus.UNPROCESSABLE_ENTITY,
];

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

  async listAdsByIds(
    ctx: AdsAdapterContext,
    adIds: string[],
  ): Promise<UnifiedAd[]> {
    const creatives = await this.readCreatives(ctx, adIds);
    return [...creatives.values()].map((creative) =>
      this.toUnifiedAd(creative, creative),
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

  async listDailyResults(
    ctx: AdsAdapterContext,
    params: AdsInsightsParams,
  ): Promise<UnifiedInsights[]> {
    const rows = await this.linkedInAdsService.getReport(ctx.accessToken, {
      ...resolveAdsInsightsDateRange(params, { defaultPreset: 'last_30d' }),
      accountId: ctx.adAccountId,
      isDaily: true,
      pivot: 'ACCOUNT',
    });

    return rows
      .flatMap((row) =>
        row.date && (row.impressions > 0 || row.spend > 0)
          ? [
              this.toUnifiedInsights(row, {
                endDate: row.date,
                startDate: row.date,
              }),
            ]
          : [],
      )
      .sort((a, b) => a.dateStart.localeCompare(b.dateStart));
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

  async createCampaign(
    ctx: AdsAdapterContext,
    input: CreateCampaignInput,
  ): Promise<UnifiedCampaign> {
    this.assertPausedOnlyStatus(input.status);
    if (input.dailyBudget !== undefined || input.lifetimeBudget !== undefined) {
      throw this.unsupported(
        'Set the budget on the LinkedIn ad set, not on the campaign.',
      );
    }

    const startAt = Date.now();
    const id = await this.linkedInAdsService.createCampaignGroupDraft(
      ctx.accessToken,
      ctx.adAccountId,
      { name: input.name, objective: input.objective, startAt },
    );

    return this.toUnifiedCampaign({
      id,
      name: input.name,
      objective: input.objective,
      startDate: new Date(startAt).toISOString(),
      status: DRAFT_STATUS,
    });
  }

  /**
   * A draft stays a draft: LinkedIn only lets a live campaign group be paused,
   * and nothing here can turn one on.
   */
  async updateCampaign(
    ctx: AdsAdapterContext,
    campaignId: string,
    input: UpdateCampaignInput,
  ): Promise<UnifiedCampaign> {
    this.assertPausedOnlyStatus(input.status);
    const group = await this.getCampaignGroup(ctx, campaignId);
    const status =
      input.status !== undefined && group.status === ACTIVE_STATUS
        ? UNIFIED_PAUSED_CAMPAIGN_STATUS
        : undefined;
    const changes: LinkedInAdsCampaignGroupChanges = {
      budget: await this.resolveGroupBudget(ctx, group, input),
      name: input.name,
      status,
    };

    if (Object.values(changes).some((value) => value !== undefined)) {
      try {
        await this.linkedInAdsService.updateCampaignGroup(
          ctx.accessToken,
          ctx.adAccountId,
          campaignId,
          changes,
        );
      } catch (error: unknown) {
        throw this.toRefusal(error);
      }
    }

    return this.toUnifiedCampaign({
      ...group,
      ...(changes.budget
        ? { [changes.budget.type]: changes.budget.amount }
        : {}),
      name: changes.name ?? group.name,
      status: changes.status ?? group.status,
    });
  }

  async createAdSet(
    ctx: AdsAdapterContext,
    input: CreateAdSetInput,
  ): Promise<UnifiedAdSet> {
    if (input.optimizationGoal || input.billingEvent) {
      throw this.unsupported(
        'Set bidding and optimization for LinkedIn in Campaign Manager.',
      );
    }
    const budget = this.readBudget(input);
    if (!budget) {
      throw this.unsupported(
        'A LinkedIn ad set needs a daily or a lifetime budget.',
      );
    }
    const schedule = this.readSchedule(input);
    if (budget.type === 'totalBudget' && schedule.endAt === undefined) {
      throw this.unsupported(
        'A LinkedIn ad set with a lifetime budget needs an end time.',
      );
    }
    const locale = readLinkedInAdsTargetingLocale(input.targeting);
    const group = await this.getCampaignGroup(ctx, input.campaignId);
    if (!group.objective) {
      throw this.unsupported(
        'This LinkedIn campaign has no objective. Create the ad set in Campaign Manager.',
      );
    }

    const currency = await this.getAccountCurrency(ctx);
    const id = await this.linkedInAdsService.createCampaignDraft(
      ctx.accessToken,
      ctx.adAccountId,
      {
        ...schedule,
        budget: { ...budget, currency },
        campaignGroupId: group.id,
        locale,
        name: input.name,
        objective: group.objective,
        targeting: input.targeting,
      },
    );

    return this.toUnifiedAdSet({
      [budget.type]: budget.amount,
      campaignGroupId: group.id,
      endDate:
        schedule.endAt === undefined
          ? undefined
          : new Date(schedule.endAt).toISOString(),
      id,
      name: input.name,
      startDate: new Date(schedule.startAt).toISOString(),
      status: DRAFT_STATUS,
      targeting: input.targeting,
    });
  }

  /** Text ads only: LinkedIn's other formats promote a Company Page post. */
  async createAd(
    ctx: AdsAdapterContext,
    input: CreateAdInput,
  ): Promise<UnifiedAd> {
    const { body, callToAction, imageHash, linkUrl, title, videoId } =
      input.creative;
    if (callToAction || imageHash || videoId) {
      throw this.unsupported(
        'LinkedIn ads made here are text ads, without an image, a video or a button.',
      );
    }
    if (!title || !body || !linkUrl) {
      throw this.unsupported(
        'A LinkedIn text ad needs a title, a body and a link.',
      );
    }

    const id = await this.linkedInAdsService.createTextAdDraft(
      ctx.accessToken,
      ctx.adAccountId,
      {
        campaignId: input.adSetId,
        description: body,
        headline: title,
        landingPage: linkUrl,
        name: input.name,
      },
    );

    return {
      adSetId: input.adSetId,
      creative: { body, linkUrl, title },
      id,
      name: input.name,
      platform: this.platform,
      status: DRAFT_STATUS,
    };
  }

  private assertPausedOnlyStatus(status: unknown): void {
    if (!isAcceptedCampaignStatus(status)) {
      throw new BadRequestException(INVALID_CAMPAIGN_STATUS_MESSAGE);
    }
  }

  /** LinkedIn decides which edits a campaign allows, so its reason is shown. */
  private toRefusal(error: unknown): unknown {
    if (
      !isAxiosError<{ message?: unknown }>(error) ||
      !REFUSED_EDIT_STATUSES.includes(error.response?.status ?? 0)
    ) {
      return error;
    }
    const reason = error.response?.data?.message;
    return new BadRequestException({
      detail:
        typeof reason === 'string' && reason
          ? `LinkedIn refused this change: ${reason}`
          : 'LinkedIn refused this change.',
      title: 'LinkedIn Ads refused the change',
    });
  }

  private unsupported(detail: string): BadRequestException {
    return new BadRequestException({
      detail,
      title: 'Unsupported LinkedIn Ads operation',
    });
  }

  private async getCampaignGroup(
    ctx: AdsAdapterContext,
    campaignId: string,
  ): Promise<LinkedInAdsCampaignGroup> {
    const groups = await this.linkedInAdsService.listCampaignGroups(
      ctx.accessToken,
      ctx.adAccountId,
    );
    const group = groups.find(({ id }) => id === campaignId);
    if (!group) {
      throw new NotFoundException('LinkedIn campaign', campaignId);
    }
    return group;
  }

  private async getAccountCurrency(ctx: AdsAdapterContext): Promise<string> {
    const accounts = await this.linkedInAdsService.getAdAccounts(
      ctx.accessToken,
    );
    const account = accounts.find(({ id }) => id === ctx.adAccountId);
    if (!account?.currency) {
      throw new NotFoundException('LinkedIn ad account', ctx.adAccountId);
    }
    return account.currency;
  }

  private readBudget({
    dailyBudget,
    lifetimeBudget,
  }: Pick<CreateAdSetInput, 'dailyBudget' | 'lifetimeBudget'>):
    | Omit<LinkedInAdsBudget, 'currency'>
    | undefined {
    if (dailyBudget !== undefined && lifetimeBudget !== undefined) {
      throw this.unsupported(
        'Choose a daily or a lifetime budget for LinkedIn, not both.',
      );
    }
    const amount = dailyBudget ?? lifetimeBudget;
    if (amount === undefined) {
      return undefined;
    }
    if (!(amount > 0)) {
      throw this.unsupported('A LinkedIn budget must be more than zero.');
    }
    return {
      amount,
      type: dailyBudget === undefined ? 'totalBudget' : 'dailyBudget',
    };
  }

  private async resolveGroupBudget(
    ctx: AdsAdapterContext,
    group: LinkedInAdsCampaignGroup,
    input: UpdateCampaignInput,
  ): Promise<LinkedInAdsBudget | undefined> {
    const budget = this.readBudget(input);
    if (!budget) {
      return undefined;
    }
    if (group[budget.type] === undefined) {
      throw this.unsupported(
        'This LinkedIn campaign has no budget of that type to change.',
      );
    }
    return { ...budget, currency: await this.getAccountCurrency(ctx) };
  }

  private readSchedule({
    endTime,
    startTime,
  }: Pick<CreateAdSetInput, 'endTime' | 'startTime'>): Pick<
    LinkedInAdsCampaignDraft,
    'endAt' | 'startAt'
  > {
    const startAt = startTime ? Date.parse(startTime) : Date.now();
    const endAt = endTime ? Date.parse(endTime) : undefined;
    if (Number.isNaN(startAt) || (endAt !== undefined && !(endAt > startAt))) {
      throw this.unsupported(
        'A LinkedIn ad set needs valid times, with the end after the start.',
      );
    }
    return { endAt, startAt };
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
