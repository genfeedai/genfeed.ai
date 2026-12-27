import {
  INVALID_CAMPAIGN_STATUS_MESSAGE,
  isAcceptedCampaignStatus,
  resolveProviderCampaignStatus,
  resolveProviderPausedStatus,
} from '@api/services/ads-gateway/ads-campaign-status.util';
import {
  type AdsInsightsDateRange,
  emptyUnifiedInsights,
  formatAdsInsightsDate,
  resolveAdsInsightsDateRange,
} from '@api/services/ads-gateway/ads-insights-range.util';
import type {
  XAdsCampaign,
  XAdsEntityStatus,
  XAdsInsightsRow,
  XAdsLineItem,
  XAdsPromotedTweet,
  XAdsRequestCredentials,
  XAdsTweet,
} from '@api/services/integrations/x-ads/interfaces/x-ads.interface';
import { XAdsService } from '@api/services/integrations/x-ads/services/x-ads.service';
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

const X_ADS_ENTITY_STATUSES: readonly XAdsEntityStatus[] = [
  'ACTIVE',
  'PAUSED',
  'DRAFT',
];
const X_ADS_OBJECTIVES = [
  'APP_ENGAGEMENTS',
  'APP_INSTALLS',
  'REACH',
  'FOLLOWERS',
  'ENGAGEMENTS',
  'VIDEO_VIEWS',
  'PREROLL_VIEWS',
  'WEBSITE_CLICKS',
] as const;
type XAdsObjective = (typeof X_ADS_OBJECTIVES)[number];

function isXAdsEntityStatus(value: string): value is XAdsEntityStatus {
  return (X_ADS_ENTITY_STATUSES as readonly string[]).includes(value);
}

function isXAdsObjective(value: string): value is XAdsObjective {
  return (X_ADS_OBJECTIVES as readonly string[]).includes(value);
}

/**
 * Gateway date ranges are inclusive, while X reporting ends are exclusive.
 * Clamp the shared `today` preset's reversed range locally so other adapters
 * retain their existing date semantics.
 */
function resolveXAdsInsightsRanges(dateRange: AdsInsightsDateRange): {
  inclusive: AdsInsightsDateRange;
  reporting: AdsInsightsDateRange;
} {
  const inclusiveEndDate =
    Date.parse(dateRange.endDate) < Date.parse(dateRange.startDate)
      ? dateRange.startDate
      : dateRange.endDate;
  const exclusiveEnd = new Date(inclusiveEndDate);
  exclusiveEnd.setUTCDate(exclusiveEnd.getUTCDate() + 1);
  const inclusive = { ...dateRange, endDate: inclusiveEndDate };

  return {
    inclusive,
    reporting: {
      ...inclusive,
      endDate: formatAdsInsightsDate(exclusiveEnd),
    },
  };
}

/**
 * X Ads maps its `campaign` / `line_item` / `promoted_tweet` hierarchy onto
 * the unified `campaign` / `ad set` / `ad` hierarchy: a line item is the
 * unified ad set, a promoted tweet is the unified ad.
 *
 * X Ads campaigns and line items always launch `PAUSED` regardless of caller
 * intent — this adapter is the paused-campaign-draft entry point for the
 * approved-paid-remix flow (#3394), not a live-spend path.
 */
@Traced()
@Injectable()
export class XAdsAdapter implements IAdsAdapter {
  readonly platform = AdsPlatform.X;

  constructor(
    private readonly xAdsService: XAdsService,
    private readonly logger: LoggerService,
  ) {}

  async getAdAccounts(ctx: AdsAdapterContext): Promise<UnifiedAdAccount[]> {
    const credentials = this.getCredentials(ctx);
    const accounts = await this.xAdsService.getAdAccounts(credentials);

    return Promise.all(
      accounts.map(async (a) => ({
        currency: await this.readAccountCurrency(credentials, a.id),
        id: a.id,
        name: a.name,
        platform: this.platform,
        status: a.approvalStatus,
        timezone: a.timezone,
      })),
    );
  }

  async listCampaigns(ctx: AdsAdapterContext): Promise<UnifiedCampaign[]> {
    const campaigns = await this.xAdsService.listCampaigns(
      this.getCredentials(ctx),
      ctx.adAccountId,
    );

    return campaigns.map((c) => this.toUnifiedCampaign(c));
  }

  async listEntityResults(
    ctx: AdsAdapterContext,
    { level, parentId, ...params }: AdsEntityResultsParams,
  ): Promise<UnifiedEntityResults[]> {
    const dateRanges = resolveXAdsInsightsRanges(
      resolveAdsInsightsDateRange(params, {
        defaultPreset: 'last_30d',
      }),
    );
    const rows = await this.readActiveEntityStats(
      ctx,
      level,
      parentId,
      dateRanges.reporting,
    );

    return rows
      .filter(
        ({ metrics }) => metrics.impressions > 0 || metrics.billedCharge > 0,
      )
      .map((row) => ({
        entityId: row.id,
        insights: this.toUnifiedInsights(row, dateRanges.inclusive),
      }));
  }

  async getCampaignInsights(
    ctx: AdsAdapterContext,
    campaignId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    const dateRanges = resolveXAdsInsightsRanges(
      resolveAdsInsightsDateRange(params, {
        defaultPreset: 'last_30d',
      }),
    );

    const rows = await this.xAdsService.getCampaignStats(
      this.getCredentials(ctx),
      ctx.adAccountId,
      [campaignId],
      dateRanges.reporting,
    );

    return this.toUnifiedInsights(rows[0], dateRanges.inclusive);
  }

  async getAdSetInsights(
    ctx: AdsAdapterContext,
    adSetId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    const dateRanges = resolveXAdsInsightsRanges(
      resolveAdsInsightsDateRange(params, {
        defaultPreset: 'last_30d',
      }),
    );

    const rows = await this.xAdsService.getLineItemStats(
      this.getCredentials(ctx),
      ctx.adAccountId,
      [adSetId],
      dateRanges.reporting,
    );

    return this.toUnifiedInsights(rows[0], dateRanges.inclusive);
  }

  async getAdInsights(
    ctx: AdsAdapterContext,
    adId: string,
    params?: AdsInsightsParams,
  ): Promise<UnifiedInsights> {
    const dateRanges = resolveXAdsInsightsRanges(
      resolveAdsInsightsDateRange(params, {
        defaultPreset: 'last_30d',
      }),
    );

    const rows = await this.xAdsService.getPromotedTweetStats(
      this.getCredentials(ctx),
      ctx.adAccountId,
      [adId],
      dateRanges.reporting,
    );

    return this.toUnifiedInsights(rows[0], dateRanges.inclusive);
  }

  async createCampaign(
    ctx: AdsAdapterContext,
    input: CreateCampaignInput,
  ): Promise<UnifiedCampaign> {
    // Rejected before the funding-instrument lookup so an activating status
    // never reaches X's billing surface, not even as a read.
    this.assertPausedOnlyStatus(input.status);

    const fundingInstrumentId = await this.resolveFundingInstrumentId(ctx);

    if (!fundingInstrumentId) {
      throw new BadRequestException(
        'X Ads account has no funding instrument able to pay for a campaign.',
      );
    }

    const campaign = await this.xAdsService.createCampaign(
      this.getCredentials(ctx),
      ctx.adAccountId,
      {
        dailyBudgetAmountLocalMicro:
          input.dailyBudget !== undefined
            ? Math.round(input.dailyBudget * 1_000_000)
            : undefined,
        entityStatus: this.toEntityStatus(
          resolveProviderPausedStatus(this.platform),
        ),
        fundingInstrumentId,
        name: input.name,
        totalBudgetAmountLocalMicro:
          input.lifetimeBudget !== undefined
            ? Math.round(input.lifetimeBudget * 1_000_000)
            : undefined,
      },
    );

    return this.toUnifiedCampaign(campaign);
  }

  async updateCampaign(
    ctx: AdsAdapterContext,
    campaignId: string,
    input: UpdateCampaignInput,
  ): Promise<UnifiedCampaign> {
    this.assertPausedOnlyStatus(input.status);

    const providerStatus = resolveProviderCampaignStatus(
      this.platform,
      input.status,
    );

    const campaign = await this.xAdsService.updateCampaign(
      this.getCredentials(ctx),
      ctx.adAccountId,
      campaignId,
      {
        dailyBudgetAmountLocalMicro:
          input.dailyBudget !== undefined
            ? Math.round(input.dailyBudget * 1_000_000)
            : undefined,
        entityStatus: providerStatus
          ? this.toEntityStatus(providerStatus)
          : undefined,
        name: input.name,
        totalBudgetAmountLocalMicro:
          input.lifetimeBudget !== undefined
            ? Math.round(input.lifetimeBudget * 1_000_000)
            : undefined,
      },
    );

    return this.toUnifiedCampaign(campaign);
  }

  /**
   * Direct adapter callers bypass the gateway controller, so every write path
   * re-asserts the paused-only contract before touching the provider.
   */
  private assertPausedOnlyStatus(status: unknown): void {
    if (!isAcceptedCampaignStatus(status)) {
      throw new BadRequestException({
        detail: INVALID_CAMPAIGN_STATUS_MESSAGE,
        title: 'Unsupported campaign status',
      });
    }
  }

  /**
   * Narrows the shared paused value onto X's own entity-status union so the
   * provider payload stays typed without an assertion.
   */
  private toEntityStatus(status: string): XAdsEntityStatus {
    if (!isXAdsEntityStatus(status)) {
      throw new BadRequestException({
        detail: INVALID_CAMPAIGN_STATUS_MESSAGE,
        title: 'Unsupported campaign status',
      });
    }

    return status;
  }

  async listAdSets(
    ctx: AdsAdapterContext,
    campaignId: string,
  ): Promise<UnifiedAdSet[]> {
    const lineItems = await this.xAdsService.listLineItems(
      this.getCredentials(ctx),
      ctx.adAccountId,
      campaignId,
    );

    return lineItems.map((li) => this.toUnifiedAdSet(li));
  }

  async createAdSet(
    ctx: AdsAdapterContext,
    input: CreateAdSetInput,
  ): Promise<UnifiedAdSet> {
    if (Object.keys(input.targeting ?? {}).length > 0) {
      throw new BadRequestException({
        detail:
          'The unified targeting shape cannot be encoded by the X Ads line-item endpoint.',
        title: 'Unsupported X Ads targeting',
      });
    }

    const objective = input.optimizationGoal ?? 'ENGAGEMENTS';
    if (!isXAdsObjective(objective)) {
      throw new BadRequestException({
        detail: `Unsupported X Ads optimization goal: ${objective}`,
        title: 'Unsupported X Ads optimization goal',
      });
    }

    // Line items are the X Ads equivalent of ad sets. They always launch
    // PAUSED — CreateAdSetInput has no caller-supplied status to override.
    const lineItem = await this.xAdsService.createLineItem(
      this.getCredentials(ctx),
      ctx.adAccountId,
      {
        dailyBudgetAmountLocalMicro:
          input.dailyBudget !== undefined
            ? Math.round(input.dailyBudget * 1_000_000)
            : undefined,
        campaignId: input.campaignId,
        endTime: input.endTime,
        entityStatus: 'PAUSED',
        name: input.name,
        objective,
        placements: ['ALL_ON_TWITTER'],
        productType: 'PROMOTED_TWEETS',
        startTime: input.startTime,
        totalBudgetAmountLocalMicro:
          input.lifetimeBudget !== undefined
            ? Math.round(input.lifetimeBudget * 1_000_000)
            : undefined,
      },
    );

    return this.toUnifiedAdSet(lineItem);
  }

  async listAds(
    ctx: AdsAdapterContext,
    adSetId?: string,
  ): Promise<UnifiedAd[]> {
    return this.readAds(ctx, { lineItemId: adSetId });
  }

  async listAdsByIds(
    ctx: AdsAdapterContext,
    adIds: string[],
  ): Promise<UnifiedAd[]> {
    return this.readAds(ctx, { promotedTweetIds: adIds });
  }

  private async readAds(
    ctx: AdsAdapterContext,
    scope: { lineItemId?: string; promotedTweetIds?: string[] },
  ): Promise<UnifiedAd[]> {
    const credentials = this.getCredentials(ctx);
    const promotedTweets = await this.xAdsService.listPromotedTweets(
      credentials,
      ctx.adAccountId,
      scope,
    );
    const tweetsById = await this.readTweets(
      credentials,
      ctx.adAccountId,
      promotedTweets,
    );

    return promotedTweets.map((promotedTweet) =>
      this.toUnifiedAd(promotedTweet, tweetsById.get(promotedTweet.tweetId)),
    );
  }

  async createAd(
    _ctx: AdsAdapterContext,
    _input: CreateAdInput,
  ): Promise<UnifiedAd> {
    // X Ads promotes an existing tweet by id rather than accepting the
    // generic title/body/image/video creative shape — there is no tweet id
    // slot on CreateAdInput, so this unified operation cannot be mapped.
    this.logger.warn(
      'XAdsAdapter.createAd: unsupported because X Ads promotes an existing tweet id, not synthesized ad creative',
    );

    throw new BadRequestException(
      'X Ads does not support this unified createAd operation. Promote an existing tweet via the X Ads promoted-tweet flow instead.',
    );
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
    const dateRanges = resolveXAdsInsightsRanges(
      resolveAdsInsightsDateRange(
        { datePreset: params?.datePreset },
        { defaultPreset: 'last_30d' },
      ),
    );
    const metric = params?.metric || 'ctr';

    const promotedTweets = await this.xAdsService.listPromotedTweets(
      this.getCredentials(ctx),
      ctx.adAccountId,
    );

    if (promotedTweets.length === 0) {
      return [];
    }

    const rows = await this.xAdsService.getPromotedTweetStats(
      this.getCredentials(ctx),
      ctx.adAccountId,
      promotedTweets.map((tweet) => tweet.id),
      dateRanges.reporting,
    );
    const promotedTweetsById = new Map(
      promotedTweets.map((tweet) => [tweet.id, tweet]),
    );

    return rows
      .map((row) => {
        const insights = this.toUnifiedInsights(row, dateRanges.inclusive);
        const metricMap: Record<string, number> = {
          clicks: insights.clicks,
          conversions: insights.conversions || 0,
          cpc: insights.cpc,
          cpm: insights.cpm,
          ctr: insights.ctr,
          impressions: insights.impressions,
          spend: insights.spend,
        };

        return {
          id: row.id,
          insights,
          metric,
          name: promotedTweetsById.get(row.id)?.tweetId || row.id,
          value: metricMap[metric] || 0,
        };
      })
      .sort((a, b) => b.value - a.value)
      .slice(0, params?.limit || 10);
  }

  private toUnifiedCampaign(campaign: XAdsCampaign): UnifiedCampaign {
    return {
      dailyBudget:
        campaign.dailyBudgetAmountLocalMicro !== undefined
          ? campaign.dailyBudgetAmountLocalMicro / 1_000_000
          : undefined,
      endDate: campaign.endTime,
      id: campaign.id,
      lifetimeBudget:
        campaign.totalBudgetAmountLocalMicro !== undefined
          ? campaign.totalBudgetAmountLocalMicro / 1_000_000
          : undefined,
      // X Ads has no campaign-level objective — objective lives on the line
      // item (unified ad set) instead.
      name: campaign.name,
      objective: '',
      platform: this.platform,
      startDate: campaign.startTime,
      status: campaign.entityStatus,
    };
  }

  private toUnifiedAdSet(lineItem: XAdsLineItem): UnifiedAdSet {
    return {
      campaignId: lineItem.campaignId,
      dailyBudget:
        lineItem.dailyBudgetAmountLocalMicro !== undefined
          ? lineItem.dailyBudgetAmountLocalMicro / 1_000_000
          : undefined,
      endDate: lineItem.endTime,
      id: lineItem.id,
      lifetimeBudget:
        lineItem.totalBudgetAmountLocalMicro !== undefined
          ? lineItem.totalBudgetAmountLocalMicro / 1_000_000
          : undefined,
      name: lineItem.name,
      optimizationGoal: lineItem.objective,
      platform: this.platform,
      startDate: lineItem.startTime,
      status: lineItem.entityStatus,
    };
  }

  private toUnifiedAd(
    promotedTweet: XAdsPromotedTweet,
    tweet: XAdsTweet | undefined,
  ): UnifiedAd {
    return {
      adSetId: promotedTweet.lineItemId,
      creative: tweet && {
        body: tweet.text,
        imageUrl: tweet.imageUrl,
        linkUrl: tweet.linkUrl,
        thumbnailUrl: tweet.thumbnailUrl,
        videoId: tweet.videoId,
      },
      id: promotedTweet.id,
      name: tweet?.name || promotedTweet.tweetId,
      platform: this.platform,
      status: promotedTweet.entityStatus,
    };
  }

  /** Previews are an extra: when X refuses them, the ads still list. */
  private async readTweets(
    credentials: XAdsRequestCredentials,
    adAccountId: string,
    promotedTweets: XAdsPromotedTweet[],
  ): Promise<Map<string, XAdsTweet>> {
    const tweetIds = [...new Set(promotedTweets.map((ad) => ad.tweetId))];

    try {
      const tweets = await this.xAdsService.listPublishedTweets(
        credentials,
        adAccountId,
        tweetIds,
      );
      return new Map(tweets.map((tweet) => [tweet.id, tweet]));
    } catch {
      this.logger.warn('XAdsAdapter.listAds: previews are unavailable');
      return new Map();
    }
  }

  /**
   * X keeps the currency on the funding instruments, not on the account. It
   * stays empty when there is no single answer.
   */
  private async readAccountCurrency(
    credentials: XAdsRequestCredentials,
    adAccountId: string,
  ): Promise<string> {
    try {
      const instruments = await this.xAdsService.getFundingInstruments(
        credentials,
        adAccountId,
      );
      const currencies = new Set(instruments.map(({ currency }) => currency));
      const [currency = ''] = currencies;
      return currencies.size === 1 ? currency : '';
    } catch {
      this.logger.warn(
        'XAdsAdapter.getAdAccounts: account currency is unavailable',
      );
      return '';
    }
  }

  /**
   * X Ads reports a single TOTAL-granularity row per requested entity id, so
   * unlike TikTok's per-day rows this is already a window aggregate — no
   * summing across rows is needed, only ratio derivation from the totals.
   */
  private async readActiveEntityStats(
    ctx: AdsAdapterContext,
    level: AdsEntityResultsParams['level'],
    parentId: string | undefined,
    range: AdsInsightsDateRange,
  ): Promise<XAdsInsightsRow[]> {
    const credentials = this.getCredentials(ctx);
    const { adAccountId } = ctx;

    switch (level) {
      case 'campaign': {
        const ids = await this.xAdsService.listActiveEntityIds(
          credentials,
          adAccountId,
          { ...range, entity: 'CAMPAIGN' },
        );
        return this.xAdsService.getCampaignStats(
          credentials,
          adAccountId,
          ids,
          range,
        );
      }
      case 'adset': {
        const ids = await this.xAdsService.listActiveEntityIds(
          credentials,
          adAccountId,
          { ...range, campaignId: parentId, entity: 'LINE_ITEM' },
        );
        return this.xAdsService.getLineItemStats(
          credentials,
          adAccountId,
          ids,
          range,
        );
      }
      case 'ad': {
        const ids = await this.xAdsService.listActiveEntityIds(
          credentials,
          adAccountId,
          { ...range, entity: 'PROMOTED_TWEET', lineItemId: parentId },
        );
        return this.xAdsService.getPromotedTweetStats(
          credentials,
          adAccountId,
          ids,
          range,
        );
      }
    }
  }

  private toUnifiedInsights(
    row: XAdsInsightsRow | undefined,
    dateRange: AdsInsightsDateRange,
  ): UnifiedInsights {
    if (!row) {
      return emptyUnifiedInsights(this.platform);
    }

    const { billedCharge, clicks, conversionValue, conversions, impressions } =
      row.metrics;

    return {
      clicks,
      conversions,
      cpa: conversions ? billedCharge / conversions : undefined,
      cpc: clicks > 0 ? billedCharge / clicks : 0,
      cpm: impressions > 0 ? (billedCharge / impressions) * 1000 : 0,
      ctr: impressions > 0 ? (clicks / impressions) * 100 : 0,
      dateStart: dateRange.startDate,
      dateStop: dateRange.endDate,
      impressions,
      platform: this.platform,
      revenue: conversionValue,
      roas:
        conversionValue && billedCharge > 0
          ? conversionValue / billedCharge
          : undefined,
      spend: billedCharge,
    };
  }

  private async resolveFundingInstrumentId(
    ctx: AdsAdapterContext,
  ): Promise<string | undefined> {
    const instruments = await this.xAdsService.getFundingInstruments(
      this.getCredentials(ctx),
      ctx.adAccountId,
    );

    return instruments.find((instrument) => instrument.isAbleToFund)?.id;
  }

  private getCredentials(ctx: AdsAdapterContext): XAdsRequestCredentials {
    if (!ctx.accessTokenSecret) {
      throw new BadRequestException(
        'X Ads credential is missing an OAuth 1.0a access token secret.',
      );
    }

    return {
      accessToken: ctx.accessToken,
      accessTokenSecret: ctx.accessTokenSecret,
    };
  }
}
