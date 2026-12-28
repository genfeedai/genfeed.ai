import { hiddenYoutubeWhere } from '@api/action-origin/youtube-app-only.policy';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import {
  toPostTitle,
  toStoredMetrics,
  WhatWorkedService,
} from '@api/collections/posts/services/what-worked.service';
import { ValidationException } from '@api/exceptions/validation.exception';
import { resolveOptionalProvider } from '@api/helpers/utils/module-ref/resolve-optional-provider.util';
import { agentPostPreviewInclude } from '@api/services/agent-orchestrator/tools/agent-post-preview.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { actingKeyBrandIds } from '@api/services/agent-orchestrator/tools/agent-tool-key-brand.util';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import {
  buildContentAgentCreateInput,
  buildContentAgentUpdateInput,
  describeCreatedContentAgent,
  parseSaveContentAgentArgs,
  resolveContentAgentPrincipal,
} from '@api/services/agent-orchestrator/tools/save-content-agent';
import { brandReadScope } from '@api/services/agent-orchestrator/utils/agent-brand-read-scope.util';
import {
  buildCalendarWindow,
  CALENDAR_ACTIVE_STATES,
  CALENDAR_DAY_SCAN_LIMIT,
  CALENDAR_LISTED_STATES,
  type CalendarPostDay,
  findGapDays,
  localDayKey,
  mostCommonTimezone,
  parseContentCalendarArgs,
} from '@api/services/agent-orchestrator/utils/agent-content-calendar.util';
import {
  buildStalledItemsResult,
  STALLED_DEFAULT_WINDOW_DAYS,
  STALLED_MAX_WINDOW_DAYS,
} from '@api/services/agent-orchestrator/utils/agent-stalled-items.util';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { mapTwitterApiError } from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import { buildTwitterStatusUrl } from '@api/services/integrations/twitter/utils/twitter-post-id.util';
import { CreateManualReviewTurboRunDto } from '@api/services/turbo-run/dto/create-manual-review-turbo-run.dto';
import { TurboRunService } from '@api/services/turbo-run/turbo-run.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { readRecordOrEmpty } from '@api/shared/utils/object/read-record-or-empty.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { isCloudDeployment } from '@genfeedai/config';
import {
  AgentAutonomyMode,
  formatPlatformLabel,
  parsePlatform,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  AgentPostListCardAction,
  AgentToolResult,
} from '@genfeedai/contracts/interfaces';
import { stripHtmlToPlainText } from '@genfeedai/helpers/security/strip-html.helper';
import type { Prisma } from '@genfeedai/prisma';
import { serializeAgentPost } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

/** Newest posts a performance read ranks. */
const PERFORMANCE_POST_LIMIT = 250;
const STALLED_DEFAULT_LIMIT = 20;
const STALLED_MAX_LIMIT = 50;
/** Oldest posts read per call; the result says when this cap was reached. */
const STALLED_SCAN_LIMIT = 500;

/** Which posts were compared, and what puts one above another. */
function describePerformance(
  byPlatform: Record<string, number>,
  total: number,
): string {
  const platforms = new Intl.ListFormat('en', { type: 'conjunction' }).format(
    Object.entries(byPlatform)
      .sort(([, a], [, b]) => b - a)
      .map(
        ([platform, count]) =>
          `${count} on ${formatPlatformLabel(platform) ?? platform}`,
      ),
  );
  const scope =
    total >= PERFORMANCE_POST_LIMIT
      ? `The newest ${total} posts`
      : `${total} ${total === 1 ? 'post' : 'posts'}`;
  return `${scope}: ${platforms}. Ranked by likes, comments, shares and saves.`;
}

/**
 * Proactive agent tools: approval summary, performance, calendar, strategy bookkeeping.
 * Extracted from AgentToolExecutorService per #519.
 * discover_engagements is wired through TwitterService so X discovery never silently
 * returns empty for a missing trends endpoint (#2663). draft_engagement_reply lands
 * the drafted reply directly in the human review queue via
 * TurboRunService.createManualReviewTurboRun — no HTTP loopback.
 */
@Traced()
@Injectable()
export class AgentProactiveToolHandler {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly postsService: PostsService,
    @Optional() private readonly twitterService?: TwitterService,
    @Optional()
    private readonly turboRunService?: TurboRunService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly prisma?: PrismaService,
    @Optional()
    private readonly agentStrategiesService?: AgentStrategiesService,
    @Optional() private readonly brandAccessService?: BrandAccessService,
    @Optional() private readonly whatWorkedService?: WhatWorkedService,
  ) {}

  async getApprovalSummary(
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!this.turboRunService) {
      return {
        creditsUsed: 0,
        error: 'Batch generation service not available',
        success: false,
      };
    }

    const brandIds = actingKeyBrandIds(ctx);
    const result = await this.turboRunService.getTurboRuns(ctx.organizationId, {
      ...(brandIds ? { brandIds: [...brandIds] } : {}),
      limit: 50,
    });

    let totalPending = 0;
    let contentPending = 0;
    let engagementPending = 0;
    let oldestPendingAge = 0;

    for (const turboRun of result.items) {
      totalPending += turboRun.pendingCount ?? 0;
      // Aggregate counts based on source
      if (
        (turboRun as unknown as Record<string, unknown>).source === 'proactive'
      ) {
        engagementPending += turboRun.pendingCount ?? 0;
      } else {
        contentPending += turboRun.pendingCount ?? 0;
      }

      if (turboRun.createdAt) {
        const age =
          Date.now() - new Date(turboRun.createdAt as string).getTime();
        if (age > oldestPendingAge && (turboRun.pendingCount ?? 0) > 0) {
          oldestPendingAge = age;
        }
      }
    }

    const oldestPendingHours = Math.round(oldestPendingAge / 3600000);

    return {
      creditsUsed: 0,
      data: {
        contentPending,
        engagementPending,
        oldestPendingHours,
        totalTurboRuns: result.total,
        totalPending,
      },
      success: true,
    };
  }

  async analyzePerformance(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const days = params.days ?? 30;
    if (
      typeof days !== 'number' ||
      !Number.isInteger(days) ||
      days < 1 ||
      days > 90
    ) {
      return {
        creditsUsed: 0,
        error: 'days must be an integer from 1 to 90',
        success: false,
      };
    }
    if (!this.prisma) {
      return {
        creditsUsed: 0,
        error: 'Performance analytics unavailable',
        success: false,
      };
    }
    const startDate = new Date(Date.now() - days * 86400000);
    const rows = await this.prisma.postAnalytics.findMany({
      where: scopedWhere(ctx.organizationId, {
        date: { gte: startDate, lte: new Date() },
        ...hiddenYoutubeWhere('YOUTUBE'),
        post: scopedWhere(ctx.organizationId, {
          ...(ctx.brandId ? { brandId: ctx.brandId } : {}),
          ...(ctx.strategyId ? { agentStrategyId: ctx.strategyId } : {}),
          targetExecutionState: TargetExecutionState.PUBLISHED,
        }),
      }),
      include: {
        post: {
          select: { description: true, publicationDate: true, url: true },
        },
      },
      distinct: ['postId'],
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      take: PERFORMANCE_POST_LIMIT,
    });
    const byPlatform: Record<string, number> = {};
    for (const row of rows) {
      const platform = String(row.platform).toLowerCase();
      byPlatform[platform] = (byPlatform[platform] ?? 0) + 1;
    }
    const top = rows
      .map((row) => ({
        engagement:
          row.totalLikes + row.totalComments + row.totalShares + row.totalSaves,
        metrics: toStoredMetrics(
          {
            comments: row.totalComments,
            impressions: row.impressions ?? undefined,
            likes: row.totalLikes,
            saves: row.totalSaves,
            shares: row.totalShares,
            views: row.totalViews,
          },
          readRecordOrEmpty(row.metricAvailability),
        ),
        platform: String(row.platform).toLowerCase(),
        row,
      }))
      .sort((a, b) => b.engagement - a.engagement)
      .slice(0, 5);
    const topPerformers = top.map(({ engagement, metrics, platform, row }) => ({
      description: row.post.description,
      engagement,
      id: row.postId,
      impressions: row.impressions ?? null,
      platform,
      // Null when the platform gave no view count; X counts views for video only.
      views: metrics.views ?? null,
    }));
    const faces = await this.whatWorkedService?.readPostFaces(
      ctx.organizationId,
      top.map(({ row }) => row.postId),
    );
    const card: AgentPostListCardAction = {
      description: describePerformance(byPlatform, rows.length),
      emptyText: `No numbers yet for the last ${days} days. They appear once a published post has been live for a while.`,
      id: `performance-${ctx.brandId ?? ctx.organizationId}-${days}`,
      posts: top.map(({ metrics, platform, row }) => ({
        ...faces?.get(row.postId),
        ...metrics,
        id: row.postId,
        platform,
        ...(row.post.publicationDate
          ? { postedAt: row.post.publicationDate.toISOString() }
          : {}),
        source: 'own' as const,
        title:
          toPostTitle(stripHtmlToPlainText(row.post.description)) || 'Untitled',
        ...(row.post.url ? { url: row.post.url } : {}),
      })),
      primaryCta: {
        href: APP_ROUTES.ANALYTICS.OVERVIEW,
        label: 'Open analytics',
      },
      title: `Top posts, last ${days} days`,
      type: 'post_list_card',
    };
    return {
      creditsUsed: 0,
      data: {
        byPlatform,
        days,
        topPerformers,
        totalPosts: rows.length,
        samplingLimit: PERFORMANCE_POST_LIMIT,
      },
      nextActions: [card],
      success: true,
    };
  }

  async listStalledItems(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const windowDays = params.windowDays ?? STALLED_DEFAULT_WINDOW_DAYS;
    if (
      typeof windowDays !== 'number' ||
      !Number.isInteger(windowDays) ||
      windowDays < 1 ||
      windowDays > STALLED_MAX_WINDOW_DAYS
    ) {
      return {
        creditsUsed: 0,
        error: `windowDays must be an integer from 1 to ${STALLED_MAX_WINDOW_DAYS}`,
        success: false,
      };
    }
    const limit = params.limit ?? STALLED_DEFAULT_LIMIT;
    if (
      typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > STALLED_MAX_LIMIT
    ) {
      return {
        creditsUsed: 0,
        error: `limit must be an integer from 1 to ${STALLED_MAX_LIMIT}`,
        success: false,
      };
    }
    if (!this.prisma) {
      return {
        creditsUsed: 0,
        error: 'Stalled item detection unavailable',
        success: false,
      };
    }
    const requestedBrandId = readOptionalString(params.brandId);
    if (ctx.brandId && requestedBrandId && ctx.brandId !== requestedBrandId) {
      return {
        creditsUsed: 0,
        error: 'brandId does not match this conversation',
        success: false,
      };
    }
    const brandId = requestedBrandId ?? ctx.brandId;
    if (brandId && !ctx.brandId) {
      const brand = await this.prisma.brand.findFirst({
        where: scopedWhere(ctx.organizationId, { id: brandId }),
        select: { id: true },
      });
      if (!brand) {
        return {
          creditsUsed: 0,
          error: 'Brand was not found in this organization',
          success: false,
        };
      }
    }

    const now = new Date();
    // Last activity is never older than creation, so a post created inside the
    // window cannot be stalled. This keeps the read to the oldest candidates.
    const cutoff = new Date(now.getTime() - windowDays * 86_400_000);
    const rows = await this.prisma.post.findMany({
      where: scopedWhere(ctx.organizationId, {
        ...(brandId ? { brandId } : {}),
        createdAt: { lte: cutoff },
        parentId: null,
        targetExecutionState: {
          in: [
            TargetExecutionState.DRAFT,
            TargetExecutionState.SCHEDULED,
            TargetExecutionState.FAILED,
            TargetExecutionState.PAUSED,
          ],
        },
      }),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        brandId: true,
        createdAt: true,
        description: true,
        id: true,
        lastAttemptAt: true,
        platform: true,
        reviewDecision: true,
        reviewedAt: true,
        scheduledDate: true,
        targetError: true,
        targetExecutionState: true,
        userId: true,
      },
      take: STALLED_SCAN_LIMIT + 1,
    });
    const result = buildStalledItemsResult({
      isScanLimited: rows.length > STALLED_SCAN_LIMIT,
      limit,
      now,
      posts: rows.slice(0, STALLED_SCAN_LIMIT),
      windowDays,
    });
    return {
      creditsUsed: 0,
      data: {
        ...result,
        message:
          result.items.length === 0
            ? `Nothing has been stalled for ${windowDays} days or more. Stale Knowledge is reported by get_context_coverage.`
            : `${result.items.length} item${result.items.length === 1 ? '' : 's'} with no review, scheduling or publishing activity for ${windowDays} days or more. Edits do not count as activity. Stale Knowledge is reported by get_context_coverage.`,
      },
      success: true,
    };
  }

  /**
   * The upcoming queue for `get_posts {days}`. Every figure comes from the
   * database, not from the page of rows returned: `scheduledCount` and
   * `draftsCount` are counts, gap days are read from every queued post in the
   * window, and the rows are paged (`page`, `limit`, `hasMore`). Drafts are
   * counted and listed only with `includeDrafts`. Brand access is the rule the
   * list mode applies; `brandId` narrows to one brand.
   */
  async getContentCalendar(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const args = parseContentCalendarArgs(params);
    if (typeof args === 'string') {
      return { creditsUsed: 0, error: args, success: false };
    }

    const access = await this.resolveCalendarBrandScope(args.brandId, ctx);
    if (typeof access === 'string') {
      return { creditsUsed: 0, error: access, success: false };
    }

    const scope: Record<string, unknown> = {
      isDeleted: false,
      organizationId: ctx.organizationId,
      parentId: null,
      ...(args.brandId ? { brandId: args.brandId } : {}),
      ...(access.brandWhere ? { brand: { is: access.brandWhere } } : {}),
    };
    const read = (
      where: Record<string, unknown>,
      options: Parameters<PostsService['findAll']>[1],
      shape: Record<string, unknown>,
    ) =>
      this.postsService.findAll(
        { where: { ...scope, ...where }, ...shape },
        options,
        false,
      );
    const now = new Date();

    // Every queued post near the window, with only the columns the day
    // buckets need. It also gives the timezone the person scheduled in.
    const scan = await read(
      {
        scheduledDate: {
          gte: new Date(now.getTime() - 2 * 86_400_000),
          lt: new Date(now.getTime() + (args.days + 2) * 86_400_000),
        },
        targetExecutionState: { in: [...CALENDAR_ACTIVE_STATES] },
      },
      { limit: CALENDAR_DAY_SCAN_LIMIT, pagination: false },
      {
        select: {
          id: true,
          scheduledDate: true,
          targetExecutionState: true,
          timezone: true,
        },
      },
    );
    const scanned = (scan.docs ?? []) as unknown as CalendarPostDay[];
    const timezone = args.timezone ?? mostCommonTimezone(scanned);
    const window = buildCalendarWindow(now, args.days, timezone);
    const inWindow = { gte: window.start, lt: window.end };
    const include = agentPostPreviewInclude(ctx.organizationId);

    const [rows, scheduledOnly, drafts] = await Promise.all([
      read(
        {
          scheduledDate: inWindow,
          targetExecutionState: { in: CALENDAR_LISTED_STATES },
        },
        { limit: args.limit, page: args.page },
        { include, orderBy: { scheduledDate: 1, id: 1 } },
      ),
      read(
        {
          scheduledDate: inWindow,
          targetExecutionState: TargetExecutionState.SCHEDULED,
        },
        { limit: 1 },
        { select: { id: true } },
      ),
      read(
        { targetExecutionState: TargetExecutionState.DRAFT },
        args.includeDrafts
          ? { limit: args.limit, page: args.page }
          : { limit: 1 },
        args.includeDrafts
          ? { include, orderBy: { createdAt: -1, id: 1 } }
          : { select: { id: true } },
      ),
    ]);

    const serialize = (post: unknown) => {
      const row = post as Record<string, unknown>;
      return {
        ...serializeAgentPost(row),
        localDate: localDayKey(row.scheduledDate, timezone),
      };
    };
    // A scan that hit its cap may have left occupied days out, so it cannot
    // say which days are empty: report no gaps rather than false ones.
    const isScanComplete = scanned.length < CALENDAR_DAY_SCAN_LIMIT;
    const gapDays = isScanComplete ? findGapDays(window, scanned) : [];

    return {
      creditsUsed: 0,
      data: {
        dayKeys: window.dayKeys,
        days: args.days,
        draftsCount: drafts.totalDocs ?? 0,
        ...(args.includeDrafts
          ? {
              drafts: (drafts.docs ?? []).map(serialize),
              draftsHasMore: Boolean(drafts.hasNextPage),
            }
          : {}),
        gapDays,
        gapsCount: gapDays.length,
        gapsVerified: isScanComplete,
        hasMore: Boolean(rows.hasNextPage),
        limit: args.limit,
        page: args.page,
        scheduled: (rows.docs ?? []).map(serialize),
        scheduledCount: scheduledOnly.totalDocs ?? 0,
        timezone,
        totalCount: rows.totalDocs ?? 0,
        window: {
          end: window.end.toISOString(),
          start: window.start.toISOString(),
        },
      },
      success: true,
    };
  }

  /**
   * The brand filter of the list mode (cloud only) and, when `brandId` is
   * asked for, a check that this connection can reach that brand. Returns an
   * error message instead when either cannot be resolved.
   */
  private async resolveCalendarBrandScope(
    brandId: string | undefined,
    ctx: ToolExecutionContext,
  ): Promise<{ brandWhere?: Prisma.BrandWhereInput } | string> {
    let brandWhere: Prisma.BrandWhereInput | undefined;
    if (this.brandAccessService) {
      brandWhere = (await brandReadScope(this.brandAccessService, ctx)).brand
        ?.is;
    } else if (isCloudDeployment()) {
      return 'Content calendar is unavailable';
    }
    if (!brandId) return { brandWhere };
    if (!this.prisma) return 'Content calendar is unavailable';

    const brand = await this.prisma.brand.findFirst({
      select: { id: true },
      where: scopedWhere(ctx.organizationId, {
        id: brandId,
        ...(brandWhere ? { AND: [brandWhere] } : {}),
      }),
    });
    return brand ? { brandWhere } : 'Brand was not found for this connection';
  }

  async saveContentAgent(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const request = parseSaveContentAgentArgs(params);
    if (typeof request === 'string') {
      return { creditsUsed: 0, error: request, success: false };
    }
    if (!ctx.userId || !ctx.organizationId) {
      return {
        creditsUsed: 0,
        error: 'Authenticated user is required',
        success: false,
      };
    }
    const principal = resolveContentAgentPrincipal(
      ctx.scheduleAuthorityPrincipal ?? ctx.initiatingPrincipal,
      ctx.organizationId,
    );
    if (principal === 'foreign') {
      return {
        creditsUsed: 0,
        error: 'Schedule principal does not belong to this organization',
        success: false,
      };
    }
    if (!this.prisma || !this.agentStrategiesService) {
      return {
        creditsUsed: 0,
        error: 'Content agent save is unavailable',
        success: false,
      };
    }

    const brandId = request.brandId;
    if (ctx.brandId && brandId && ctx.brandId !== brandId) {
      return {
        creditsUsed: 0,
        error: 'brandId does not match this conversation',
        success: false,
      };
    }
    if (brandId) {
      const brand = await this.prisma.brand.findFirst({
        where: scopedWhere(ctx.organizationId, { id: brandId }),
      });
      if (!brand) {
        return {
          creditsUsed: 0,
          error: 'Brand was not found in this organization',
          success: false,
        };
      }
    }

    try {
      if (request.mode === 'create') {
        const created = await this.agentStrategiesService.create(
          buildContentAgentCreateInput({
            organizationId: ctx.organizationId,
            ...(principal ? { principal } : {}),
            request,
            userId: ctx.userId,
          }),
        );
        return {
          creditsUsed: 0,
          data: {
            ...describeCreatedContentAgent(created, request.autoPublish),
            scheduleBound: Boolean(principal),
          },
          success: true,
        };
      }

      const existing = await this.agentStrategiesService.findOneById(
        request.strategyId,
        ctx.organizationId,
      );
      if (!existing) {
        return {
          creditsUsed: 0,
          error: 'Content agent was not found',
          success: false,
        };
      }
      if (
        request.brandId &&
        existing.brandId &&
        request.brandId !== existing.brandId
      ) {
        return {
          creditsUsed: 0,
          error: 'brandId does not match this content agent',
          success: false,
        };
      }
      if (ctx.brandId && existing.brandId && ctx.brandId !== existing.brandId) {
        return {
          creditsUsed: 0,
          error: 'brandId does not match this conversation',
          success: false,
        };
      }
      const updated = await this.agentStrategiesService.patch(
        request.strategyId,
        buildContentAgentUpdateInput({
          ...(principal ? { principal } : {}),
          request,
        }),
      );
      return {
        creditsUsed: 0,
        data: {
          ...(request.autoPublish !== undefined
            ? {
                autoPublishEnabled: request.autoPublish,
                autonomyMode: request.autoPublish
                  ? AgentAutonomyMode.AUTO_PUBLISH
                  : AgentAutonomyMode.SUPERVISED,
              }
            : {}),
          brandId: updated.brandId,
          id: updated.id,
          label: updated.label,
          mode: 'updated',
          scheduleBound: Boolean(principal),
        },
        success: true,
      };
    } catch (error: unknown) {
      const message =
        error instanceof ValidationException
          ? error.message
          : 'Could not save the content agent';
      this.loggerService.error(
        `${this.constructorName} saveContentAgent failed`,
        { error: message, organizationId: ctx.organizationId },
      );
      return { creditsUsed: 0, error: message, success: false };
    }
  }

  async updateStrategyState(
    params: Record<string, unknown>,
    _ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    // This is a bookkeeping tool — the actual state update happens
    // atomically in WorkflowExecutionsService.completeExecution using persisted consumed-credit evidence.
    // Here we just acknowledge the summary for the thread record.
    return {
      creditsUsed: 0,
      data: {
        contentGenerated: (params.contentGenerated as number) || 0,
        engagementsFound: (params.engagementsFound as number) || 0,
        recorded: true,
        repliesDrafted: (params.repliesDrafted as number) || 0,
        summary: params.summary as string,
      },
      success: true,
    };
  }

  async discoverEngagements(
    params: Record<string, unknown>,
    _ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const keywords = params.keywords as string[];
    const platform = params.platform as string;
    const limit = (params.limit as number) || 20;

    if (!keywords?.length || !platform) {
      return {
        creditsUsed: 0,
        error: 'keywords and platform are required',
        success: false,
      };
    }

    const query = keywords.join(' OR ');

    // X is first-class: call Twitter search directly (no dangling trends route).
    if (platform === 'twitter' || platform === 'x') {
      const twitterService = this.resolveTwitterService();
      if (!twitterService) {
        return {
          creditsUsed: 0,
          error: 'X integration is unavailable right now.',
          success: false,
        };
      }

      try {
        const tweets = await twitterService.searchRecentTweets(query, {
          maxResults: Math.min(Math.max(limit, 5), 25),
          sortOrder: 'relevancy',
        });

        return {
          creditsUsed: 1,
          data: {
            count: tweets.length,
            platform: 'twitter',
            posts: tweets.map((tweet) => ({
              author: tweet.authorUsername,
              content: tweet.text,
              engagement: tweet.engagement,
              id: tweet.id,
              url: buildTwitterStatusUrl(tweet.id, tweet.authorUsername),
            })),
            query,
          },
          success: true,
        };
      } catch (error: unknown) {
        const message = mapTwitterApiError(error);
        this.loggerService.error(
          `${this.constructorName} discoverEngagements X search failed`,
          { error: message, query },
        );
        return {
          creditsUsed: 0,
          error: message,
          success: false,
        };
      }
    }

    // No trends-search endpoint exists for non-X platforms yet — report the
    // gap instead of round-tripping through a route that was never built.
    return {
      creditsUsed: 0,
      error: `Engagement discovery is not configured for platform "${platform}".`,
      success: false,
    };
  }

  private resolveTwitterService(): TwitterService | undefined {
    if (this.twitterService) {
      return this.twitterService;
    }
    return resolveOptionalProvider(this.moduleRef, TwitterService);
  }

  async draftEngagementReply(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!this.turboRunService) {
      return {
        creditsUsed: 0,
        error: 'Batch generation service not available',
        success: false,
      };
    }

    const targetPostId = readOptionalString(params.targetPostId);
    const replyContent = readOptionalString(params.replyContent);
    const platform = parsePlatform(params.platform);

    if (!targetPostId || !replyContent || !platform) {
      return {
        creditsUsed: 0,
        error: 'targetPostId, replyContent, and platform are required',
        success: false,
      };
    }

    const brandId = readOptionalString(params.brandId) ?? ctx.brandId;
    if (!brandId) {
      return {
        creditsUsed: 0,
        error: 'Brand is required for engagement drafts.',
        success: false,
      };
    }

    const dto: CreateManualReviewTurboRunDto = {
      brandId,
      items: [
        {
          caption: replyContent,
          format: 'post',
          platform,
          targetAuthor: readOptionalString(params.targetAuthor),
          targetPostContent: readOptionalString(params.targetPostContent),
          targetPostId,
          targetPostUrl: readOptionalString(params.targetPostUrl),
          type: 'engagement',
        },
      ],
    };

    try {
      const turboRun = await this.turboRunService.createManualReviewTurboRun(
        dto,
        ctx.userId,
        ctx.organizationId,
      );

      return {
        creditsUsed: 1,
        data: {
          turboRunId: turboRun.id,
          message:
            'Reply draft is ready for review. Nothing posts until you approve it.',
          platform,
          targetPostId,
        },
        success: true,
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.loggerService.error(
        `${this.constructorName} draftEngagementReply failed`,
        { error: message, targetPostId },
      );
      return {
        creditsUsed: 0,
        error: message,
        success: false,
      };
    }
  }
}
