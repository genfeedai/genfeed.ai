import { withoutHiddenYoutube } from '@api/action-origin/youtube-app-only.policy';
import type { AgentStrategyDocument } from '@api/collections/agent-strategies/schemas/agent-strategy.schema';
import type { AgentStrategyOpportunityDocument } from '@api/collections/agent-strategies/schemas/agent-strategy-opportunity.schema';
import {
  computePriorityScore,
  computeTopicRelevance,
  DEFAULT_EVENT_OPPORTUNITY_COST,
  DEFAULT_TEXT_OPPORTUNITY_COST,
  estimateOpportunityCost,
  strategyBrandId as getStrategyBrandId,
  strategyId as getStrategyId,
  strategyOrganizationId as getStrategyOrganizationId,
  resolveFormatsForStrategy,
  strategyPlatforms,
} from '@api/collections/agent-strategies/services/agent-strategy-autopilot.helpers';
import type { BudgetPacingState } from '@api/collections/agent-strategies/services/agent-strategy-autopilot.types';
import { AgentStrategyAutopilotPerformanceService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot-performance.service';
import {
  getCadenceDemand,
  resolveCadencePolicy,
  resolveEffectivePostsPerWeek,
  resolveVideosPerDay,
} from '@api/collections/agent-strategies/services/agent-strategy-cadence.util';
import { AgentStrategyOpportunitiesService } from '@api/collections/agent-strategies/services/agent-strategy-opportunities.service';
import {
  HIGH_PERFORMING_HOOK_TRIGGER,
  NEWS_TRIGGER,
  type OpportunitySourcePost,
  toOpportunityNewsStory,
  toOpportunitySourcePosts,
} from '@api/collections/agent-strategies/services/agent-strategy-opportunity-brief.util';
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { NewsRadarService } from '@api/collections/news-radar/services/news-radar.service';
import { TrendBrandNicheService } from '@api/collections/trends/services/modules/trend-brand-niche.service';
import { TrendsService } from '@api/collections/trends/services/trends.service';
import { trendMatchesNiche } from '@api/collections/trends/utils/brand-niche.util';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { Timeframe } from '@genfeedai/contracts';
import {
  getDaysInUtcMonth,
  resolveMonthlyCreditBudget,
  resolveWeeklyCreditBudget,
} from '@genfeedai/contracts/constants';
import type { INewsItem } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';

/** How many winning hooks one planning pass queues. */
const MAX_HOOK_OPPORTUNITIES = 3;
/** How many news stories one planning pass queues. */
const MAX_NEWS_OPPORTUNITIES = 3;
/** A story nobody picked up by then is old news. */
const NEWS_OPPORTUNITY_TTL_DAYS = 2;

interface OpportunityPlanningContext {
  day: string;
  dayIndex: number;
  defaultTopic: string;
  expiresAt: Date;
  platforms: string[];
  strategyBrandId: string | undefined;
  strategyId: string;
  strategyOrganizationId: string;
  topics: string[];
}

@Traced()
@Injectable()
export class AgentStrategyAutopilotPlanningService {
  constructor(
    private readonly opportunitiesService: AgentStrategyOpportunitiesService,
    private readonly trendsService: TrendsService,
    private readonly brandNiche: TrendBrandNicheService,
    private readonly performanceService: AgentStrategyAutopilotPerformanceService,
    private readonly newsRadar: NewsRadarService,
    private readonly moduleAccess: OrganizationModuleAccessService,
    private readonly logger: LoggerService,
    private readonly spend: AgentStrategySpendService,
  ) {}

  /** What the run may still plan to spend. Its own budget is not held against it. */
  async computeBudgetPacingState(
    strategy: AgentStrategyDocument,
    runId: string,
  ): Promise<BudgetPacingState> {
    const now = new Date();
    const spend = await this.spend.readSpend(
      getStrategyOrganizationId(strategy),
      { id: getStrategyId(strategy), timezone: strategy.timezone ?? undefined },
      runId,
    );
    const monthBudget = resolveMonthlyCreditBudget(
      strategy.dailyCreditBudget,
      strategy.budgetPolicy?.monthlyCreditBudget,
      now,
    );
    const daysInMonth = getDaysInUtcMonth(now);
    const currentDay = now.getUTCDate();
    const expectedSpendToDate = Number(
      ((monthBudget / daysInMonth) * currentDay).toFixed(2),
    );

    return {
      expectedSpendToDate,
      monthBudget,
      monthToDateCreditsUsed: spend.month.spentCredits,
      remainingDailyBudget: Math.max(
        0,
        (strategy.dailyCreditBudget ?? 0) - spend.day.committedCredits,
      ),
      remainingMonthlyBudget: Math.max(
        0,
        monthBudget - spend.month.committedCredits,
      ),
      remainingWeeklyBudget: Math.max(
        0,
        resolveWeeklyCreditBudget(
          strategy.dailyCreditBudget,
          strategy.weeklyCreditBudget,
        ) - spend.week.committedCredits,
      ),
      reserveTrendBudgetRemaining:
        strategy.reserveTrendBudgetRemaining ??
        strategy.budgetPolicy?.reserveTrendBudget ??
        0,
    };
  }

  /**
   * Settles publications, then discovers and records new opportunities. The
   * caller reads the opportunities it needs, in the shape it needs, afterwards.
   */
  async collectOpportunities(
    strategy: AgentStrategyDocument,
    refreshTrends = false,
  ): Promise<void> {
    await this.performanceService.reconcilePublications(strategy);
    const context = this.buildOpportunityContext(strategy);

    await this.collectTrendOpportunities(strategy, context, refreshTrends);
    await this.collectHookOpportunities(strategy, context);
    await this.collectNewsOpportunities(strategy, context);
    await this.collectEvergreenOpportunities(strategy, context);
  }

  async refreshOpportunities(
    strategy: AgentStrategyDocument,
    refreshTrends = false,
  ): Promise<AgentStrategyOpportunityDocument[]> {
    await this.collectOpportunities(strategy, refreshTrends);

    return this.opportunitiesService.listOpenByStrategy(
      getStrategyId(strategy),
      getStrategyOrganizationId(strategy),
    );
  }

  private buildOpportunityContext(
    strategy: AgentStrategyDocument,
  ): OpportunityPlanningContext {
    const platforms = strategyPlatforms(strategy);
    const localNow = DateTime.fromJSDate(new Date(), {
      zone: strategy.timezone || 'UTC',
    });
    const day = localNow.toFormat('yyyy-MM-dd');
    const expiresAt = localNow
      .plus({ days: 1 })
      .startOf('day')
      .toUTC()
      .toJSDate();
    const topics = strategy.topics?.length
      ? strategy.topics
      : [strategy.label || 'General update'];
    const dayIndex = Math.floor(Date.parse(day) / 86_400_000);
    const defaultTopic = topics[dayIndex % topics.length];

    return {
      day,
      dayIndex,
      defaultTopic,
      expiresAt,
      platforms,
      strategyBrandId: getStrategyBrandId(strategy),
      strategyId: getStrategyId(strategy),
      strategyOrganizationId: getStrategyOrganizationId(strategy),
      topics,
    };
  }

  private async collectTrendOpportunities(
    strategy: AgentStrategyDocument,
    context: OpportunityPlanningContext,
    refreshTrends: boolean,
  ): Promise<void> {
    const { platforms, strategyBrandId, strategyId, strategyOrganizationId } =
      context;
    if (!strategy.opportunitySources?.trendWatchersEnabled || !strategyBrandId)
      return;

    // A trend is queued only when it matches the brand's niche or a topic of
    // the agent. The shared chart is mostly news and sport, so a trend that
    // matches neither is dropped instead of being scored lower.
    const nicheTerms = [
      ...(await this.brandNiche.matchTerms(
        strategyOrganizationId,
        strategyBrandId,
      )),
      ...(strategy.topics ?? []),
    ];
    if (nicheTerms.length === 0) {
      this.logger.log(
        'Autopilot trend watcher skipped: neither the brand nor the agent has a niche or topic to match',
        { strategyId },
      );
      return;
    }

    const available = withoutHiddenYoutube(platforms, (value) => value);
    for (const platform of available.slice(0, 3)) {
      const trends = refreshTrends
        ? await this.trendsService
            .fetchAndCachePlatformTrends(
              platform,
              strategyOrganizationId,
              strategyBrandId,
            )
            .catch((error: unknown) => {
              this.logger.warn(
                'Autopilot trend refresh failed; continuing with other opportunity sources',
                {
                  organizationId: strategyOrganizationId,
                  strategyId,
                  platform,
                  error,
                },
              );
              return [];
            })
        : await this.trendsService.getTrends(
            strategyOrganizationId,
            strategyBrandId,
            platform,
            { allowFetchIfMissing: false },
          );

      const onTopic = trends.filter((trend) =>
        trendMatchesNiche(trend, nicheTerms),
      );
      for (const trend of onTopic.slice(0, 3)) {
        const sourcePosts = await this.readTrendSourcePosts(
          String(trend.id),
          strategyId,
          strategyOrganizationId,
        );
        await this.opportunitiesService.createIfMissing({
          brandId: strategyBrandId,
          decisionReason: 'Trend watcher matched a current platform trend.',
          estimatedCreditCost: estimateOpportunityCost(
            resolveFormatsForStrategy(strategy),
          ),
          expectedTrafficScore: Math.min(
            100,
            Math.round(trend.viralityScore ?? 0),
          ),
          expiresAt: trend.expiresAt ? new Date(trend.expiresAt) : undefined,
          formatCandidates: resolveFormatsForStrategy(strategy),
          metadata: {
            platform,
            sourcePosts,
            trendId: String(trend.id),
            viralityScore: trend.viralityScore ?? 0,
          },
          organizationId: strategyOrganizationId,
          platformCandidates: [platform],
          priorityScore: computePriorityScore(strategy, {
            costEfficiency: 100 / DEFAULT_TEXT_OPPORTUNITY_COST,
            expectedTraffic: trend.viralityScore ?? 0,
            freshness: 90,
            historicalConfidence: 50,
            relevance: computeTopicRelevance(strategy, trend.topic),
          }),
          relevanceScore: computeTopicRelevance(strategy, trend.topic),
          sourceRef: String(trend.id),
          sourceType: 'trend',
          strategyId,
          topic: trend.topic,
        });
      }
    }
  }

  private async collectHookOpportunities(
    strategy: AgentStrategyDocument,
    context: OpportunityPlanningContext,
  ): Promise<void> {
    const {
      day,
      platforms,
      strategyBrandId,
      strategyId,
      strategyOrganizationId,
    } = context;
    if (
      !strategy.opportunitySources?.evergreenCadenceEnabled ||
      !strategyBrandId
    )
      return;

    const snapshot = await this.performanceService.getPerformanceSnapshot(
      strategyId,
      strategyOrganizationId,
    );
    const formats = resolveFormatsForStrategy(strategy);
    const cost = Math.max(
      DEFAULT_EVENT_OPPORTUNITY_COST,
      estimateOpportunityCost(formats),
    );
    // A hook is reused at most once a month: the month is part of the source
    // ref, and an unused opportunity expires with its month.
    const month = day.slice(0, 7);
    const expiresAt = DateTime.fromISO(day, {
      zone: strategy.timezone || 'UTC',
    })
      .plus({ months: 1 })
      .startOf('month')
      .toJSDate();

    for (const [rank, hook] of snapshot.topHooks
      .slice(0, MAX_HOOK_OPPORTUNITIES)
      .entries()) {
      const expectedTraffic = 75 - rank * 10;
      await this.opportunitiesService.createIfMissing({
        brandId: strategyBrandId,
        decisionReason: 'An earlier post with this hook performed well.',
        estimatedCreditCost: cost,
        expectedTrafficScore: expectedTraffic,
        expiresAt,
        formatCandidates: formats,
        metadata: { hook, trigger: HIGH_PERFORMING_HOOK_TRIGGER },
        organizationId: strategyOrganizationId,
        platformCandidates: platforms,
        priorityScore: computePriorityScore(strategy, {
          costEfficiency: 100 / cost,
          expectedTraffic,
          freshness: 70,
          historicalConfidence: 80,
          relevance: 80,
        }),
        relevanceScore: 80,
        sourceRef: `event:hook:${month}:${hook}`,
        sourceType: 'event',
        strategyId,
        topic: hook,
      });
    }
  }

  /** Recent stories on the brand's niche or the agent's topics. */
  private async collectNewsOpportunities(
    strategy: AgentStrategyDocument,
    context: OpportunityPlanningContext,
  ): Promise<void> {
    const { platforms, strategyBrandId, strategyId, strategyOrganizationId } =
      context;
    if (!strategy.opportunitySources?.trendWatchersEnabled || !strategyBrandId)
      return;

    const stories = await this.readNews(
      strategyId,
      strategyOrganizationId,
      strategyBrandId,
      strategy.topics ?? [],
    );
    const formats = resolveFormatsForStrategy(strategy);
    const cost = Math.max(
      DEFAULT_EVENT_OPPORTUNITY_COST,
      estimateOpportunityCost(formats),
    );
    const expiresAt = DateTime.utc()
      .plus({ days: NEWS_OPPORTUNITY_TTL_DAYS })
      .toJSDate();

    for (const item of stories) {
      const story = toOpportunityNewsStory(item);
      const relevance = computeTopicRelevance(strategy, story.title);
      await this.opportunitiesService.createIfMissing({
        brandId: strategyBrandId,
        decisionReason: `News radar matched a story on ${item.matchedTerms.join(', ')}.`,
        estimatedCreditCost: cost,
        expectedTrafficScore: 60,
        expiresAt,
        formatCandidates: formats,
        metadata: { story, trigger: NEWS_TRIGGER },
        organizationId: strategyOrganizationId,
        platformCandidates: platforms,
        priorityScore: computePriorityScore(strategy, {
          costEfficiency: 100 / cost,
          expectedTraffic: 60,
          freshness: 90,
          historicalConfidence: 50,
          relevance,
        }),
        relevanceScore: relevance,
        sourceRef: `event:news:${item.id}`,
        sourceType: 'event',
        strategyId,
        topic: story.title,
      });
    }
  }

  /**
   * News searches are paid, so an organization without Discovery gets none. A
   * failed read never stops planning.
   */
  private async readNews(
    strategyId: string,
    organizationId: string,
    brandId: string,
    topics: string[],
  ): Promise<INewsItem[]> {
    try {
      if (!(await this.moduleAccess.canStartWork(organizationId, 'discovery')))
        return [];
      const { items } = await this.newsRadar.read({
        brandId,
        organizationId,
        timeframe: Timeframe.H72,
        topics,
      });
      // The radar also lists feed stories that match nothing.
      return items
        .filter((item) => item.matchedTerms.length > 0)
        .slice(0, MAX_NEWS_OPPORTUNITIES);
    } catch (error: unknown) {
      this.logger.warn(
        'Autopilot could not read the news; continuing with other opportunity sources',
        { error, organizationId, strategyId },
      );
      return [];
    }
  }

  /** The stored posts behind a trend. A failed read never stops planning. */
  private async readTrendSourcePosts(
    trendId: string,
    strategyId: string,
    organizationId: string,
  ): Promise<OpportunitySourcePost[]> {
    try {
      return toOpportunitySourcePosts(
        await this.trendsService.getTrendSourceItems(trendId, organizationId),
      );
    } catch (error: unknown) {
      this.logger.warn(
        'Autopilot could not read the posts behind a trend; queueing it without them',
        { error, organizationId, strategyId, trendId },
      );
      return [];
    }
  }

  private async collectEvergreenOpportunities(
    strategy: AgentStrategyDocument,
    context: OpportunityPlanningContext,
  ): Promise<void> {
    const {
      day,
      defaultTopic,
      expiresAt,
      platforms,
      strategyBrandId,
      strategyId,
      strategyOrganizationId,
    } = context;
    const policy = resolveCadencePolicy(strategy);
    if (
      !policy.separate &&
      !strategy.opportunitySources?.evergreenCadenceEnabled
    )
      return;
    const videosPerDay = resolveVideosPerDay(strategy);
    if (videosPerDay > 0) {
      if ((await this.performanceService.getDailyVideoSlots(strategy)) === 0)
        return;
      const formats = resolveFormatsForStrategy(strategy);
      for (let index = 0; index < videosPerDay; index++) {
        const topic =
          context.topics[(context.dayIndex + index) % context.topics.length] ??
          defaultTopic;
        await this.opportunitiesService.createIfMissing({
          brandId: strategyBrandId ?? '',
          decisionReason: 'Daily video plan.',
          expiresAt,
          estimatedCreditCost: estimateOpportunityCost(formats),
          expectedTrafficScore: 55,
          formatCandidates: formats,
          metadata: {
            trigger: 'cadence-gap',
            cadencePurpose: 'posting-target',
          },
          organizationId: strategyOrganizationId,
          platformCandidates: platforms,
          priorityScore: 55,
          relevanceScore: computeTopicRelevance(strategy, topic),
          sourceRef: `cadence:${day}:video:${index}`,
          sourceType: 'evergreen',
          strategyId,
          topic,
        });
      }
      return;
    }
    if (policy.separate) {
      const status = await this.performanceService.getCadenceStatus(strategy);
      if (status.truncated) return;
      const demand = getCadenceDemand(policy, status);
      const count = Math.min(5, demand.generation);
      for (let index = 0; index < count; index++) {
        const purpose = index < demand.posting ? 'posting-target' : 'reserve';
        await this.opportunitiesService.createIfMissing({
          brandId: strategyBrandId ?? '',
          decisionReason: `Cadence replenishment for the ${purpose}.`,
          expiresAt,
          estimatedCreditCost: estimateOpportunityCost(
            resolveFormatsForStrategy(strategy),
          ),
          expectedTrafficScore: 55,
          formatCandidates: resolveFormatsForStrategy(strategy),
          metadata: { trigger: 'cadence-gap', cadencePurpose: purpose },
          organizationId: strategyOrganizationId,
          platformCandidates: platforms,
          priorityScore: 55,
          relevanceScore: computeTopicRelevance(strategy, defaultTopic),
          sourceRef: `cadence:${day}:${index}:${purpose}`,
          sourceType: 'evergreen',
          strategyId,
          topic: defaultTopic,
        });
      }
      return;
    }

    const cadence =
      await this.performanceService.getPublishingCadence(strategy);
    const postsPerWeek = resolveEffectivePostsPerWeek(strategy);
    const dailyTarget = Math.ceil(postsPerWeek / 7);
    const isBelowWeeklyTarget =
      cadence.week < postsPerWeek && cadence.today < dailyTarget;
    if (!isBelowWeeklyTarget) return;

    // One evergreen item per daily slot: the slot is part of the source ref, so
    // reaching the daily target never repeats the same item on a day.
    for (let slot = 0; slot < dailyTarget; slot++) {
      const topic =
        context.topics[(context.dayIndex + slot) % context.topics.length];
      await this.opportunitiesService.createIfMissing({
        brandId: strategyBrandId ?? '',
        decisionReason: 'Evergreen cadence filled a weekly publishing gap.',
        expiresAt,
        estimatedCreditCost: estimateOpportunityCost(
          resolveFormatsForStrategy(strategy),
        ),
        expectedTrafficScore: 55,
        formatCandidates: resolveFormatsForStrategy(strategy),
        metadata: { trigger: 'weekly-gap' },
        organizationId: strategyOrganizationId,
        platformCandidates: platforms,
        priorityScore: computePriorityScore(strategy, {
          costEfficiency: 100 / DEFAULT_TEXT_OPPORTUNITY_COST,
          expectedTraffic: 55,
          freshness: 50,
          historicalConfidence: 60,
          relevance: computeTopicRelevance(strategy, topic),
        }),
        relevanceScore: computeTopicRelevance(strategy, topic),
        sourceRef: `evergreen:${day}:${slot}:${topic}`,
        sourceType: 'evergreen',
        strategyId,
        topic,
      });
    }
  }

  selectOpportunities(
    strategy: AgentStrategyDocument,
    opportunities: AgentStrategyOpportunityDocument[],
    pacing: BudgetPacingState,
    /** Cadence runs price and dispatch video through their draft generator. */
    isVideoDispatchable = false,
  ): AgentStrategyOpportunityDocument[] {
    const selected: AgentStrategyOpportunityDocument[] = [];
    let dailyRemaining = pacing.remainingDailyBudget;
    let weeklyRemaining = pacing.remainingWeeklyBudget;
    let monthlyRemaining = pacing.remainingMonthlyBudget;
    let trendReserveRemaining = pacing.reserveTrendBudgetRemaining;
    const isOverPace =
      pacing.monthToDateCreditsUsed > pacing.expectedSpendToDate &&
      pacing.expectedSpendToDate > 0;

    for (const opportunity of opportunities.sort((a, b) => {
      if (b.priorityScore !== a.priorityScore) {
        return b.priorityScore - a.priorityScore;
      }
      if (b.expectedTrafficScore !== a.expectedTrafficScore) {
        return b.expectedTrafficScore - a.expectedTrafficScore;
      }
      return a.estimatedCreditCost - b.estimatedCreditCost;
    })) {
      if (
        opportunity.expiresAt &&
        new Date(opportunity.expiresAt).getTime() <= Date.now()
      )
        continue;
      if (opportunity.status !== 'queued') {
        continue;
      }

      if (opportunity.estimatedCreditCost > dailyRemaining) {
        continue;
      }
      if (opportunity.estimatedCreditCost > weeklyRemaining) {
        continue;
      }
      if (opportunity.estimatedCreditCost > monthlyRemaining) {
        continue;
      }

      if (isOverPace && opportunity.sourceType !== 'trend') {
        continue;
      }

      if (
        isOverPace &&
        opportunity.sourceType === 'trend' &&
        opportunity.estimatedCreditCost > trendReserveRemaining
      ) {
        continue;
      }

      if (
        !isVideoDispatchable &&
        (strategy.agentType === 'video_creator' ||
          opportunity.formatCandidates.includes('video'))
      ) {
        continue;
      }

      selected.push(opportunity);
      dailyRemaining -= opportunity.estimatedCreditCost;
      weeklyRemaining -= opportunity.estimatedCreditCost;
      monthlyRemaining -= opportunity.estimatedCreditCost;
      if (opportunity.sourceType === 'trend') {
        trendReserveRemaining -= opportunity.estimatedCreditCost;
      }
    }

    return selected;
  }
}
