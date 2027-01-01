import {
  hiddenYoutubeWhere,
  withoutHiddenYoutube,
} from '@api/action-origin/youtube-app-only.policy';
import {
  POST_STATUS_SELECT,
  projectPostState,
} from '@api/collections/posts/services/post-document-projection.util';
import { orderedPostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import {
  type TurboRunConfig,
  type TurboRunItemFull,
  type TurboRunWithConfig,
} from '@api/services/turbo-run/turbo-run.types';
import { resolveDraftText } from '@api/services/turbo-run/turbo-run-review-items.util';
import { fromPrismaTurboRunStatus } from '@api/services/turbo-run/turbo-run-status-prisma.mapper';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  IngredientCategory,
  PersistedReviewDecision,
  PostStatus,
  PublishApprovalStatus,
  ReviewDecision,
  TurboRunItemStatus,
} from '@genfeedai/contracts';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import type {
  ITurboRunItem,
  ITurboRunItemPostMedia,
  ITurboRunReviewEvent,
  ITurboRunReviewEventReviewer,
  ITurboRunSummary,
} from '@genfeedai/contracts/interfaces';
import type { Ingredient, Post } from '@genfeedai/prisma';
import { serializeTurboRunItemAssignee } from '@genfeedai/serializers';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

type PostAnalyticsSummary = {
  analyticsRows: number;
  avgEngagementRate: number;
  totalComments: number;
  totalLikes: number;
  totalSaves: number;
  totalShares: number;
  totalViews: number;
};

type LinkedPostAnalytics = {
  engagementRate: number;
  platform: string;
  postId: string;
  totalComments: number;
  totalLikes: number;
  totalSaves: number;
  totalShares: number;
  totalViews: number;
};

interface ReviewerMemberRecord {
  organizationId: string;
  user: {
    avatar: string | null;
    firstName: string | null;
    handle: string;
    id: string;
    isDeleted: boolean;
    lastName: string | null;
    name: string | null;
  };
}

function isPublished(status: PostStatus | undefined): boolean {
  return (
    status === PostStatus.PUBLIC ||
    status === PostStatus.PRIVATE ||
    status === PostStatus.UNLISTED
  );
}

/** The remix hand-off marks a remix that was made for an ad. */
function isAdDraft(item: TurboRunItemFull): boolean {
  return Boolean(item.contentRunId) && item.publishIntent === 'campaign';
}

/** Where the post itself goes and when, as it stands now. */
function toPostTarget(
  post: Pick<Post, 'credentialId' | 'platform' | 'scheduledDate'> | undefined,
): Pick<
  ITurboRunItem,
  'postCredentialId' | 'postPlatform' | 'postScheduledDate'
> {
  return {
    postCredentialId: post?.credentialId ?? undefined,
    postPlatform: post?.platform ?? undefined,
    postScheduledDate: post?.scheduledDate?.toISOString(),
  };
}

/** The first media on the post now; its link is signed with the response. */
function toPostMedia(
  post:
    | {
        ingredientLinks?: { ingredient: Pick<Ingredient, 'category' | 'id'> }[];
      }
    | undefined,
): ITurboRunItemPostMedia | undefined {
  const ingredient = post?.ingredientLinks?.[0]?.ingredient;
  return ingredient
    ? {
        ingredientId: ingredient.id,
        isVideo: ingredient.category === IngredientCategory.VIDEO,
        url: null,
      }
    : undefined;
}

@Traced()
@Injectable()
export class TurboRunSummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly publishApprovalsService: PublishApprovalsService,
  ) {}

  async toTurboRunSummary(
    turboRun: TurboRunWithConfig,
  ): Promise<ITurboRunSummary> {
    const [summary] = await this.toTurboRunSummaries([turboRun]);
    return summary;
  }

  async toTurboRunSummaries(
    turboRuns: TurboRunWithConfig[],
  ): Promise<ITurboRunSummary[]> {
    const turboRunItemsById = new Map(
      turboRuns.map((turboRun) => [turboRun.id, turboRun.items]),
    );
    const { analyticsMap, linkedPostMap, memberIdentityMap } =
      await this.loadSummaryRelations(turboRuns, turboRunItemsById);

    return turboRuns.map((turboRun) => {
      const turboRunConfig = (turboRun.config ?? {}) as TurboRunConfig;
      const turboRunItems = withoutHiddenYoutube(
        turboRunItemsById.get(turboRun.id) ?? [],
        (item) =>
          (item.postId && linkedPostMap.get(item.postId)?.platform) ||
          item.platform,
      );
      const pendingCount = this.countPendingItems(turboRunItems);

      return {
        brandId: turboRun.brandId ?? '',
        completedAt: turboRunConfig.completedAt,
        completedCount: turboRunConfig.completedCount ?? 0,
        contentMix: this.resolveContentMix(turboRunConfig),
        createdAt: turboRun.createdAt.toISOString(),
        failedCount: turboRunConfig.failedCount ?? 0,
        id: turboRun.id,
        learningSignals: turboRunConfig.learningSignals,
        items: turboRunItems.map((item) => {
          const linkedPost = item.postId
            ? linkedPostMap.get(item.postId)
            : undefined;
          // A canonical post can be edited and scheduled again under the same ID.
          // News items must prove their own pin before reading its current receipt.
          const approval = linkedPost?.publishApproval;
          const isNews = Boolean(item.opportunitySourceUrl);
          const matchesRevision =
            item.reviewDecision === ReviewDecision.APPROVED &&
            !!item.versionPinId &&
            linkedPost?.reviewDecision === PersistedReviewDecision.APPROVED &&
            linkedPost.reviewVersionPinId === item.versionPinId &&
            !!approval &&
            approval.postId === item.postId &&
            approval.artifactVersionPinId === item.versionPinId &&
            (!item.publishApproval || item.publishApproval.id === approval.id);
          const receipt =
            !isNews ||
            (matchesRevision &&
              approval?.status === PublishApprovalStatus.PUBLISHED)
              ? linkedPost
              : undefined;
          let publishApproval = isNews ? undefined : item.publishApproval;
          if (!publishApproval && approval && (!isNews || matchesRevision)) {
            publishApproval =
              this.publishApprovalsService.toPublicInterface(approval);
          }
          const status = linkedPost
            ? projectPostState(linkedPost).status
            : undefined;
          const analytics = item.postId
            ? analyticsMap.get(item.postId)
            : undefined;

          const assigneeId = item.assigneeId ?? null;
          const assignee = assigneeId
            ? memberIdentityMap.get(
                this.reviewerKey(turboRun.organizationId, assigneeId),
              )
            : undefined;

          return {
            assignee: assignee
              ? serializeTurboRunItemAssignee(assignee)
              : undefined,
            assigneeId: assigneeId || undefined,
            turboRunId: turboRun.id,
            caption: resolveDraftText(linkedPost, item.caption),
            contentRunId: item.contentRunId,
            createdAt: item.createdAt ?? turboRun.createdAt.toISOString(),
            error: item.error,
            format: item.format,
            gateOverallScore: item.gateOverallScore,
            gateReasons: item.gateReasons ?? [],
            id: item.id,
            isAdDraft: isAdDraft(item),
            mediaUrl: item.mediaUrl,
            opportunitySourceType: item.opportunitySourceType,
            opportunitySourceUrl: item.opportunitySourceUrl,
            opportunityTopic: item.opportunityTopic,
            platform: item.platform,
            postAvgEngagementRate: analytics?.avgEngagementRate,
            postExternalId: receipt?.externalId ?? undefined,
            postGenerationId: linkedPost?.generationId ?? undefined,
            postId: item.postId,
            postMedia: toPostMedia(linkedPost),
            postLastAttemptAt: linkedPost?.lastAttemptAt?.toISOString(),
            postPromptUsed: linkedPost?.promptUsed ?? undefined,
            postPublishedAt: receipt?.publishedAt?.toISOString(),
            postRetryCount: linkedPost?.retryCount,
            ...toPostTarget(linkedPost),
            postStatus: receipt || !isPublished(status) ? status : undefined,
            postTotalComments: analytics?.totalComments,
            postTotalLikes: analytics?.totalLikes,
            postTotalSaves: analytics?.totalSaves,
            postTotalShares: analytics?.totalShares,
            postTotalViews: analytics?.totalViews,
            postUrl: receipt?.url ?? undefined,
            prompt: item.prompt,
            reviewDecision: item.reviewDecision,
            reviewEvents: this.toReviewEvents(
              item,
              turboRun.organizationId,
              memberIdentityMap,
            ),
            reviewedAt: item.reviewedAt,
            reviewFeedback: item.reviewFeedback,
            rejectionReason: item.rejectionReason,
            publishApproval,
            scheduledDate: item.scheduledDate,
            sourceActionId: item.sourceActionId,
            sourceWorkflowId: item.sourceWorkflowId,
            sourceWorkflowName: item.sourceWorkflowName,
            status: item.status,
            engagementAction: item.engagementAction,
            targetAuthor: item.targetAuthor,
            targetPostContent: item.targetPostContent,
            targetPostId: item.targetPostId,
            targetPostUrl: item.targetPostUrl,
            type: item.type,
            versionPinId:
              item.versionPinId ??
              (isNews
                ? undefined
                : (linkedPost?.reviewVersionPinId ?? undefined)),
            variantId: item.variantId,
            workflowExecutionId: item.workflowExecutionId,
          };
        }),
        pendingCount,
        platforms: withoutHiddenYoutube(
          turboRunConfig.platforms ?? [],
          (platform) => platform,
        ),
        status: fromPrismaTurboRunStatus(String(turboRun.status)),
        totalCount: turboRunConfig.totalCount ?? turboRunItems.length,
      };
    });
  }

  private async loadSummaryRelations(
    turboRuns: TurboRunWithConfig[],
    turboRunItemsById: Map<string, TurboRunItemFull[]>,
  ) {
    const postIds = this.collectPostIds(turboRunItemsById);
    const organizationIds = this.collectOrganizationIds(turboRuns);
    const reviewerIds = this.collectReviewerIds(turboRunItemsById);
    const assigneeIds = this.collectAssigneeIds(turboRunItemsById);

    const linkedPosts =
      postIds.length > 0
        ? await this.prisma.post.findMany({
            select: {
              ...POST_STATUS_SELECT,
              credentialId: true,
              description: true,
              generationId: true,
              id: true,
              ingredientLinks: {
                ...orderedPostIngredientLinks({
                  select: { category: true, id: true },
                }),
                take: 1,
              },
              lastAttemptAt: true,
              platform: true,
              promptUsed: true,
              retryCount: true,
              reviewDecision: true,
              reviewedAt: true,
              reviewFeedback: true,
              reviewVersionPinId: true,
              scheduledDate: true,
              publishApproval: true,
              url: true,
            },
            where: {
              id: { in: postIds },
              isDeleted: false,
              organizationId: { in: organizationIds },
            },
          })
        : [];

    const linkedAnalytics =
      postIds.length > 0
        ? await this.prisma.postAnalytics.findMany({
            select: {
              engagementRate: true,
              platform: true,
              postId: true,
              totalComments: true,
              totalLikes: true,
              totalSaves: true,
              totalShares: true,
              totalViews: true,
            },
            where: {
              organizationId: { in: organizationIds },
              postId: { in: postIds },
              isDeleted: false,
              AND: [hiddenYoutubeWhere('YOUTUBE')],
            },
          })
        : [];
    const analyticsMap = this.buildAnalyticsMap(linkedAnalytics);
    const linkedPostMap = new Map(linkedPosts.map((post) => [post.id, post]));
    const memberIdentityMap = await this.loadMemberIdentityMap(
      organizationIds,
      [...new Set([...reviewerIds, ...assigneeIds])],
    );
    return { analyticsMap, linkedPostMap, memberIdentityMap };
  }

  private collectOrganizationIds(turboRuns: TurboRunWithConfig[]): string[] {
    return [...new Set(turboRuns.map((turboRun) => turboRun.organizationId))];
  }

  private collectPostIds(
    turboRunItemsById: Map<string, TurboRunItemFull[]>,
  ): string[] {
    return [
      ...new Set(
        [...turboRunItemsById.values()]
          .flat()
          .flatMap((item) => (item.postId ? [item.postId] : [])),
      ),
    ];
  }

  private resolveContentMix({
    contentMix,
  }: TurboRunConfig): ITurboRunSummary['contentMix'] {
    return {
      carouselPercent: contentMix?.carouselPercent ?? 10,
      imagePercent: contentMix?.imagePercent ?? 60,
      reelPercent: contentMix?.reelPercent ?? 5,
      storyPercent: contentMix?.storyPercent ?? 0,
      videoPercent: contentMix?.videoPercent ?? 25,
    };
  }

  private countPendingItems(turboRunItems: TurboRunItemFull[]): number {
    return turboRunItems.filter(
      (item) =>
        item.status === TurboRunItemStatus.PENDING ||
        item.status === TurboRunItemStatus.PROCESSING,
    ).length;
  }

  private collectReviewerIds(
    turboRunItemsById: Map<string, TurboRunItemFull[]>,
  ): string[] {
    return [
      ...new Set(
        [...turboRunItemsById.values()]
          .flat()
          .flatMap((item) =>
            (item.reviewEvents ?? []).flatMap((event) =>
              event.reviewerId ? [event.reviewerId] : [],
            ),
          ),
      ),
    ];
  }

  private collectAssigneeIds(
    turboRunItemsById: Map<string, TurboRunItemFull[]>,
  ): string[] {
    return [
      ...new Set(
        [...turboRunItemsById.values()]
          .flat()
          .flatMap((item) => (item.assigneeId ? [item.assigneeId] : [])),
      ),
    ];
  }

  private async loadMemberIdentityMap(
    organizationIds: string[],
    userIds: string[],
  ): Promise<Map<string, ReviewerMemberRecord['user']>> {
    if (userIds.length === 0) {
      return new Map();
    }

    const members = (await this.prisma.member.findMany({
      select: {
        organizationId: true,
        user: {
          select: {
            avatar: true,
            firstName: true,
            handle: true,
            id: true,
            isDeleted: true,
            lastName: true,
            name: true,
          },
        },
      },
      where: {
        isActive: true,
        isDeleted: false,
        organizationId: { in: organizationIds },
        userId: { in: userIds },
      },
    })) as unknown as ReviewerMemberRecord[];

    return new Map(
      members
        .filter((member) => !member.user.isDeleted)
        .map((member) => [
          this.reviewerKey(member.organizationId, member.user.id),
          member.user,
        ]),
    );
  }

  private toReviewEvents(
    item: TurboRunItemFull,
    organizationId: string,
    memberIdentityMap: Map<string, ReviewerMemberRecord['user']>,
  ): ITurboRunReviewEvent[] {
    return (item.reviewEvents ?? []).map((event) => ({
      decision: event.decision,
      feedback: event.feedback,
      rejectionReason: event.rejectionReason,
      reviewedAt: event.reviewedAt,
      reviewer: event.reviewerId
        ? this.toReviewEventReviewer(
            memberIdentityMap.get(
              this.reviewerKey(organizationId, event.reviewerId),
            ),
          )
        : undefined,
      reviewerId: event.reviewerId,
      versionPinId: event.versionPinId,
    }));
  }

  private buildAnalyticsMap(
    linkedAnalytics: LinkedPostAnalytics[],
  ): Map<string, PostAnalyticsSummary> {
    const analyticsMap = new Map<string, PostAnalyticsSummary>();
    for (const row of linkedAnalytics) {
      const engagementRate = areDerivedMetricsPermitted(row.platform)
        ? row.engagementRate
        : 0;
      const existing = analyticsMap.get(row.postId);
      if (!existing) {
        analyticsMap.set(row.postId, {
          analyticsRows: 1,
          avgEngagementRate: engagementRate,
          totalComments: row.totalComments,
          totalLikes: row.totalLikes,
          totalSaves: row.totalSaves,
          totalShares: row.totalShares,
          totalViews: row.totalViews,
        });
      } else {
        const analyticsRows = existing.analyticsRows + 1;
        analyticsMap.set(row.postId, {
          analyticsRows,
          avgEngagementRate:
            (existing.avgEngagementRate * existing.analyticsRows +
              engagementRate) /
            analyticsRows,
          totalComments: Math.max(existing.totalComments, row.totalComments),
          totalLikes: Math.max(existing.totalLikes, row.totalLikes),
          totalSaves: Math.max(existing.totalSaves, row.totalSaves),
          totalShares: Math.max(existing.totalShares, row.totalShares),
          totalViews: Math.max(existing.totalViews, row.totalViews),
        });
      }
    }
    return analyticsMap;
  }

  private reviewerKey(organizationId: string, userId: string): string {
    return `${organizationId}:${userId}`;
  }

  private toReviewEventReviewer(
    user: ReviewerMemberRecord['user'] | undefined,
  ): ITurboRunReviewEventReviewer | undefined {
    if (!user) {
      return undefined;
    }

    const assignee = serializeTurboRunItemAssignee(user);
    return {
      ...(user.avatar ? { avatar: user.avatar } : {}),
      ...assignee,
    };
  }
}
