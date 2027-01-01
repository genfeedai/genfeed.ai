import { CACHE_TAGS } from '@api/common/constants/cache-patterns.constants';
import { SERVER_TOKENS, type ServerPrisma } from '@api/server.dependencies';
import { CacheService } from '@api/services/cache/cache.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  TargetAnalyticsCollectionState,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { ANALYTICS_FAILURE_LIMIT } from '@genfeedai/contracts/constants';
import type {
  AnalyticsCollectionAttemptRef,
  AnalyticsCollectionFailedTarget,
  AnalyticsCollectionFailure,
  AnalyticsCollectionTargetRef,
  ServerAnalyticsCollectionState,
} from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { RECONNECT_RESOLVED_FAILURE_CODES } from '../analytics-collection-credential';
import {
  ANALYTICS_RETRY_DELAY_MS,
  ANALYTICS_WEEK_MS,
  type AnalyticsRetrySchedule,
  computeAnalyticsNextCollectAt,
  computeAnalyticsRetry,
} from '../analytics-next-collect-at';

export interface MarkAnalyticsCollectionPendingInput {
  attemptKey: string;
  requestedAt: Date;
  targets: AnalyticsCollectionTargetRef[];
}

export interface AnswerLiveCheckInput {
  isLive: boolean;
  organizationId: string;
  postId: string;
}

export interface StoredPostRef {
  organizationId: string;
  postId: string;
}

export interface ResumeAnalyticsAfterReconnectInput {
  brandId: string;
  credentialId: string;
  organizationId: string;
  platform: string;
  reconnectedAt: Date;
}

@Traced()
@Injectable()
export class PostAnalyticsCollectionStateService
  implements ServerAnalyticsCollectionState
{
  constructor(
    @Inject(SERVER_TOKENS.prisma)
    private readonly prisma: Pick<ServerPrisma, 'post'>,
    @Optional() private readonly cacheService?: CacheService,
  ) {}

  private async publicationById(
    organizationId: string,
    ids: string[],
  ): Promise<
    Map<
      string,
      { publishedAt: Date | null; removedFromPlatformAt: Date | null }
    >
  > {
    if (ids.length === 0) {
      return new Map();
    }
    const rows = await this.prisma.post.findMany({
      select: { id: true, publishedAt: true, removedFromPlatformAt: true },
      where: scopedWhere(organizationId, { id: { in: ids } }),
    });
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Public responses are cached, and a hit skips the query that hides a post. */
  private async dropPublicResponses(): Promise<void> {
    await this.cacheService?.invalidateByTags([
      CACHE_TAGS.PUBLIC_BRAND_CONTENT,
    ]);
  }

  /** Collect again, now, the posts that stopped because the account was unusable. */
  async resumeAfterReconnect(
    input: ResumeAnalyticsAfterReconnectInput,
  ): Promise<void> {
    await this.prisma.post.updateMany({
      data: { analyticsNextCollectAt: input.reconnectedAt },
      where: scopedWhere(input.organizationId, {
        AND: [
          {
            OR: [{ credentialId: input.credentialId }, { credentialId: null }],
          },
          {
            OR: RECONNECT_RESOLVED_FAILURE_CODES.map((code) => ({
              analyticsCollectionError: { equals: code, path: ['code'] },
            })),
          },
        ],
        analyticsCollectionState: TargetAnalyticsCollectionState.FAILED,
        brandId: input.brandId,
        isAnalyticsEnabled: true,
        platform: input.platform,
      }),
    });
  }

  /**
   * The owner says whether a post Genfeed could not read for days still exists.
   * A live post starts over and is collected now. A deleted one leaves the
   * public pages like a post its network reports missing, and also returns if
   * the network answers for it. Resolves false when the post is not waiting for
   * an answer.
   */
  async answerLiveCheck({
    isLive,
    organizationId,
    postId,
  }: AnswerLiveCheckInput): Promise<boolean> {
    const answeredAt = new Date();
    const { count } = await this.prisma.post.updateMany({
      data: isLive
        ? {
            analyticsFailureCount: 0,
            analyticsNextCollectAt: answeredAt,
            missingFromPlatformSince: null,
          }
        : {
            analyticsNextCollectAt: new Date(
              answeredAt.getTime() + ANALYTICS_WEEK_MS,
            ),
            missingFromPlatformSince: answeredAt,
            removedFromPlatformAt: answeredAt,
          },
      where: scopedWhere(organizationId, {
        analyticsFailureCount: { gte: ANALYTICS_FAILURE_LIMIT },
        id: postId,
        removedFromPlatformAt: null,
        targetExecutionState: TargetExecutionState.PUBLISHED,
      }),
    });
    if (count > 0 && !isLive) {
      await this.dropPublicResponses();
    }
    return count > 0;
  }

  async markPending(input: MarkAnalyticsCollectionPendingInput): Promise<void> {
    const targetsByScope = new Map<string, AnalyticsCollectionTargetRef[]>();
    for (const target of input.targets) {
      const scopeKey = `${target.organizationId}:${target.brandId}:${target.platform}`;
      const scopedTargets = targetsByScope.get(scopeKey) ?? [];
      scopedTargets.push(target);
      targetsByScope.set(scopeKey, scopedTargets);
    }

    for (const targets of targetsByScope.values()) {
      const [scope] = targets;
      if (!scope) {
        continue;
      }
      await this.prisma.post.updateMany({
        data: {
          analyticsCollectionAttemptKey: input.attemptKey,
          analyticsCollectionError: Prisma.DbNull,
          analyticsCollectionRequestedAt: input.requestedAt,
          analyticsCollectionState: TargetAnalyticsCollectionState.PENDING,
        },
        where: scopedWhere(scope.organizationId, {
          brandId: scope.brandId,
          id: { in: targets.map((target) => target.id) },
          platform: scope.platform,
        }),
      });
    }
  }

  async markReady(
    target: AnalyticsCollectionAttemptRef,
    collectedAt = new Date(),
  ): Promise<void> {
    await this.markReadyBatch([target], collectedAt);
  }

  async markReadyBatch(
    targets: AnalyticsCollectionAttemptRef[],
    collectedAt = new Date(),
  ): Promise<void> {
    const targetsByScope = new Map<string, AnalyticsCollectionAttemptRef[]>();
    for (const target of targets) {
      if (!target.attemptKey) {
        continue;
      }
      const scopeKey = `${target.organizationId}:${target.brandId}:${target.platform}:${target.attemptKey}`;
      const scopedTargets = targetsByScope.get(scopeKey) ?? [];
      scopedTargets.push(target);
      targetsByScope.set(scopeKey, scopedTargets);
    }

    for (const scopedTargets of targetsByScope.values()) {
      const [scope] = scopedTargets;
      if (!scope?.attemptKey) {
        continue;
      }
      const ids = scopedTargets.map((target) => target.id);
      const publicationById = await this.publicationById(
        scope.organizationId,
        ids,
      );
      const idsByNextCollect = new Map<number, string[]>();

      for (const id of ids) {
        const nextCollectAt = computeAnalyticsNextCollectAt(
          collectedAt,
          publicationById.get(id)?.publishedAt,
        );
        const bucket = idsByNextCollect.get(nextCollectAt.getTime()) ?? [];
        bucket.push(id);
        idsByNextCollect.set(nextCollectAt.getTime(), bucket);
      }

      for (const [nextCollectAtMs, bucketIds] of idsByNextCollect.entries()) {
        await this.prisma.post.updateMany({
          data: {
            analyticsCollectedAt: collectedAt,
            analyticsCollectionAttemptKey: null,
            analyticsCollectionError: Prisma.DbNull,
            analyticsCollectionState: TargetAnalyticsCollectionState.READY,
            analyticsFailureCount: 0,
            analyticsNextCollectAt: new Date(nextCollectAtMs),
            missingFromPlatformSince: null,
            removedFromPlatformAt: null,
          },
          where: {
            ...scopedWhere(scope.organizationId, {
              brandId: scope.brandId,
              id: { in: bucketIds },
              platform: scope.platform,
            }),
            analyticsCollectionAttemptKey: scope.attemptKey,
          },
        });
      }
      if (
        [...publicationById.values()].some((post) => post.removedFromPlatformAt)
      ) {
        await this.dropPublicResponses();
      }
    }
  }

  /**
   * The first sighting only starts the clock. The post counts as removed once a
   * later collection misses it again while the login can still read the
   * account. A removed post is still checked, weekly, so one that comes back
   * (an archived post, for example) is shown again.
   */
  async markMissing(
    target: AnalyticsCollectionAttemptRef,
    failure: AnalyticsCollectionFailure,
    isAccountReadable: () => Promise<boolean>,
  ): Promise<void> {
    if (!target.attemptKey) {
      return;
    }
    const missedPost = {
      analyticsCollectionAttemptKey: target.attemptKey,
      brandId: target.brandId,
      id: target.id,
      platform: target.platform,
    };
    const post = await this.prisma.post.findFirst({
      select: {
        analyticsFailureCount: true,
        analyticsNextCollectAt: true,
        missingFromPlatformSince: true,
        removedFromPlatformAt: true,
      },
      where: scopedWhere(target.organizationId, missedPost),
    });
    if (!post) {
      return;
    }

    const seenAt = new Date();
    const { missingSince, removedAt } = await this.judgeSighting(
      post,
      seenAt,
      isAccountReadable,
    );
    // The first sighting starts its own count, so earlier failures of another
    // kind cannot delay the check that confirms it.
    const retry = computeAnalyticsRetry(
      {
        ...post,
        analyticsFailureCount: post.missingFromPlatformSince
          ? post.analyticsFailureCount
          : 0,
      },
      seenAt,
      failure,
    );

    await this.prisma.post.updateMany({
      data: {
        analyticsCollectionError: {
          code: failure.code,
          failedAt: seenAt.toISOString(),
          isRetryable: failure.isRetryable,
          message: failure.message,
        },
        analyticsCollectionState: TargetAnalyticsCollectionState.FAILED,
        analyticsFailureCount: retry.analyticsFailureCount,
        analyticsNextCollectAt: removedAt
          ? new Date(seenAt.getTime() + ANALYTICS_WEEK_MS)
          : retry.analyticsNextCollectAt,
        missingFromPlatformSince: missingSince,
        removedFromPlatformAt: removedAt,
      },
      where: scopedWhere(target.organizationId, missedPost),
    });
    if (removedAt && !post.removedFromPlatformAt) {
      await this.dropPublicResponses();
    }
  }

  private async judgeSighting(
    post: {
      missingFromPlatformSince: Date | null;
      removedFromPlatformAt: Date | null;
    },
    seenAt: Date,
    isAccountReadable: () => Promise<boolean>,
  ): Promise<{ missingSince: Date; removedAt: Date | null }> {
    const missingSince = post.missingFromPlatformSince ?? seenAt;
    const isSecondSighting =
      seenAt.getTime() - missingSince.getTime() >= ANALYTICS_RETRY_DELAY_MS;
    return {
      missingSince,
      removedAt:
        post.removedFromPlatformAt ??
        (isSecondSighting && (await isAccountReadable()) ? seenAt : null),
    };
  }

  /**
   * The same two sightings as `markMissing`, for a status check that runs
   * outside an analytics collection. Resolves true once the post is removed.
   */
  async recordStatusMissing(
    { organizationId, postId }: StoredPostRef,
    isAccountReadable: () => Promise<boolean>,
  ): Promise<boolean> {
    const post = await this.prisma.post.findFirst({
      select: { missingFromPlatformSince: true, removedFromPlatformAt: true },
      where: scopedWhere(organizationId, { id: postId }),
    });
    if (!post) {
      return false;
    }
    const seenAt = new Date();
    const { missingSince, removedAt } = await this.judgeSighting(
      post,
      seenAt,
      isAccountReadable,
    );
    await this.prisma.post.updateMany({
      data: {
        missingFromPlatformSince: missingSince,
        removedFromPlatformAt: removedAt,
      },
      where: scopedWhere(organizationId, { id: postId }),
    });
    if (removedAt && !post.removedFromPlatformAt) {
      await this.dropPublicResponses();
    }
    return removedAt !== null;
  }

  /** The network answered for the post again, so earlier sightings are void. */
  async recordStatusFound({
    organizationId,
    postId,
  }: StoredPostRef): Promise<void> {
    const { count } = await this.prisma.post.updateMany({
      data: { missingFromPlatformSince: null, removedFromPlatformAt: null },
      where: scopedWhere(organizationId, {
        id: postId,
        missingFromPlatformSince: { not: null },
      }),
    });
    if (count > 0) {
      await this.dropPublicResponses();
    }
  }

  async markFailed(
    target: AnalyticsCollectionAttemptRef,
    failure: AnalyticsCollectionFailure,
  ): Promise<void> {
    await this.markFailedBatch([target], failure);
  }

  async markFailedBatch(
    targets: AnalyticsCollectionAttemptRef[],
    failure: AnalyticsCollectionFailure,
  ): Promise<void> {
    await this.markFailedTargets(
      targets.map((target) => ({ ...target, failure })),
    );
  }

  /**
   * Writes one `updateMany` per (scope, failure, retry schedule) group.
   *
   * A per-post fetch loop fails each post for its own reason, which used to
   * mean one `markFailed` round trip per post. `classifyAnalyticsCollectionError`
   * only ever yields a handful of distinct failures per platform, so grouping
   * by identical classification collapses a whole batch into a few writes
   * without flattening which post failed how.
   */
  async markFailedTargets(
    targets: AnalyticsCollectionFailedTarget[],
  ): Promise<void> {
    const targetsByGroup = new Map<string, AnalyticsCollectionFailedTarget[]>();
    for (const target of targets) {
      if (!target.attemptKey) {
        continue;
      }
      // Serialized rather than delimiter-joined: failure messages are prose and
      // could otherwise smuggle the separator and merge two distinct groups.
      const groupKey = JSON.stringify([
        target.organizationId,
        target.brandId,
        target.platform,
        target.attemptKey,
        target.failure.code,
        target.failure.isRetryable,
        target.failure.message,
      ]);
      const groupedTargets = targetsByGroup.get(groupKey) ?? [];
      groupedTargets.push(target);
      targetsByGroup.set(groupKey, groupedTargets);
    }

    const failedAt = new Date();
    for (const groupedTargets of targetsByGroup.values()) {
      const [scope] = groupedTargets;
      if (!scope?.attemptKey) {
        continue;
      }
      const failedPosts = {
        analyticsCollectionAttemptKey: scope.attemptKey,
        brandId: scope.brandId,
        platform: scope.platform,
      };
      const posts = await this.prisma.post.findMany({
        select: {
          analyticsFailureCount: true,
          analyticsNextCollectAt: true,
          id: true,
        },
        where: scopedWhere(scope.organizationId, {
          ...failedPosts,
          id: { in: groupedTargets.map((target) => target.id) },
        }),
      });
      const retries = new Map<
        string,
        { ids: string[]; schedule: AnalyticsRetrySchedule }
      >();
      for (const { id, ...current } of posts) {
        const schedule = computeAnalyticsRetry(
          current,
          failedAt,
          scope.failure,
        );
        const retryKey = JSON.stringify(schedule);
        const retry = retries.get(retryKey) ?? { ids: [], schedule };
        retry.ids.push(id);
        retries.set(retryKey, retry);
      }

      for (const { ids, schedule } of retries.values()) {
        await this.prisma.post.updateMany({
          data: {
            ...schedule,
            analyticsCollectionError: {
              code: scope.failure.code,
              failedAt: failedAt.toISOString(),
              isRetryable: scope.failure.isRetryable,
              message: scope.failure.message,
            },
            analyticsCollectionState: TargetAnalyticsCollectionState.FAILED,
          },
          where: scopedWhere(scope.organizationId, {
            ...failedPosts,
            id: { in: ids },
          }),
        });
      }
    }
  }
}
