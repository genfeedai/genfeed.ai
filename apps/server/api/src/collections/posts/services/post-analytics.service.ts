import {
  assertPlatformAvailable,
  hiddenYoutubeWhere,
} from '@api/action-origin/youtube-app-only.policy';
import type { AnalyticsCollectionAuthorization } from '@api/analytics/analytics-collection-action.types';
import {
  admitAnalyticsCollection,
  isAnalyticsCollectionAuthorizationFailure,
} from '@api/analytics/analytics-collection-authorization';
import { assertExposureCollectionScope } from '@api/analytics/services/analytics-exposure-source.util';
import {
  LearningCheckpointService,
  learningCheckpointCollection,
} from '@api/collections/content-learning/services/learning-checkpoint.service';
import { learningHash } from '@api/collections/content-learning/services/learning-operation.service';
import {
  parseLearningPublicationSourceV1,
  resolveLearningPublicationSourceV1,
} from '@api/collections/content-learning/services/learning-publication-source.helper';
import { captureAndDetectPostExposureObservation } from '@api/collections/outliers/services/breakout-collected-signal.util';
import { BreakoutRemixOfferService } from '@api/collections/outliers/services/breakout-remix-offer.service';
import { enqueueDetectedBreakoutResponseAfterCommit } from '@api/collections/outliers/services/breakout-response-execution-queue.util';
import { OutliersService } from '@api/collections/outliers/services/outliers.service';
import { loadPostExposurePublication } from '@api/collections/outliers/services/post-exposure-observation.util';
import { CreatePostAnalyticsDto } from '@api/collections/posts/dto/create-post-analytics.dto';
import { PostAnalyticsEntity } from '@api/collections/posts/entities/post-analytics.entity';
import { resolvePostAnalyticsOwner } from '@api/collections/posts/services/post-analytics-owner.util';
import {
  CREDENTIAL_PLATFORM,
  type InstagramPostMetrics,
  type LinkedInPostMetrics,
  type MastodonPostMetrics,
  mapBreakoutExposureMetrics,
  mapDailyPostMetrics,
  mapInstagramPostMetrics,
  mapLinkedInPostMetrics,
  mapMastodonPostMetrics,
  mapRedditPostMetrics,
  mapTikTokPostMetrics,
  mapTwitterPostMetrics,
  mapYouTubePostMetrics,
  snapshotEngagementRate,
  type TikTokPostMetrics,
  type TwitterPostMetrics,
  type UpdateTodayAnalyticsMetrics,
  type YouTubePostMetrics,
} from '@api/collections/posts/services/post-analytics-platform-metrics';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { CONTENT_LEARNING_ACTION_IDS } from '@api/collections/workflows/templates/content-learning-workflows.template';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  fromPrismaCredentialPlatform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import type {
  AnalyticsPersistenceContext,
  BreakoutPublicationSourceInput,
  BreakoutPublicationSourceV1,
} from '@genfeedai/contracts/interfaces';
import { type LearningMetrics } from '@genfeedai/contracts/interfaces/analytics/content-learning.interface';
import type { LearningPublicationSourceV1 } from '@genfeedai/contracts/interfaces/analytics/outlier-persistence.interface';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import type {
  CredentialPlatform,
  PostAnalytics,
  Prisma,
} from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

type AnalyticsSummaryRow = Pick<
  PostAnalytics,
  | 'engagementRate'
  | 'impressions'
  | 'totalComments'
  | 'totalLikes'
  | 'totalSaves'
  | 'totalShares'
  | 'totalViews'
> &
  Partial<
    Pick<PostAnalytics, 'linkedInMemberStatistics' | 'redditUpvoteRatio'>
  > & { platform: string };

@Traced()
@Injectable()
export class PostAnalyticsService extends BaseService<
  PostAnalytics,
  CreatePostAnalyticsDto,
  Partial<CreatePostAnalyticsDto>
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,

    private readonly postsService: PostsService,
    private readonly outliersService: OutliersService,
    private readonly checkpoints: LearningCheckpointService,
    private readonly workflowQueue: WorkflowExecutionQueueService,
    @Optional() private readonly remixOffers?: BreakoutRemixOfferService,
  ) {
    super(prisma, 'postAnalytics', logger);
  }

  async prepareLearningObservation(
    input: Pick<
      LearningPublicationSourceV1,
      | 'organizationId'
      | 'brandId'
      | 'credentialId'
      | 'postId'
      | 'platform'
      | 'externalId'
    >,
  ): Promise<LearningPublicationSourceV1 | null> {
    const source = await resolveLearningPublicationSourceV1(
      this.prisma,
      input.organizationId,
      input.postId,
    );
    return source &&
      source.organizationId === input.organizationId &&
      source.brandId === input.brandId &&
      source.credentialId === input.credentialId &&
      source.postId === input.postId &&
      source.platform === input.platform &&
      source.externalId === input.externalId
      ? source
      : null;
  }
  async prepareExposureObservation(
    input: BreakoutPublicationSourceInput,
  ): Promise<BreakoutPublicationSourceV1 | null> {
    return loadPostExposurePublication(this.prisma, input);
  }

  private async persistExposureObservation(
    postId: string,
    platform: CredentialPlatform,
    metrics: UpdateTodayAnalyticsMetrics,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    const observation = context.exposureObservation;
    // Breakout evidence needs a native actor; ordinary actor-less collection records none.
    if (!observation || !authorization) return;
    const { source } = observation;
    assertExposureCollectionScope(
      context,
      postId,
      fromPrismaCredentialPlatform(platform),
    );
    const exposures = mapBreakoutExposureMetrics(metrics, source.platform);
    // Evidence is brand-scoped: the actor must still reach this brand, not just the org.
    const admit = () =>
      admitAnalyticsCollection(
        authorization,
        source.organizationId,
        source.brandId,
      );
    await admit();
    const result = await this.prisma.$transaction(
      async (tx) => {
        await admit();
        return captureAndDetectPostExposureObservation(tx, {
          ...observation,
          exposures,
          isPinned:
            metrics.isPinned ?? metrics.learningMetrics?.isPinned ?? null,
          isPromoted:
            metrics.isPromoted ?? metrics.learningMetrics?.isPaid ?? null,
        });
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
    if (result.status !== 'captured' && result.status !== 'replayed')
      throw new Error(`Exposure observation held: ${result.status}`);
    // Only after the observation and detection commit, and only for this bound actor.
    await enqueueDetectedBreakoutResponseAfterCommit(
      {
        logger: this.logger,
        prisma: this.prisma,
        queue: this.workflowQueue,
      },
      authorization.initiatingActor,
      source,
    );
    // The offer is free and independent of the organization's spend opt-in above.
    await this.remixOffers?.offerAfterCommit(
      authorization.initiatingActor,
      source,
    );
  }
  private async persistLearningObservation(
    postId: string,
    platform: CredentialPlatform,
    metrics: UpdateTodayAnalyticsMetrics,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    const observation = context.learningObservation;
    const source = parseLearningPublicationSourceV1(
      observation?.publicationSource,
    );
    if (
      !metrics.learningMetrics ||
      !observation ||
      !source ||
      source.organizationId !== context.organizationId ||
      source.brandId !== context.brandId ||
      source.credentialId !== context.credentialId ||
      source.postId !== postId ||
      source.platform !== fromPrismaCredentialPlatform(platform) ||
      typeof observation.sourceAttemptId !== 'string' ||
      !observation.sourceAttemptId.trim() ||
      !(observation.requestStartedAt instanceof Date) ||
      !Number.isFinite(observation.requestStartedAt.getTime()) ||
      !(observation.receivedAt instanceof Date) ||
      !Number.isFinite(observation.receivedAt.getTime())
    )
      return;
    await admitAnalyticsCollection(authorization);
    const checkpoint = await this.checkpoints.capture({
      organizationId: context.organizationId,
      postId,
      credentialId: context.credentialId,
      format: 'text',
      objective: 'engagement',
      publishedAt: new Date(source.publishedAt),
      requestStartedAt: observation.requestStartedAt,
      receivedAt: observation.receivedAt,
      sourceAttemptId: observation.sourceAttemptId,
      learningMetrics: metrics.learningMetrics,
      publicationSource: source,
    });
    if (
      checkpoint?.validity !== 'valid' ||
      learningCheckpointCollection(checkpoint)?.outcome !== 'observed'
    )
      return;
    await this.queueMaterializationRefresh(context, authorization);
  }
  private async queueMaterializationRefresh(
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    try {
      await admitAnalyticsCollection(authorization);
      const account = await this.prisma.contentLearningAccount.findFirst({
        where: {
          organizationId: context.organizationId,
          brandId: context.brandId,
          credentialId: context.credentialId,
          isDeleted: false,
        },
        select: { epoch: true, evidenceRevision: true, mode: true },
      });
      if (
        !account ||
        account.mode === 'disabled' ||
        ![account.epoch, account.evidenceRevision].every(
          (value) =>
            Number.isInteger(value) && value >= 0 && value <= 2147483647,
        )
      )
        return;
      const bucket = Math.floor(Date.now() / 300000);
      await admitAnalyticsCollection(authorization);
      await this.workflowQueue.queueSystemWorkflow(
        {
          organizationId: context.organizationId,
          actionType: CONTENT_LEARNING_ACTION_IDS.RECONCILE,
          canonicalId: CONTENT_LEARNING_ACTION_IDS.RECONCILE,
          userId: authorization?.initiatingActor.userId,
          inputValues: {
            initiatingActor: authorization?.initiatingActor,
            credentialId: context.credentialId,
            materializationOnly: true,
            refreshBucket: bucket,
          },
          source: 'content-learning-analytics',
          canStandInForOwner: true,
        },
        'learning-materialize-' +
          learningHash([
            context.organizationId,
            context.credentialId,
            account.epoch,
            account.evidenceRevision,
            bucket,
          ]),
        { attempts: 3, dispatchClass: SystemWorkflowDispatchClass.BACKGROUND },
      );
    } catch (error: unknown) {
      if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
      this.logger.warn('learning_materialization_enqueue_failed', {
        organizationId: context.organizationId,
        brandId: context.brandId,
        credentialId: context.credentialId,
      });
    }
  }
  async refreshOutliers(context: AnalyticsPersistenceContext) {
    return this.outliersService.refresh({
      organizationId: context.organizationId,
      brandId: context.brandId,
      accountType: 'credential',
      accountId: context.credentialId,
    });
  }

  async updateTodayAnalytics(
    postId: string,
    platform: CredentialPlatform,
    metrics: UpdateTodayAnalyticsMetrics,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<PostAnalyticsEntity | null> {
    await admitAnalyticsCollection(authorization, context.organizationId);
    assertExposureCollectionScope(
      context,
      postId,
      fromPrismaCredentialPlatform(platform),
    );
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    const post = await this.postsService.findOne({
      id: postId,
      organizationId: context.organizationId,
      brandId: context.brandId,
      isDeleted: false,
    });
    await admitAnalyticsCollection(authorization);
    if (!post) {
      this.logger.error(`Post ${postId} not found for analytics update`);
      throw new Error('Analytics post not found in account scope');
    }

    // Analytics ownership always comes from canonical scalar foreign keys.
    const owner = resolvePostAnalyticsOwner(post, this.logger);
    if (!owner) {
      return null;
    }

    await admitAnalyticsCollection(authorization);
    const yesterdayAnalytics = await this.prisma.postAnalytics.findFirst({
      where: {
        date: yesterday,
        platform,
        postId,
        organizationId: owner.organizationId,
        isDeleted: false,
      },
    });

    const yDoc = yesterdayAnalytics as unknown as Record<string, number> | null;

    const increments = {
      totalCommentsIncrement:
        metrics.totalComments - (yDoc?.totalComments || 0),
      totalLikesIncrement: metrics.totalLikes - (yDoc?.totalLikes || 0),
      totalSavesIncrement: (metrics.totalSaves || 0) - (yDoc?.totalSaves || 0),
      totalSharesIncrement:
        (metrics.totalShares || 0) - (yDoc?.totalShares || 0),
      totalViewsIncrement: metrics.totalViews - (yDoc?.totalViews || 0),
    };

    const engagementRate = snapshotEngagementRate(metrics, platform);

    const credentialId = context.credentialId;
    if (
      !credentialId ||
      (metrics.credentialId && metrics.credentialId !== credentialId) ||
      (post.credentialId && post.credentialId !== credentialId)
    ) {
      throw new Error('Outlier analytics requires an unambiguous credential');
    }
    const account = {
      organizationId: owner.organizationId,
      brandId: owner.brandId,
      accountType: 'credential' as const,
      accountId: credentialId,
    };
    await admitAnalyticsCollection(authorization);
    await this.outliersService.authorize(account);
    const attributedMetrics = mapDailyPostMetrics(metrics, credentialId);
    await admitAnalyticsCollection(authorization);
    const credential = await this.prisma.credential.findFirst({
      where: {
        id: credentialId,
        organizationId: owner.organizationId,
        brandId: owner.brandId,
        isDeleted: false,
      },
      select: { platform: true },
    });
    if (
      !credential ||
      fromPrismaCredentialPlatform(credential.platform) !==
        fromPrismaCredentialPlatform(platform)
    )
      throw new Error('Outlier analytics credential is unavailable');
    const write = () =>
      this.prisma.postAnalytics.upsert({
        create: {
          brandId: owner.brandId,
          date: today,
          engagementRate,
          organizationId: owner.organizationId,
          platform,
          postId,
          userId: owner.userId,
          ...attributedMetrics,
          ...increments,
        } as Prisma.PostAnalyticsUncheckedCreateInput,
        update: {
          engagementRate,
          ...attributedMetrics,
          ...increments,
        } as Prisma.PostAnalyticsUpdateInput,
        where: {
          postId_platform_date: { date: today, platform, postId },
          organizationId: owner.organizationId,
          isDeleted: false,
        },
      });

    const result = await this.upsertDailySnapshot(write, authorization);
    await this.persistExposureObservation(
      postId,
      platform,
      metrics,
      context,
      authorization,
    );
    await this.persistLearningObservation(
      postId,
      platform,
      metrics,
      context,
      authorization,
    );
    await admitAnalyticsCollection(authorization);
    return result ? new PostAnalyticsEntity(result as PostAnalytics) : null;
  }

  private async upsertDailySnapshot(
    write: () => Promise<PostAnalytics>,
    authorization?: AnalyticsCollectionAuthorization,
  ) {
    await admitAnalyticsCollection(authorization);
    try {
      return await write();
    } catch (error: unknown) {
      // A concurrent collector can insert the daily row between Prisma's
      // scoped lookup and create. Retry once with the same ownership filters.
      if (!isRecord(error) || error.code !== 'P2002') throw error;
      await admitAnalyticsCollection(authorization);
      return write();
    }
  }

  /** A captured reply's numbers belong to its comment, whose id names it then. */
  async getPostAnalyticsSummary(
    postId: string,
    organizationId: string,
    isReply = false,
  ): Promise<{
    redditUpvoteRatio?: number;
    linkedInMemberStatistics?: Prisma.JsonValue;
    /** What X shows as "views". Null when no platform reported it. */
    totalImpressions: number | null;
    totalViews: number;
    totalLikes: number;
    totalComments: number;
    totalShares: number;
    totalSaves: number;
    avgEngagementRate: number;
    platforms: Record<
      string,
      {
        totalImpressions: number | null;
        totalViews: number;
        totalLikes: number;
        totalComments: number;
        totalShares: number;
        totalSaves: number;
        engagementRate: number;
      }
    >;
  }> {
    const allDocs: AnalyticsSummaryRow[] = isReply
      ? (
          await this.prisma.socialMessageAnalytics.findMany({
            orderBy: { date: 'desc' },
            where: scopedWhere(organizationId, { socialMessageId: postId }),
          })
        ).map((row) => ({
          ...row,
          platform: toPrismaCredentialPlatform(row.platform) ?? row.platform,
        }))
      : await this.prisma.postAnalytics.findMany({
          orderBy: { date: 'desc' },
          where: scopedWhere(organizationId, {
            postId,
            ...hiddenYoutubeWhere('YOUTUBE'),
          }),
        });

    const platformMap = new Map<
      string,
      {
        comments: number;
        engagementRate: number;
        impressions: number | null;
        likes: number;
        saves: number;
        shares: number;
        views: number;
      }
    >();

    for (const doc of allDocs) {
      const existing = platformMap.get(doc.platform);
      if (existing) {
        // Take max values for totals
        existing.views = Math.max(existing.views, doc.totalViews);
        existing.likes = Math.max(existing.likes, doc.totalLikes);
        existing.comments = Math.max(existing.comments, doc.totalComments);
        existing.shares = Math.max(existing.shares, doc.totalShares);
        existing.saves = Math.max(existing.saves, doc.totalSaves);
        if (doc.impressions != null) {
          existing.impressions = Math.max(
            existing.impressions ?? 0,
            doc.impressions,
          );
        }
      } else {
        platformMap.set(doc.platform, {
          comments: doc.totalComments,
          // Snapshots are cumulative and sorted newest first: the first one
          // carries the current rate, and averaging in older days skews it.
          engagementRate: doc.engagementRate,
          impressions: doc.impressions ?? null,
          likes: doc.totalLikes,
          saves: doc.totalSaves,
          shares: doc.totalShares,
          views: doc.totalViews,
        });
      }
    }

    const platforms: Record<
      string,
      {
        totalImpressions: number | null;
        totalViews: number;
        totalLikes: number;
        totalComments: number;
        totalShares: number;
        totalSaves: number;
        engagementRate: number;
      }
    > = {};

    let totalImpressions: number | null = null;
    let totalViews = 0;
    let totalLikes = 0;
    let totalComments = 0;
    let totalShares = 0;
    let totalSaves = 0;
    let totalEngagement = 0;

    for (const [platform, data] of platformMap.entries()) {
      platforms[platform] = {
        engagementRate: data.engagementRate,
        totalComments: data.comments,
        totalImpressions: data.impressions,
        totalLikes: data.likes,
        totalSaves: data.saves,
        totalShares: data.shares,
        totalViews: data.views,
      };

      if (data.impressions !== null) {
        totalImpressions = (totalImpressions ?? 0) + data.impressions;
      }
      totalViews += data.views;
      totalLikes += data.likes;
      totalComments += data.comments;
      totalShares += data.shares;
      totalSaves += data.saves;
      totalEngagement += data.engagementRate;
    }

    const platformCount = platformMap.size;
    const redditUpvoteRatio = allDocs.find(
      (row) => row.platform === 'REDDIT',
    )?.redditUpvoteRatio;
    const linkedInMemberStatistics = allDocs.find(
      (row) => row.platform === 'LINKEDIN',
    )?.linkedInMemberStatistics;

    return {
      ...(redditUpvoteRatio != null ? { redditUpvoteRatio } : {}),
      ...(linkedInMemberStatistics ? { linkedInMemberStatistics } : {}),
      avgEngagementRate:
        platformCount > 0 ? totalEngagement / platformCount : 0,
      platforms,
      totalComments,
      totalImpressions,
      totalLikes,
      totalSaves,
      totalShares,
      totalViews,
    };
  }

  async getAnalyticsByDateRange(
    postId: string,
    startDate: Date,
    endDate: Date,
    organizationId: string,
    platform?: string,
  ): Promise<PostAnalyticsEntity[]> {
    const where: Record<string, unknown> = {
      date: { gte: startDate, lte: endDate },
      postId,
    };

    if (platform) {
      assertPlatformAvailable(platform);
      where.platform = platform;
    } else {
      Object.assign(where, hiddenYoutubeWhere('YOUTUBE'));
    }

    const results = await this.prisma.postAnalytics.findMany({
      orderBy: { date: 'asc' },
      where: scopedWhere(
        organizationId,
        where as Prisma.PostAnalyticsWhereInput,
      ),
    });

    return results.map((doc) => new PostAnalyticsEntity(doc as PostAnalytics));
  }

  async processTwitterAnalytics(
    postId: string,
    analytics: TwitterPostMetrics,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    try {
      await admitAnalyticsCollection(authorization);
      await this.updateTodayAnalytics(
        postId,
        CREDENTIAL_PLATFORM.TWITTER,
        mapTwitterPostMetrics(analytics),
        context,
        authorization,
      );

      this.logger.log(`Updated Twitter analytics for post ${postId}`);
    } catch (error: unknown) {
      if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
      this.logger.error(
        `Failed to process Twitter analytics for post ${postId}`,
        error,
      );
      throw error;
    }
  }

  /**
   * Process YouTube analytics from batch fetch and update post analytics
   */
  async processYouTubeAnalytics(
    postId: string,
    analytics: YouTubePostMetrics,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    try {
      await admitAnalyticsCollection(authorization);
      await this.updateTodayAnalytics(
        postId,
        CREDENTIAL_PLATFORM.YOUTUBE,
        mapYouTubePostMetrics(analytics),
        context,
        authorization,
      );

      this.logger.log(`Updated YouTube analytics for post ${postId}`);
    } catch (error: unknown) {
      if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
      this.logger.error(
        `Failed to process YouTube analytics for post ${postId}`,
        error,
      );
      throw error;
    }
  }

  /**
   * Process Instagram analytics and update post analytics
   */
  async processInstagramAnalytics(
    postId: string,
    analytics: InstagramPostMetrics,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    try {
      await admitAnalyticsCollection(authorization);
      await this.updateTodayAnalytics(
        postId,
        CREDENTIAL_PLATFORM.INSTAGRAM,
        mapInstagramPostMetrics(analytics),
        context,
        authorization,
      );

      this.logger.log(`Updated Instagram analytics for post ${postId}`);
    } catch (error: unknown) {
      if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
      this.logger.error(
        `Failed to process Instagram analytics for post ${postId}`,
        error,
      );
      throw error;
    }
  }

  /**
   * Process TikTok analytics and update post analytics
   */
  async processTikTokAnalytics(
    postId: string,
    analytics: TikTokPostMetrics,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    try {
      await admitAnalyticsCollection(authorization);
      await this.updateTodayAnalytics(
        postId,
        CREDENTIAL_PLATFORM.TIKTOK,
        mapTikTokPostMetrics(analytics),
        context,
        authorization,
      );

      this.logger.log(`Updated TikTok analytics for post ${postId}`);
    } catch (error: unknown) {
      if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
      this.logger.error(
        `Failed to process TikTok analytics for post ${postId}`,
        error,
      );
      throw error;
    }
  }

  /**
   * Process Pinterest analytics and update post analytics
   */
  async processPinterestAnalytics(
    postId: string,
    analytics: {
      learningMetrics?: LearningMetrics;
      isPinned?: boolean | null;
      isPromoted?: boolean | null;
      views?: number;
      impressions?: number;
      likes: number;
      comments: number;
      saves?: number;
      clicks?: number;
      engagementRate?: number;
    },
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    try {
      await admitAnalyticsCollection(authorization);
      await this.updateTodayAnalytics(
        postId,
        CREDENTIAL_PLATFORM.PINTEREST,
        {
          learningMetrics: analytics.learningMetrics,
          clicks: analytics.clicks ?? null,
          impressions: analytics.impressions ?? null,
          metricAvailability: {
            clicks: analytics.clicks == null ? 'unavailable' : 'observed',
            impressions:
              analytics.impressions == null ? 'unavailable' : 'observed',
            views: analytics.views == null ? 'unavailable' : 'observed',
          },
          totalComments: analytics.comments,
          totalLikes: analytics.likes,
          totalSaves: analytics.saves || 0,
          totalShares: 0,
          totalViews: analytics.views ?? 0,
        },
        context,
        authorization,
      );

      this.logger.log(`Updated Pinterest analytics for post ${postId}`);
    } catch (error: unknown) {
      if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
      this.logger.error(
        `Failed to process Pinterest analytics for post ${postId}`,
        error,
      );
      throw error;
    }
  }

  /**
   * Process LinkedIn analytics and update post analytics
   */
  async processLinkedInAnalytics(
    postId: string,
    analytics: LinkedInPostMetrics,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    try {
      await admitAnalyticsCollection(authorization);
      await this.updateTodayAnalytics(
        postId,
        CREDENTIAL_PLATFORM.LINKEDIN,
        mapLinkedInPostMetrics(analytics),
        context,
        authorization,
      );

      if (analytics.memberStatistics?.isAvailable === false) {
        this.logger.warn(
          `LinkedIn member statistics unavailable for post ${postId}: ${analytics.memberStatistics.reason ?? 'no reason given'}`,
        );
      }
      this.logger.log(`Updated LinkedIn analytics for post ${postId}`);
    } catch (error: unknown) {
      if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
      this.logger.error(
        `Failed to process LinkedIn analytics for post ${postId}`,
        error,
      );
      throw error;
    }
  }

  async processRedditAnalytics(
    postId: string,
    analytics: { score: number; comments: number; upvoteRatio?: number },
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    await admitAnalyticsCollection(authorization);
    await this.updateTodayAnalytics(
      postId,
      CREDENTIAL_PLATFORM.REDDIT,
      mapRedditPostMetrics(analytics),
      context,
      authorization,
    );
  }

  /**
   * Process Mastodon analytics and update post analytics
   * Note: Mastodon API does not expose view counts — views default to 0
   */
  async processMastodonAnalytics(
    postId: string,
    analytics: MastodonPostMetrics,
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    try {
      await admitAnalyticsCollection(authorization);
      await this.updateTodayAnalytics(
        postId,
        CREDENTIAL_PLATFORM.MASTODON,
        mapMastodonPostMetrics(analytics),
        context,
        authorization,
      );

      this.logger.log(`Updated Mastodon analytics for post ${postId}`);
    } catch (error: unknown) {
      if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
      this.logger.error(
        `Failed to process Mastodon analytics for post ${postId}`,
        error,
      );
      throw error;
    }
  }

  /**
   * Process Facebook analytics and update post analytics
   */
  async processFacebookAnalytics(
    postId: string,
    analytics: {
      learningMetrics?: LearningMetrics;
      isPinned?: boolean | null;
      isPromoted?: boolean | null;
      views: number;
      likes: number;
      comments: number;
      shares: number;
      reach?: number;
      impressions?: number;
      engagementRate?: number;
    },
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    try {
      await admitAnalyticsCollection(authorization);
      await this.updateTodayAnalytics(
        postId,
        CREDENTIAL_PLATFORM.FACEBOOK,
        {
          learningMetrics: analytics.learningMetrics,
          impressions: analytics.impressions ?? null,
          metricAvailability: {
            impressions:
              analytics.impressions == null ? 'unavailable' : 'observed',
            reach: analytics.reach == null ? 'unavailable' : 'observed',
            views:
              analytics.learningMetrics?.metrics.views?.availability ??
              'unavailable',
          },
          reach: analytics.reach ?? null,
          totalComments: analytics.comments,
          totalLikes: analytics.likes,
          totalShares: analytics.shares,
          totalViews: analytics.views,
        },
        context,
        authorization,
      );

      this.logger.log(`Updated Facebook analytics for post ${postId}`);
    } catch (error: unknown) {
      if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
      this.logger.error(
        `Failed to process Facebook analytics for post ${postId}`,
        error,
      );
      throw error;
    }
  }

  /**
   * Process Threads analytics and update post analytics
   */
  async processThreadsAnalytics(
    postId: string,
    analytics: {
      learningMetrics?: LearningMetrics;
      isPinned?: boolean | null;
      isPromoted?: boolean | null;
      views: number;
      likes: number;
      replies: number;
      reposts: number;
      quotes: number;
    },
    context: AnalyticsPersistenceContext,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    try {
      await admitAnalyticsCollection(authorization);
      await this.updateTodayAnalytics(
        postId,
        CREDENTIAL_PLATFORM.THREADS,
        {
          learningMetrics: analytics.learningMetrics,
          metricAvailability: {
            views:
              analytics.learningMetrics?.metrics.views?.availability ??
              'unavailable',
          },
          totalComments: analytics.replies,
          totalLikes: analytics.likes,
          totalShares: analytics.reposts + analytics.quotes,
          totalViews: analytics.views,
        },
        context,
        authorization,
      );

      this.logger.log(`Updated Threads analytics for post ${postId}`);
    } catch (error: unknown) {
      if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
      this.logger.error(
        `Failed to process Threads analytics for post ${postId}`,
        error,
      );
      throw error;
    }
  }
}
