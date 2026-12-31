import { derivedPerformanceWhere } from '@api/analytics/derived-metrics.policy';
import type { AgentStrategyDocument } from '@api/collections/agent-strategies/schemas/agent-strategy.schema';
import type { AgentStrategyOpportunityDocument } from '@api/collections/agent-strategies/schemas/agent-strategy-opportunity.schema';
import { AgentStrategyReportType } from '@api/collections/agent-strategies/schemas/agent-strategy-policy.schema';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import {
  strategyBrandId as getStrategyBrandId,
  strategyId as getStrategyId,
  strategyOrganizationId as getStrategyOrganizationId,
  resolveReportWindow,
} from '@api/collections/agent-strategies/services/agent-strategy-autopilot.helpers';
import type { AgentStrategyPerformanceSnapshot } from '@api/collections/agent-strategies/services/agent-strategy-autopilot.types';
import {
  cadencePublicationDate,
  getCadenceDayStart,
  getCadenceDemand,
  getCadenceWeek,
  getDailyVideoSlots,
  isReadyCadenceDraft,
  resolveCadencePolicy,
  resolveVideosPerDay,
} from '@api/collections/agent-strategies/services/agent-strategy-cadence.util';
import { AgentStrategyOpportunitiesService } from '@api/collections/agent-strategies/services/agent-strategy-opportunities.service';
import { AgentStrategyReportsService } from '@api/collections/agent-strategies/services/agent-strategy-reports.service';
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import type { ContentPerformanceDocument } from '@api/collections/content-performance/schemas/content-performance.schema';
import { ContentPerformanceService } from '@api/collections/content-performance/services/content-performance.service';
import type { PostDocument } from '@api/collections/posts/post.schema';
import { PostsService } from '@api/collections/posts/services/posts.service';
import {
  describeLearnedPostingWindows,
  toPostingWindowPosts,
} from '@api/collections/schedules/utils/posting-time-recommendation.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import {
  PersistedReviewDecision,
  PostCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import { isProviderDraftDelivered } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  resolveMonthlyCreditBudget,
  resolveWeeklyCreditBudget,
} from '@genfeedai/contracts/constants';
import type { AgentStrategyCadenceStatus } from '@genfeedai/contracts/interfaces';
import { computePostingWindows } from '@genfeedai/helpers';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Posting windows need weeks of history, so they read a wider range than the report period. */
const POSTING_WINDOW_LOOKBACK_DAYS = 90;
const POSTING_WINDOW_SAMPLE_LIMIT = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A post sent to several channels is one piece of content. */
function countContentGroups(posts: readonly PostDocument[]): number {
  return new Set(posts.map((post) => post.groupId || post.id)).size;
}

interface SnapshotSources {
  posts: PostDocument[];
  opportunities: AgentStrategyOpportunityDocument[];
  performance: ContentPerformanceDocument[];
  sampling: NonNullable<AgentStrategyPerformanceSnapshot['sampling']>;
}

interface SnapshotCoreMetrics {
  impressions: number;
  clicks: number;
  ctr: number;
  costPerVisit: null;
  visits: null;
  generatedCount: number;
  publishedCount: number;
  creditsSpent: number;
}

@Traced()
@Injectable()
export class AgentStrategyAutopilotPerformanceService {
  constructor(
    private readonly agentStrategiesService: AgentStrategiesService,
    private readonly reportsService: AgentStrategyReportsService,
    private readonly postsService: PostsService,
    private readonly opportunitiesService: AgentStrategyOpportunitiesService,
    private readonly contentPerformanceService: ContentPerformanceService,
    private readonly spend: AgentStrategySpendService,
  ) {}

  async getPerformanceSnapshot(
    strategyId: string,
    organizationId: string,
    reportType: AgentStrategyReportType = 'weekly',
  ): Promise<AgentStrategyPerformanceSnapshot> {
    const strategy = await this.requireStrategy(strategyId, organizationId);
    const { periodEnd, periodStart } = resolveReportWindow(reportType);

    const { posts, opportunities, performance, sampling } =
      await this.fetchSnapshotSources(
        strategy,
        strategyId,
        organizationId,
        periodStart,
        periodEnd,
      );
    const latest = this.buildLatestMeasurementMap(performance);
    const ranked = [...latest.values()];

    return {
      ...(resolveCadencePolicy(strategy).separate
        ? { cadence: await this.getCadenceStatus(strategy) }
        : {}),
      bestPlatformFormatPairs: this.computeBestPlatformFormatPairs(ranked),
      bestPostingWindows: await this.computeBestPostingWindows(
        strategy,
        strategyId,
        organizationId,
      ),
      sampling,
      topHooks: this.computeTopHooks(ranked),
      topTopics: this.computeTopTopics(opportunities, ranked),
      ...this.computeCoreMetrics(posts, ranked, opportunities, {
        periodEnd,
        periodStart,
      }),
    };
  }

  private async fetchSnapshotSources(
    strategy: AgentStrategyDocument,
    strategyId: string,
    organizationId: string,
    periodStart: Date,
    periodEnd: Date,
  ): Promise<SnapshotSources> {
    const strategyBrandId = getStrategyBrandId(strategy);
    const strategyOrganizationId = getStrategyOrganizationId(strategy);
    const sampleLimit = 250;

    const [postPage, opportunities, measurementPage] = await Promise.all([
      this.postsService.findAll(
        {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          where: scopedWhere(strategyOrganizationId, {
            agentStrategyId: strategyId,
            brandId: strategyBrandId ?? '',
            OR: [
              { createdAt: { gte: periodStart, lte: periodEnd } },
              { publishedAt: { gte: periodStart, lte: periodEnd } },
            ],
          }),
        },
        { limit: sampleLimit, page: 1, pagination: true },
        false,
      ),
      this.opportunitiesService.listByStrategy(strategyId, organizationId),
      this.contentPerformanceService.findAll(
        {
          orderBy: [{ measuredAt: 'desc' }, { id: 'desc' }],
          where: scopedWhere(organizationId, {
            measuredAt: { gte: periodStart, lte: periodEnd },
            post: scopedWhere(organizationId, {
              agentStrategyId: strategyId,
              brandId: strategyBrandId ?? '',
            }),
          }),
        },
        { limit: sampleLimit, page: 1, pagination: true },
        false,
      ),
    ]);
    const posts = postPage.docs;
    const performance = measurementPage.docs;

    return {
      opportunities,
      performance,
      posts,
      sampling: {
        limit: sampleLimit,
        matchedPosts: postPage.totalDocs,
        matchedMeasurements: measurementPage.totalDocs,
        postsSampled: posts.length,
        measurementsSampled: performance.length,
        truncated: postPage.hasNextPage || measurementPage.hasNextPage,
      },
    };
  }

  private buildLatestMeasurementMap(
    measurements: ContentPerformanceDocument[],
  ): Map<string, ContentPerformanceDocument> {
    const latest = new Map<string, ContentPerformanceDocument>();
    for (const measurement of measurements) {
      if (!measurement.postId) continue;
      const previous = latest.get(measurement.postId);
      if (
        !previous ||
        new Date(measurement.measuredAt ?? 0).getTime() >
          new Date(previous.measuredAt ?? 0).getTime()
      ) {
        latest.set(measurement.postId, measurement);
      }
    }
    return latest;
  }

  private computeCoreMetrics(
    posts: PostDocument[],
    performance: ContentPerformanceDocument[],
    opportunities: AgentStrategyOpportunityDocument[],
    period: { periodEnd: Date; periodStart: Date },
  ): SnapshotCoreMetrics {
    const { periodEnd, periodStart } = period;
    const impressions = performance.reduce((sum, item) => sum + item.views, 0);
    const clicks = performance.reduce(
      (sum, item) => sum + (item.clicks ?? 0),
      0,
    );
    const generatedCount = posts.filter(
      (post) => post.createdAt >= periodStart && post.createdAt <= periodEnd,
    ).length;
    const publishedCount = posts.filter(
      (post) =>
        post.targetExecutionState === TargetExecutionState.PUBLISHED &&
        post.publishedAt &&
        post.publishedAt >= periodStart &&
        post.publishedAt <= periodEnd,
    ).length;
    const creditsSpent = opportunities
      .filter((opportunity) => {
        const createdAt = opportunity.createdAt;
        return (
          ['approved', 'published'].includes(opportunity.status) &&
          createdAt instanceof Date &&
          createdAt >= periodStart &&
          createdAt <= periodEnd
        );
      })
      .reduce((sum, opportunity) => sum + opportunity.estimatedCreditCost, 0);
    const ctr =
      impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0;

    return {
      clicks,
      costPerVisit: null,
      creditsSpent,
      ctr,
      generatedCount,
      impressions,
      publishedCount,
      visits: null,
    };
  }

  private computeTopTopics(
    opportunities: AgentStrategyOpportunityDocument[],
    performance: ContentPerformanceDocument[],
  ): string[] {
    const topicScores = new Map<string, number>();
    for (const opportunity of opportunities) {
      const postIds = opportunity.metadata?.postIds;
      if (!Array.isArray(postIds)) continue;
      const score = performance
        .filter((item) => postIds.includes(item.postId))
        .reduce((sum, item) => sum + (item.performanceScore ?? 0), 0);
      if (score > 0)
        topicScores.set(
          opportunity.topic,
          (topicScores.get(opportunity.topic) ?? 0) + score,
        );
    }
    return [...topicScores.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([topic]) => topic);
  }

  private computeBestPlatformFormatPairs(
    performance: ContentPerformanceDocument[],
  ): AgentStrategyPerformanceSnapshot['bestPlatformFormatPairs'] {
    const pairScores = new Map<
      string,
      { format: string; platform: string; score: number }
    >();
    for (const item of performance) {
      if (!areDerivedMetricsPermitted(item.platform)) continue;
      const key = `${item.platform}:${item.contentType}`;
      const existing = pairScores.get(key) ?? {
        format: String(item.contentType),
        platform: String(item.platform),
        score: 0,
      };
      existing.score += item.performanceScore ?? 0;
      pairScores.set(key, existing);
    }
    return [...pairScores.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
  }

  /**
   * Best weekday-and-hour slots, learned per platform from the strategy's
   * published posts of the last 90 days (median engagement rate 24 to 48 hours
   * after publishing, see `computePostingWindows`). The report period is too
   * short for that, so this reads its own wider range. Platforms without
   * enough measured posts contribute nothing rather than a guess.
   */
  private async computeBestPostingWindows(
    strategy: AgentStrategyDocument,
    strategyId: string,
    organizationId: string,
  ): Promise<string[]> {
    const nowMs = Date.now();
    const postPage = await this.postsService.findAll(
      {
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        where: scopedWhere(getStrategyOrganizationId(strategy), {
          agentStrategyId: strategyId,
          brandId: getStrategyBrandId(strategy) ?? '',
          publishedAt: {
            gte: new Date(nowMs - POSTING_WINDOW_LOOKBACK_DAYS * DAY_MS),
            lte: new Date(nowMs),
          },
        }),
      },
      { limit: POSTING_WINDOW_SAMPLE_LIMIT, page: 1, pagination: true },
      false,
    );
    if (postPage.docs.length === 0) return [];

    const measurementPage = await this.contentPerformanceService.findAll(
      {
        orderBy: [{ measuredAt: 'desc' }, { id: 'desc' }],
        where: scopedWhere(organizationId, {
          engagementRate: { not: null },
          ...derivedPerformanceWhere(),
          measuredAt: { not: null },
          postId: { in: postPage.docs.map((post) => post.id) },
        }),
      },
      { limit: POSTING_WINDOW_SAMPLE_LIMIT * 4, page: 1, pagination: true },
      false,
    );
    const measurements = measurementPage.docs.map((row) => ({
      engagementRate: row.engagementRate ?? null,
      measuredAt: row.measuredAt ? new Date(row.measuredAt) : null,
      postId: row.postId ?? null,
    }));

    const postsByPlatform = new Map<string, typeof postPage.docs>();
    for (const post of postPage.docs) {
      const platform = post.platform ?? 'unknown';
      postsByPlatform.set(platform, [
        ...(postsByPlatform.get(platform) ?? []),
        post,
      ]);
    }

    const learned = [...postsByPlatform.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'en'))
      .map(([platform, posts]) => ({
        lines: describeLearnedPostingWindows(
          computePostingWindows({
            nowMs,
            posts: toPostingWindowPosts(
              posts.map((post) => ({
                id: post.id,
                publishedAt: post.publishedAt
                  ? new Date(post.publishedAt)
                  : null,
              })),
              measurements,
            ),
            timezone: strategy.timezone || 'UTC',
          }),
        ),
        platform,
      }))
      .filter((entry) => entry.lines.length > 0);

    // Several platforms: say which one each window belongs to.
    return learned.flatMap(({ lines, platform }) =>
      learned.length > 1 ? lines.map((line) => `${platform} ${line}`) : lines,
    );
  }

  private computeTopHooks(performance: ContentPerformanceDocument[]): string[] {
    return [
      ...new Set(
        performance
          // A post nobody saw is not a winner, however few posts there are.
          .filter((item) => (item.performanceScore ?? 0) > 0)
          .sort((a, b) => b.performanceScore - a.performanceScore)
          .map((item) => item.hookUsed)
          .filter((hook): hook is string => Boolean(hook)),
      ),
    ].slice(0, 5);
  }

  async generateStrategyReport(
    strategyId: string,
    organizationId: string,
    reportType: AgentStrategyReportType = 'daily',
  ) {
    const strategy = await this.requireStrategy(strategyId, organizationId);
    const snapshot = await this.getPerformanceSnapshot(
      strategyId,
      organizationId,
      reportType,
    );
    const { periodEnd, periodStart } = resolveReportWindow(reportType);

    const allocationChanges = snapshot.bestPlatformFormatPairs
      .slice(0, 2)
      .map(
        (pair) =>
          `Bias next runs toward ${pair.platform}/${pair.format} based on current performance.`,
      );

    if (snapshot.sampling?.truncated) {
      allocationChanges.push(
        `Performance report is a bounded sample of up to ${snapshot.sampling.limit} posts and measurements; displayed metrics are not complete strategy totals.`,
      );
    }

    if (snapshot.cadence) allocationChanges.push(...snapshot.cadence.reasons);

    return this.reportsService.createReport({
      allocationChanges,
      bestPlatformFormatPairs: snapshot.bestPlatformFormatPairs,
      bestPostingWindows: snapshot.bestPostingWindows,
      brandId: getStrategyBrandId(strategy) ?? null,
      clicks: snapshot.clicks,
      costPerVisit: snapshot.costPerVisit,
      creditsSpent: snapshot.creditsSpent,
      ctr: snapshot.ctr,
      generatedCount: snapshot.generatedCount,
      impressions: snapshot.impressions,
      organizationId: getStrategyOrganizationId(strategy),
      metadata: {
        ...(snapshot.cadence ? { cadence: snapshot.cadence } : {}),
        visitsAvailable: false,
        costPerVisitAvailable: false,
        sampling: snapshot.sampling,
        measurementBasis:
          'latest cumulative post metrics observed within the report period',
      },
      periodEnd,
      periodStart,
      publishedCount: snapshot.publishedCount,
      reportType,
      strategyId: getStrategyId(strategy),
      topHooks: snapshot.topHooks,
      topTopics: snapshot.topTopics,
      visits: snapshot.visits,
    });
  }

  async getPublishingCadence(
    strategy: AgentStrategyDocument,
  ): Promise<{ today: number; week: number }> {
    const now = new Date();
    const weekStart = new Date(now.getTime() - 7 * 86_400_000);
    const posts = await this.postsService.find(
      scopedWhere(getStrategyOrganizationId(strategy), {
        agentStrategyId: getStrategyId(strategy),
        targetExecutionState: {
          in: [
            TargetExecutionState.SCHEDULED,
            TargetExecutionState.PUBLISHING,
            TargetExecutionState.PUBLISHED,
          ],
        },
        OR: [
          { scheduledDate: { gte: weekStart, lte: now } },
          { publishedAt: { gte: weekStart, lte: now } },
        ],
      }),
    );
    const dayKey = (date: Date) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: strategy.timezone || 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(date);
    const today = new Set<string>();
    const week = new Set<string>();
    for (const post of posts) {
      const date = post.publishedAt ?? post.scheduledDate;
      if (!date || new Date(date).getTime() < weekStart.getTime()) continue;
      const key = post.groupId || post.id;
      week.add(key);
      if (dayKey(new Date(date)) === dayKey(now)) today.add(key);
    }
    return { today: today.size, week: week.size };
  }

  /** Videos the daily plan may still create now; see `getDailyVideoSlots`. */
  async getDailyVideoSlots(strategy: AgentStrategyDocument): Promise<number> {
    const videosPerDay = resolveVideosPerDay(strategy);
    if (videosPerDay === 0) return 0;
    const scope = {
      agentStrategyId: getStrategyId(strategy),
      brandId: getStrategyBrandId(strategy) ?? '',
      category: PostCategory.VIDEO,
      parentId: null,
    };
    const organizationId = getStrategyOrganizationId(strategy);
    const [today, drafts] = await Promise.all([
      this.postsService.findAll(
        {
          where: scopedWhere(organizationId, {
            ...scope,
            createdAt: { gte: getCadenceDayStart(strategy.timezone || 'UTC') },
          }),
        },
        { page: 1, limit: 201, pagination: true },
        false,
      ),
      this.postsService.findAll(
        {
          where: scopedWhere(organizationId, {
            ...scope,
            scheduledDate: null,
            targetExecutionState: TargetExecutionState.DRAFT,
          }),
        },
        { page: 1, limit: 201, pagination: true },
        false,
      ),
    ]);
    if (today.hasNextPage || drafts.hasNextPage) return 0;
    return getDailyVideoSlots(videosPerDay, {
      createdToday: countContentGroups(today.docs),
      waitingForReview: countContentGroups(
        drafts.docs.filter(
          (post) => post.reviewDecision !== PersistedReviewDecision.REJECTED,
        ),
      ),
    });
  }

  async getCadenceStatus(
    strategy: AgentStrategyDocument,
  ): Promise<AgentStrategyCadenceStatus> {
    const policy = resolveCadencePolicy(strategy);
    const now = new Date();
    const { start, end } = getCadenceWeek(strategy.timezone || 'UTC', now);
    const scope = {
      agentStrategyId: getStrategyId(strategy),
      brandId: getStrategyBrandId(strategy) ?? '',
      parentId: null,
    };
    const [scheduled, drafts, open] = await Promise.all([
      this.postsService.findAll(
        {
          where: scopedWhere(getStrategyOrganizationId(strategy), {
            ...scope,
            targetExecutionState: {
              in: [
                TargetExecutionState.SCHEDULED,
                TargetExecutionState.PUBLISHING,
                TargetExecutionState.PUBLISHED,
              ],
            },
            OR: [
              { publishedAt: { gte: start, lt: end } },
              { scheduledDate: { gte: start, lt: end } },
              { targetExecutionState: TargetExecutionState.PUBLISHING },
            ],
          }),
        },
        { page: 1, limit: 1001, pagination: true },
        false,
      ),
      this.postsService.findAll(
        {
          where: scopedWhere(getStrategyOrganizationId(strategy), {
            ...scope,
            targetExecutionState: TargetExecutionState.DRAFT,
            scheduledDate: null,
          }),
        },
        { page: 1, limit: 201, pagination: true },
        false,
      ),
      this.opportunitiesService.listByStrategy(
        getStrategyId(strategy),
        getStrategyOrganizationId(strategy),
        { statuses: ['generating', 'revising', 'held'] },
      ),
    ]);
    const groups = new Set(
      scheduled.docs
        .filter((post) => {
          const date = cadencePublicationDate(
            post as unknown as Record<string, unknown>,
          );
          return date && new Date(date) >= start && new Date(date) < end;
        })
        .map((post) => post.groupId || post.id),
    );
    const ready = new Set(
      drafts.docs
        .filter((post) =>
          isReadyCadenceDraft(post as unknown as Record<string, unknown>),
        )
        .map((post) => post.groupId || post.id),
    );
    const truncated =
      scheduled.hasNextPage || drafts.hasNextPage || open.length > 200;
    const pendingDrafts = Math.min(
      open.filter(
        (item) => item.status === 'generating' || item.status === 'revising',
      ).length,
      200,
    );
    const week = groups.size;
    const demand = getCadenceDemand(policy, {
      week,
      readyDrafts: ready.size,
      pendingDrafts,
    });
    const postingShortfall = Math.max(0, policy.target - week);
    const reserveShortfall = Math.max(
      0,
      policy.reserve - Math.max(0, ready.size - postingShortfall),
    );
    const reasons: string[] = [];
    if (truncated)
      reasons.push(
        'Cadence evidence exceeds the bounded sample; automatic replenishment is held until the backlog is reduced.',
      );
    if (postingShortfall > 0)
      reasons.push(
        `${postingShortfall} weekly posting slots remain unfilled; ${ready.size} quality-approved drafts and ${pendingDrafts} pending generations provide coverage without counting as publication.`,
      );
    if (reserveShortfall > 0)
      reasons.push(
        `${reserveShortfall} reserve drafts are still needed after covering the posting target.`,
      );
    if (!truncated && demand.publicationSlots === 0)
      reasons.push(
        'The publishing ceiling is reached; additional content stays in review.',
      );
    if (postingShortfall > 0 || reserveShortfall > 0) {
      for (const item of open
        .filter((item) => item.status === 'held' && item.createdAt >= start)
        .slice(0, 3))
        if (item.decisionReason) reasons.push(item.decisionReason);
      const spend = await this.spend.readSpend(
        getStrategyOrganizationId(strategy),
        {
          id: getStrategyId(strategy),
          timezone: strategy.timezone ?? undefined,
        },
      );
      const creditsRemaining = Math.min(
        (strategy.dailyCreditBudget ?? 0) - spend.day.spentCredits,
        resolveWeeklyCreditBudget(
          strategy.dailyCreditBudget,
          strategy.weeklyCreditBudget,
        ) - spend.week.spentCredits,
        resolveMonthlyCreditBudget(
          strategy.dailyCreditBudget,
          strategy.budgetPolicy?.monthlyCreditBudget,
          now,
        ) - spend.month.spentCredits,
      );
      if (creditsRemaining <= 0)
        reasons.push(
          'The credit budget is exhausted; minimum targets are held until budget is available.',
        );
    }
    return {
      weeklyTarget: policy.target,
      publishingCeiling: policy.ceiling,
      draftReserve: policy.reserve,
      week,
      readyDrafts: ready.size,
      pendingDrafts,
      postingShortfall,
      reserveShortfall,
      publicationSlots: truncated ? 0 : demand.publicationSlots,
      weekStart: start.toISOString(),
      weekEnd: end.toISOString(),
      truncated,
      reasons,
    };
  }

  async reconcilePublications(strategy: AgentStrategyDocument): Promise<void> {
    const organizationId = getStrategyOrganizationId(strategy);
    const opportunities = await this.opportunitiesService.listByStrategy(
      getStrategyId(strategy),
      organizationId,
      { statuses: ['approved'] },
    );
    for (const opportunity of opportunities) {
      const ids = opportunity.metadata?.postIds;
      if (
        !Array.isArray(ids) ||
        ids.length === 0 ||
        !ids.every((id) => typeof id === 'string')
      )
        continue;
      const posts = await this.postsService.find(
        scopedWhere(organizationId, {
          agentStrategyId: getStrategyId(strategy),
          id: { in: ids },
        }),
      );
      if (
        posts.length === ids.length &&
        posts.every(
          (post) =>
            post.targetExecutionState === TargetExecutionState.PUBLISHED &&
            !isProviderDraftDelivered(post),
        )
      ) {
        await this.opportunitiesService.updateStatus(
          opportunity.id,
          organizationId,
          'published',
          {
            decisionReason:
              'All linked account posts have confirmed publication.',
          },
        );
      } else if (
        posts.length !== ids.length ||
        posts.some(
          (post) => post.targetExecutionState === TargetExecutionState.FAILED,
        )
      ) {
        await this.opportunitiesService.updateStatus(
          opportunity.id,
          organizationId,
          'held',
          {
            decisionReason:
              posts.length !== ids.length
                ? 'A linked account post is missing or deleted; inspect remaining posts before retrying.'
                : 'An account publication failed; inspect linked posts before retrying.',
          },
        );
      }
    }
  }

  private async requireStrategy(
    strategyId: string,
    organizationId: string,
  ): Promise<AgentStrategyDocument> {
    const strategy = await this.agentStrategiesService.findOneById(
      strategyId,
      organizationId,
    );

    if (!strategy) {
      throw new NotFoundException('Strategy');
    }

    return strategy;
  }
}
