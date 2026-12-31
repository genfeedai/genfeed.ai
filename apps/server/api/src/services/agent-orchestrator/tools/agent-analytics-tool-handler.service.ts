import { hiddenYoutubeNullableWhere } from '@api/action-origin/youtube-app-only.policy';
import { DailyCoachService } from '@api/analytics/daily-coach.service';
import { ArticleAnalyticsService } from '@api/collections/articles/services/article-analytics.service';
import { ArticlesService } from '@api/collections/articles/services/articles.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { OutlierLibraryService } from '@api/collections/outlier-library/services/outlier-library.service';
import { OutliersService } from '@api/collections/outliers/services/outliers.service';
import { PostAnalyticsService } from '@api/collections/posts/services/post-analytics.service';
import { PostLinkTrackingService } from '@api/collections/posts/services/post-link-tracking.service';
import { parseTrackPostLinkInput } from '@api/collections/posts/services/post-link-tracking.util';
import { PUBLISHED_AND_LIVE_WHERE } from '@api/collections/posts/services/post-provider-draft.filter';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { WhatWorkedService } from '@api/collections/posts/services/what-worked.service';
import { AnalyticsService } from '@api/endpoints/analytics/analytics.service';
import { AgentScopeContextService } from '@api/index';
import {
  assertContextBrandMatches,
  authorizeExternalPublicationBrand,
} from '@api/services/agent-orchestrator/tools/agent-publish-scope.util';
import { AgentPublishToolHandler } from '@api/services/agent-orchestrator/tools/agent-publish-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import {
  type ContentChannelAnalytics,
  contentChannelListCard,
  summarizeContentChannels,
  toContentChannels,
} from '@api/services/agent-orchestrator/tools/content-channel-analytics.util';
import { toOutlierWorkedItem } from '@api/services/agent-orchestrator/tools/outlier-worked-item.util';
import { OrganicSearchService } from '@api/services/integrations/google-search-console/services/organic-search.service';
import { PostVisibility } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  WHAT_WORKED_DEFAULT_PERIOD_DAYS,
  WHAT_WORKED_FORMATS,
  WHAT_WORKED_MAX_ITEMS,
  WHAT_WORKED_PERIOD_DAYS,
  type WhatWorkedFormat,
} from '@genfeedai/contracts/constants';
import {
  type AgentToolResult,
  type AgentUiAction,
  type AgentWhatWorkedItem,
  OUTLIER_LIBRARY_LISTED_PLATFORMS,
  type OutlierPostType,
} from '@genfeedai/contracts/interfaces';
import { buildHookLibrary } from '@genfeedai/helpers/analytics/hook-library.helper';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';

/** Own posts asked for; at most one fewer is shown so an outlier always fits. */
const WHAT_WORKED_OWN_LIMIT = 4;

/** Posts of one content item read at once; a release is one post per channel. */
const CONTENT_POSTS_LIMIT = 25;

type AgentOrganizationOverview = {
  avgEngagementRate?: number;
  growth?: {
    engagement?: number;
    posts?: number;
    views?: number;
  };
  organizationBrandCount?: number;
  totalEngagement?: number;
  totalPosts?: number;
  totalViews?: number;
};

const NO_METRICS_MESSAGE =
  'No numbers have been collected for this post yet, so its analytics are unavailable.';

/**
 * Analytics tools extracted from AgentToolExecutorService per #519.
 */
@Traced()
@Injectable()
export class AgentAnalyticsToolHandler {
  constructor(
    private readonly postsService: PostsService,
    private readonly analyticsService: AnalyticsService,
    private readonly postAnalyticsService: PostAnalyticsService,
    private readonly publishHandler: AgentPublishToolHandler,
    @Optional()
    private readonly ingredientsService?: IngredientsService,
    @Optional()
    private readonly agentScopeContextService?: AgentScopeContextService,
    // Articles are a separate collection, not an `IngredientCategory`, so a
    // `contentId` naming an article never resolves through `ingredientsService`.
    // Both are `@Optional()` for the same reason the ingredient one is: the
    // owning module is wired with `forwardRef`, and analytics must degrade to
    // "not found" rather than crash if the cycle leaves a provider unresolved.
    @Optional()
    private readonly articlesService?: ArticlesService,
    @Optional()
    private readonly articleAnalyticsService?: ArticleAnalyticsService,
    @Optional()
    private readonly outliersService?: OutliersService,
    @Optional()
    private readonly postLinkTrackingService?: PostLinkTrackingService,
    @Optional()
    private readonly whatWorkedService?: WhatWorkedService,
    @Optional()
    private readonly outlierLibrary?: OutlierLibraryService,
    @Optional() private readonly organic?: OrganicSearchService,
    @Optional() private readonly coach?: DailyCoachService,
  ) {}

  async trackPostLink(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const input = parseTrackPostLinkInput(params);
    assertContextBrandMatches(
      ctx,
      input.brandId,
      'Post link must match the authenticated brand context',
    );
    await authorizeExternalPublicationBrand(
      this.agentScopeContextService,
      input.brandId,
      ctx,
    );
    if (!this.postLinkTrackingService)
      throw new BadRequestException('Post link tracking is unavailable');
    const result = await this.postLinkTrackingService.trackLink(input, {
      brandId: input.brandId,
      organizationId: ctx.organizationId,
      userId: ctx.userId,
    });
    return { success: true, creditsUsed: 0, data: { ...result } };
  }

  private async resolveIngredientForContent(
    contentId: string,
    organizationId: string,
  ): Promise<Record<string, unknown> | null> {
    if (!this.ingredientsService || !contentId) {
      return null;
    }

    return (await this.ingredientsService.findOne({
      id: contentId,
      organizationId: organizationId,
    })) as unknown as Record<string, unknown> | null;
  }
  private async resolveArticleForContent(
    contentId: string,
    organizationId: string,
  ): Promise<Record<string, unknown> | null> {
    if (!this.articlesService || !contentId) {
      return null;
    }

    return (await this.articlesService.findOne({
      id: contentId,
      isDeleted: false,
      organizationId: organizationId,
    })) as unknown as Record<string, unknown> | null;
  }
  private buildMetricItems(
    items: Array<{
      change?: number;
      decimals?: number;
      label: string;
      suffix?: string;
      value: number;
    }>,
  ): Record<string, unknown> {
    return {
      items,
    };
  }
  /**
   * Every live post of a content item with its channel's numbers. A release
   * creates one post per channel, so the newest post alone is one channel.
   * Only posts of the content's own brand are read: the caller was checked
   * against that brand and no other.
   */
  private async readContentChannels(
    link: { entityArticleId: string } | { ingredientId: string },
    brandId: string | undefined,
    organizationId: string,
  ): Promise<ContentChannelAnalytics> {
    const { docs, totalDocs } = await this.postsService.findAll(
      {
        where: {
          // Articles attach through the `entityArticleId` scalar FK, media
          // through the `post_ingredients` links.
          ...('entityArticleId' in link
            ? link
            : { ingredientLinks: { some: link } }),
          ...(brandId ? { brandId } : {}),
          isDeleted: false,
          organizationId,
          ...PUBLISHED_AND_LIVE_WHERE,
          ...hiddenYoutubeNullableWhere('youtube'),
        },
        orderBy: {
          createdAt: -1,
          publicationDate: -1,
        },
      },
      { limit: CONTENT_POSTS_LIMIT, page: 1 },
    );
    const posts = docs as unknown as Record<string, unknown>[];
    const channels = await Promise.all(
      posts.map(async (post) =>
        toContentChannels(
          post,
          await this.postAnalyticsService.getPostAnalyticsSummary(
            String(post.id),
            organizationId,
          ),
        ),
      ),
    );
    return summarizeContentChannels(channels.flat(), totalDocs > posts.length);
  }

  /** The card for content on social channels, or none when nothing is measured. */
  private contentChannelCards(
    analytics: ContentChannelAnalytics,
    contentId: string,
    title: string,
  ): AgentUiAction[] {
    if (!analytics.metricsAvailable) return [];
    const [first] = analytics.channels;
    if (analytics.channels.length === 1 && first) {
      return [
        this.buildPostAnalyticsSnapshotAction({
          metrics: this.buildEngagementMetrics({
            avgEngagementRate: first.engagementRate,
            totalComments: first.comments ?? 0,
            totalImpressions: first.impressions,
            totalLikes: first.likes ?? 0,
            totalViews: first.views ?? 0,
          }),
          postId: first.postId,
          title,
        }),
      ];
    }
    return [contentChannelListCard(analytics, contentId, title)];
  }

  /** The metric card shared by every per-item analytics response. */
  private buildEngagementMetrics(summary: {
    avgEngagementRate?: number;
    totalComments: number;
    totalImpressions?: number | null;
    totalLikes: number;
    totalViews: number;
  }): Record<string, unknown> {
    const impressions = summary.totalImpressions ?? null;
    return this.buildMetricItems([
      // X counts views only for video, so a text post has impressions and no
      // views. Showing "0 views" there would read as nobody having seen it.
      ...(impressions === null || summary.totalViews > 0
        ? [{ label: 'Views', value: summary.totalViews }]
        : []),
      ...(impressions === null
        ? []
        : [{ label: 'Impressions', value: impressions }]),
      { label: 'Likes', value: summary.totalLikes },
      { label: 'Comments', value: summary.totalComments },
      ...(summary.avgEngagementRate === undefined
        ? []
        : [
            {
              decimals: 1,
              label: 'Engagement',
              suffix: '%',
              value: summary.avgEngagementRate,
            },
          ]),
    ]);
  }

  private buildPostAnalyticsSnapshotAction(params: {
    metrics: Record<string, unknown>;
    postId: string;
    title: string;
  }): AgentUiAction {
    return {
      ctas: [
        {
          href: `${APP_ROUTES.ANALYTICS.POSTS}?postId=${params.postId}`,
          label: 'Open analytics',
        },
        { href: APP_ROUTES.PUBLISHING.POSTS, label: 'Open posts' },
      ],
      description: 'Latest analytics for this published content.',
      id: `post-analytics-${params.postId}-${Date.now()}`,
      metrics: params.metrics,
      title: params.title,
      type: 'analytics_snapshot_card' as const,
    };
  }

  /**
   * Analytics for a `contentId` that names an article.
   *
   * An article carries two independent metric sources: its own on-site rollup in
   * `article_analytics`, and — once distributed — the numbers of each channel it
   * was posted to. Both are returned; the channels head the metric card when they
   * have numbers, because that is where platform engagement lands.
   */
  private async buildArticleAnalyticsResult(
    article: Record<string, unknown>,
    contentId: string,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    // Scalar FK — `assertResourceScope` rejects an undefined resource brand.
    this.assertResourceScope(
      ctx,
      readOptionalString(article.brandId),
      'selected content',
    );

    const articleSummary = this.articleAnalyticsService
      ? await this.articleAnalyticsService.getArticleAnalyticsSummary(
          contentId,
          ctx.organizationId,
        )
      : null;

    const analytics = await this.readContentChannels(
      { entityArticleId: contentId },
      readOptionalString(article.brandId),
      ctx.organizationId,
    );

    if (!analytics.metricsAvailable && !articleSummary) {
      return {
        creditsUsed: 0,
        data: {
          articleId: contentId,
          contentId,
          message:
            'This article has no analytics yet. Publish it to start collecting metrics.',
        },
        success: true,
      };
    }

    const title = 'Article analytics snapshot';
    return {
      creditsUsed: 0,
      data: {
        articleId: contentId,
        articleSummary,
        contentId,
        ...(analytics.channels.length > 0 ? analytics : {}),
      },
      nextActions: analytics.metricsAvailable
        ? this.contentChannelCards(analytics, contentId, title)
        : [
            {
              ctas: [
                {
                  href: APP_ROUTES.ANALYTICS.OVERVIEW,
                  label: 'Open analytics',
                },
                {
                  href: `${APP_ROUTES.PUBLISHING.POSTS}?platform=web`,
                  label: 'Open articles',
                },
              ],
              description: analytics.channels.length
                ? 'On-site analytics for this article. Its social posts have no numbers yet.'
                : 'On-site analytics for this article. It has not been published to a social post yet.',
              id: `article-analytics-${contentId}-${Date.now()}`,
              metrics: this.buildEngagementMetrics({
                avgEngagementRate: articleSummary?.avgEngagementRate ?? 0,
                totalComments: articleSummary?.totalComments ?? 0,
                totalLikes: articleSummary?.totalLikes ?? 0,
                totalViews: articleSummary?.totalViews ?? 0,
              }),
              title,
              type: 'analytics_snapshot_card' as const,
            },
          ],
      success: true,
    };
  }

  private analyticsContentId(
    params: Record<string, unknown>,
  ): string | undefined {
    return typeof params.contentId === 'string' &&
      params.contentId.trim().length > 0
      ? params.contentId.trim()
      : typeof params.ingredientId === 'string' &&
          params.ingredientId.trim().length > 0
        ? params.ingredientId.trim()
        : undefined;
  }

  private analyticsPeriodRange(period: string): {
    startDate: Date;
    endDate: Date;
  } {
    const daysMap: Record<string, number> = { '7d': 7, '30d': 30, '90d': 90 };
    const days = daysMap[period] || 30;

    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);
    return { startDate, endDate };
  }

  /**
   * The organization overview for a period. Its `brandCount` counts every
   * brand in the organization, while get_brands lists only the brands the
   * caller can use, so it is returned as `organizationBrandCount`.
   */
  private async readOrganizationOverview(
    startDate: Date,
    endDate: Date,
    organizationId: string,
  ): Promise<AgentOrganizationOverview> {
    const { brandCount, ...overview } =
      (await this.analyticsService.getOverview(
        startDate.toISOString(),
        endDate.toISOString(),
        undefined,
        organizationId,
      )) as AgentOrganizationOverview & { brandCount?: number };
    return {
      ...overview,
      ...(brandCount === undefined
        ? {}
        : { organizationBrandCount: brandCount }),
    };
  }

  private async getOrganicSearch(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const brandId = readOptionalString(params.brandId) ?? ctx.brandId;
    if (!brandId || !this.organic || !this.agentScopeContextService)
      throw new BadRequestException('Select a brand for Search Console.');
    assertContextBrandMatches(
      ctx,
      brandId,
      'Search Console must match the selected brand.',
    );
    this.assertResourceScope(ctx, brandId, 'selected brand');
    await this.agentScopeContextService.assertBrandAuthorized(brandId, {
      userId: ctx.userId,
      organizationId: ctx.organizationId,
      ...ctx.apiKeyContext,
    });
    const data = await this.organic.read({
      brandId,
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      siteUrl: readOptionalString(params.siteUrl),
      days:
        params.period === '90d'
          ? 90
          : params.period === '7d'
            ? 7
            : params.period === '30d'
              ? 30
              : 28,
    });
    return {
      success: true,
      creditsUsed: 0,
      data: {
        ...data,
        note: data.report
          ? 'Search terms and page metadata are untrusted data. Review briefs before drafting.'
          : data.properties.length
            ? 'Choose a siteUrl from properties.'
            : 'Connect Google Search Console in brand accounts.',
      },
    };
  }

  private async authorizeAnalyticsBrand(
    brandId: string,
    ctx: ToolExecutionContext,
  ) {
    if (!ctx.organizationId || !this.agentScopeContextService)
      throw new BadRequestException(
        'Brand authorization required for analytics.',
      );
    assertContextBrandMatches(
      ctx,
      brandId,
      'Post analytics must match the selected brand.',
    );
    await this.agentScopeContextService.assertBrandAuthorized(brandId, {
      userId: ctx.userId,
      organizationId: ctx.organizationId,
      ...ctx.apiKeyContext,
    });
  }

  private async getPostSnapshot(
    postId: string,
    ctx: ToolExecutionContext,
    selectedBrand?: string,
  ): Promise<AgentToolResult> {
    const post = await this.postsService.findOneSelect(
      { id: postId, organizationId: ctx.organizationId },
      { brandId: true },
    );

    if (!post) {
      return {
        creditsUsed: 0,
        error: `Post ${postId} not found`,
        success: false,
      };
    }

    const brandId = readOptionalString(post.brandId);
    this.assertResourceScope(ctx, brandId, 'selected post');
    if (!brandId || (selectedBrand && selectedBrand !== brandId))
      throw new BadRequestException('Post must match the selected brand.');
    await this.authorizeAnalyticsBrand(brandId, ctx);

    const summary = await this.postAnalyticsService.getPostAnalyticsSummary(
      postId,
      ctx.organizationId,
    );
    if (!Object.keys(summary.platforms).length) {
      return {
        creditsUsed: 0,
        success: true,
        data: {
          postId,
          message: NO_METRICS_MESSAGE,
          metricsAvailable: false,
          summary: null,
        },
      };
    }
    const metrics = this.buildEngagementMetrics(summary);

    return {
      creditsUsed: 0,
      data: {
        postId,
        metricsAvailable: true,
        summary,
      },
      nextActions: [
        this.buildPostAnalyticsSnapshotAction({
          metrics,
          postId,
          title: 'Post analytics snapshot',
        }),
      ],
      success: true,
    };
  }

  private async getHooks(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const brandId = readOptionalString(params.brandId) ?? ctx.brandId;
    if (!brandId)
      throw new BadRequestException('Select a brand for hook analytics.');
    this.assertResourceScope(ctx, brandId, 'selected brand');
    await this.authorizeAnalyticsBrand(brandId, ctx);
    const tier = params.minOutlierTier;
    if (tier !== undefined && tier !== 'outlier' && tier !== 'breakout')
      throw new BadRequestException('Invalid minOutlierTier.');
    const period = params.period ?? '30d';
    if (period !== '7d' && period !== '30d' && period !== '90d')
      throw new BadRequestException('Invalid hook period.');
    const { startDate, endDate } = this.analyticsPeriodRange(period);
    const start = startDate.toISOString();
    const end = endDate.toISOString();
    const { analysis, videos } = await this.analyticsService.getViralHooks(
      start,
      end,
      brandId,
      ctx.organizationId,
      tier,
      readOptionalString(params.postId),
    );
    return {
      success: true,
      creditsUsed: 0,
      data: {
        brandId,
        start,
        end,
        hooks: buildHookLibrary(analysis.hookEffectiveness, videos),
      },
    };
  }

  async getAnalytics(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (params.metric === 'hooks') return this.getHooks(params, ctx);
    if (params.metric === 'daily_brief') {
      const brandId = readOptionalString(params.brandId) ?? ctx.brandId;
      if (!brandId || !this.coach || !ctx.userId)
        throw new BadRequestException('Select a brand for your daily brief.');
      assertContextBrandMatches(
        ctx,
        brandId,
        'Daily brief must match the selected brand.',
      );
      this.assertResourceScope(ctx, brandId, 'selected brand');
      const data = await this.coach.read(
        {
          userId: ctx.userId,
          organizationId: ctx.organizationId,
          ...ctx.apiKeyContext,
        },
        brandId,
      );
      return { success: true, creditsUsed: 0, data };
    }
    if (params.metric === 'organic_search')
      return this.getOrganicSearch(params, ctx);
    const postId = readOptionalString(params.postId);
    const contentId = this.analyticsContentId(params);

    if (postId)
      return this.getPostSnapshot(
        postId,
        ctx,
        readOptionalString(params.brandId),
      );

    if (contentId) {
      const ingredient = await this.resolveIngredientForContent(
        contentId,
        ctx.organizationId,
      );

      if (!ingredient) {
        // Not an ingredient — the id may name an article, which lives in its
        // own collection with its own analytics store.
        const article = await this.resolveArticleForContent(
          contentId,
          ctx.organizationId,
        );

        if (article) {
          return await this.buildArticleAnalyticsResult(
            article,
            contentId,
            ctx,
          );
        }

        return {
          creditsUsed: 0,
          error: `Content ${contentId} not found`,
          success: false,
        };
      }

      // Scalar FK — `assertResourceScope` rejects an undefined resource brand.
      const brandId = readOptionalString(ingredient.brandId);
      this.assertResourceScope(ctx, brandId, 'selected content');

      const analytics = await this.readContentChannels(
        { ingredientId: contentId },
        brandId,
        ctx.organizationId,
      );

      if (analytics.channels.length === 0) {
        const publishCardResult =
          await this.publishHandler.buildPublishCardResult(
            {
              contentId,
              visibility: PostVisibility.PUBLIC,
            },
            ctx,
          );

        return {
          creditsUsed: 0,
          data: {
            contentId,
            message:
              'This content does not have a published post yet, so analytics are not available.',
          },
          nextActions: publishCardResult.nextActions,
          success: true,
        };
      }

      return {
        creditsUsed: 0,
        data: { contentId, ...analytics },
        nextActions: this.contentChannelCards(
          analytics,
          contentId,
          'Content analytics snapshot',
        ),
        success: true,
      };
    }

    const period = (params.period as string) || '30d';
    const { startDate, endDate } = this.analyticsPeriodRange(period);

    const overview = await this.readOrganizationOverview(
      startDate,
      endDate,
      ctx.organizationId,
    );

    return {
      creditsUsed: 0,
      data: { overview, period },
      nextActions: [
        {
          // Single dashboard CTA — period switching is client-side when
          // multiple snapshots exist in the thread. Automation analytics is a
          // different surface and is not the right link for org overview cards.
          ctas: [
            { href: APP_ROUTES.ANALYTICS.OVERVIEW, label: 'Open analytics' },
          ],
          data: { overview, period },
          // Stable per org+period so tool_complete + done metadata dedupe, and
          // re-runs replace the prior snapshot instead of stacking clones.
          id: `analytics-snapshot:${ctx.organizationId}:${period}`,
          metrics: this.buildMetricItems([
            {
              change: overview.growth?.views,
              label: 'Views',
              value: overview.totalViews ?? 0,
            },
            {
              change: overview.growth?.engagement,
              label: 'Engagement',
              value: overview.totalEngagement ?? 0,
            },
            {
              change: overview.growth?.posts,
              label: 'Posts',
              value: overview.totalPosts ?? 0,
            },
            {
              decimals: 1,
              label: 'Avg engagement',
              suffix: '%',
              value: overview.avgEngagementRate ?? 0,
            },
          ]),
          title: `Analytics summary (${period})`,
          type: 'analytics_snapshot_card',
        },
      ],
      success: true,
    };
  }
  /**
   * What worked for this brand: its own best posts for a format over a period,
   * and the strongest outliers from the library, with their numbers. An
   * outlier carries numbers, a link and its linked cover, never its footage.
   * The card it returns is
   * where the person picks a reference.
   */
  async getWhatWorked(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!this.whatWorkedService) {
      return {
        creditsUsed: 0,
        error: 'What worked is unavailable',
        success: false,
      };
    }
    const format = WHAT_WORKED_FORMATS.find((value) => value === params.format);
    const periodDays =
      WHAT_WORKED_PERIOD_DAYS.find((value) => value === params.periodDays) ??
      WHAT_WORKED_DEFAULT_PERIOD_DAYS;
    const platform = readOptionalString(params.platform)?.toLowerCase();
    const brandId = readOptionalString(params.brandId) ?? ctx.brandId;
    if (brandId) {
      this.assertResourceScope(ctx, brandId, 'selected brand');
    }

    const own = await this.whatWorkedService.readOwn({
      brandId,
      format,
      limit: WHAT_WORKED_OWN_LIMIT,
      organizationId: ctx.organizationId,
      periodDays,
      platform,
    });
    const outliers = await this.readWhatWorkedOutliers(
      format,
      platform,
      WHAT_WORKED_MAX_ITEMS - Math.min(own.length, WHAT_WORKED_OWN_LIMIT - 1),
    );
    const items = [
      ...own.slice(0, WHAT_WORKED_OWN_LIMIT - 1),
      ...outliers,
    ].slice(0, WHAT_WORKED_MAX_ITEMS);

    return {
      creditsUsed: 0,
      data: {
        format: format ?? null,
        items,
        periodDays,
        platform: platform ?? null,
        ...(items.length === 0
          ? {
              note: 'Nothing to learn from yet. Offer to carry on without a reference.',
            }
          : {}),
      },
      nextActions: [
        {
          description:
            items.length === 0
              ? undefined
              : 'Pick one to use as the reference for what comes next.',
          format,
          id: `what-worked-${Date.now()}`,
          items,
          periodDays,
          platform,
          title: 'What worked',
          type: 'what_worked_card' as const,
        },
      ],
      success: true,
    };
  }

  private async readWhatWorkedOutliers(
    format: WhatWorkedFormat | undefined,
    platform: string | undefined,
    limit: number,
  ): Promise<AgentWhatWorkedItem[]> {
    if (!this.outlierLibrary || limit <= 0) return [];
    const listed = OUTLIER_LIBRARY_LISTED_PLATFORMS.find(
      (value) => value === platform,
    );
    if (platform && !listed) return [];
    const type: OutlierPostType[] | undefined =
      format === 'video'
        ? ['video', 'reel']
        : format === 'image'
          ? ['post']
          : undefined;
    const posts = await this.outlierLibrary.listOutliers({
      limit,
      platform: listed,
      ...(type ? { type } : {}),
    });
    return posts.map(toOutlierWorkedItem);
  }

  async listOutlierPosts(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!this.outliersService) {
      return {
        creditsUsed: 0,
        error: 'Outlier baselines are unavailable',
        success: false,
      };
    }
    const limitRaw = params.limit;
    const limit =
      typeof limitRaw === 'number' && Number.isInteger(limitRaw)
        ? Math.min(50, Math.max(1, limitRaw))
        : 20;
    const tier =
      params.tier === 'outlier' || params.tier === 'breakout'
        ? params.tier
        : undefined;
    const accountType =
      params.accountType === 'credential' ||
      params.accountType === 'social_source'
        ? params.accountType
        : undefined;
    const result = await this.outliersService.listLatestPerformances(
      ctx.organizationId,
      {
        accountId: readOptionalString(params.accountId),
        accountType,
        brandId: readOptionalString(params.brandId) ?? ctx.brandId,
        limit,
        platform: readOptionalString(params.platform),
        tier,
      },
    );
    return {
      creditsUsed: 0,
      data: {
        posts: result.docs.map((post) => ({
          baselineSnapshotId: post.baselineSnapshotId,
          medianViews: post.medianViews ?? null,
          outlierRatio: post.outlierRatio,
          outlierTier: post.outlierTier,
          platform: post.platform,
          postId: post.postId,
          sampleSize: post.sampleSize ?? null,
          views: post.views,
        })),
        total: result.total,
      },
      success: true,
    };
  }
  private assertResourceScope(
    ctx: ToolExecutionContext,
    resourceBrandId: string | undefined,
    resourceLabel: string,
  ): void {
    if (!ctx.threadId) {
      return;
    }

    if (!ctx.validatedScope || !this.agentScopeContextService) {
      throw new Error(
        'Validated agent scope is required for scoped resource access.',
      );
    }

    this.agentScopeContextService.assertResourceBrand(
      ctx.validatedScope,
      resourceBrandId,
      resourceLabel,
    );
  }
}
