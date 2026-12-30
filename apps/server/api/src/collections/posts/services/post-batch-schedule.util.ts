import type { TikTokBookingAudienceService } from '@api/collections/credentials/services/tiktok-booking-audience.service';
import type { PostDocument } from '@api/collections/posts/post.schema';
import {
  assertValidChannelTargetSchedule,
  categoryAfterMediaRewrite,
  InvalidChannelTargetScheduleException,
  postCategoryForIngredientCategories,
} from '@api/collections/posts/services/channel-target-schedule-validation.util';
import {
  orderedPostIngredientLinks,
  replacePostIngredientLinks,
} from '@api/collections/posts/services/post-ingredient-links.util';
import { assertPublishingPaymentAdmission } from '@api/collections/posts/services/post-publishing-payment-admission.util';
import { bindScheduledPublishApprovals } from '@api/collections/posts/services/post-schedule-approval.util';
import {
  type ScheduleRefusal,
  scheduleRefusalError,
} from '@api/collections/posts/services/post-schedule-refusal.util';
import { assertStrategyCadenceAdmission } from '@api/collections/posts/services/post-strategy-cadence-admission.util';
import type { ScheduledPostWorkflowQueueService } from '@api/collections/posts/services/scheduled-post-workflow-queue.service';
import {
  readTikTokBookingOptions,
  tikTokValidationColumns,
} from '@api/collections/posts/services/tiktok-booking-check.util';
import type { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { EntityIdUtil } from '@api/helpers/utils/entity-id/entity-id.util';
import { PostLifecycleService, scopedWhere } from '@api/index';
import {
  assertMayCloseOpenReview,
  PostApproverRequiredException,
} from '@api/publish-approvals/publish-approval-permission';
import type { CacheService } from '@api/services/cache/cache.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { TimezoneUtil } from '@api/shared/utils/timezone/timezone.util';
import { PostCategory, TargetExecutionState } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import type { LoggerService } from '@libs/logger/logger.service';

export interface PostBatchScheduleItem {
  ingredientIds?: string[];
  postId: string;
  scheduledDate: string;
  text: string;
  timezone?: string;
}

export interface PostBatchScheduleTarget {
  credentialId: string;
  platform: string;
}

export interface PostBatchScheduleResult {
  /** Items that resolved to a real Post but failed the channel contract. */
  refusedTargets: { targetId: string; reason: string }[];
  missingPostIds: string[];
  posts: PostDocument[];
}

/**
 * The `PostsService` collaborators the batch needs. Passed explicitly rather
 * than reached through `this` so the write planning stays outside the service
 * file, which is at its runtime-complexity ceiling.
 */
export interface PostBatchScheduleContext {
  postLifecycleService?: PostLifecycleService;
  actorUserId: string;
  cacheService?: Pick<CacheService, 'invalidateByTags'>;
  cacheTags: readonly string[];
  logger: Pick<LoggerService, 'error' | 'log' | 'warn'>;
  normalizeData: (data: unknown) => Record<string, unknown>;
  normalizeDocument: (document: unknown) => PostDocument;
  scheduledPostWorkflowQueue?: Pick<
    ScheduledPostWorkflowQueueService,
    'enqueue'
  >;
  prisma: PrismaService;
  publishApprovalsService?: Pick<
    PublishApprovalsService,
    'assertPostMutable' | 'createForCurrentPost'
  >;
  tiktokAudience?: Pick<TikTokBookingAudienceService, 'refreshForBooking'>;
}

type TikTokOptionsFor = (
  target: PostBatchScheduleTarget & { brandId?: string | null },
) => { tiktokPrivacyOptions?: string[] | null };

type ExistingPost = {
  agentStrategyId?: string | null;
  brandId?: string | null;
  groupId?: string | null;
  category: string;
  id: string;
  parentId: string | null;
  policyViolations: Prisma.JsonValue;
  publishApprovalId: string | null;
  reviewDecision: string | null;
  reviewItemId: string | null;
  reviewTurboRunId: string | null;
  targetExecutionState: string;
  userId: string;
  targetSettings: Prisma.JsonValue;
  visibility: string | null;
};

/**
 * The category a scheduled item carries for the media attached to it: VIDEO
 * for a video, IMAGE for an image. A format-specific category (REEL, STORY)
 * survives while the media still fits it. Media whose category proves no
 * visual kind keeps the historical IMAGE default.
 */
function categoryForScheduledMedia(
  current: string,
  ingredientIds: readonly string[],
  categoryByIngredientId: ReadonlyMap<string, string>,
): string {
  const derived = postCategoryForIngredientCategories(
    ingredientIds.map((id) => categoryByIngredientId.get(id)),
  );
  return derived === PostCategory.TEXT
    ? PostCategory.IMAGE
    : categoryAfterMediaRewrite(current, derived);
}

/**
 * Plan every write for the batch in statement order.
 *
 * Order mirrors the old per-post loop (a root post's child cascade is queued
 * immediately before its own update) so an in-batch child still wins over its
 * parent's cascade. `updateIndexes` records where each post's own update sits
 * so the transaction results can be mapped back to documents.
 *
 * Each item is validated against the channel contract (#5193) before any of
 * its writes are queued — an item that fails is skipped (and its id
 * reported via `refusedTargets`) rather than scheduled with content
 * the target platform can't take.
 */
function planBatchWrites(
  context: Pick<PostBatchScheduleContext, 'logger' | 'normalizeData'> & {
    prisma: Pick<Prisma.TransactionClient, 'post'>;
  },
  items: readonly PostBatchScheduleItem[],
  existingById: Map<string, ExistingPost>,
  organizationId: string,
  target: PostBatchScheduleTarget,
  categoryByIngredientId: ReadonlyMap<string, string>,
  tiktokOptionsFor: TikTokOptionsFor,
): {
  refusedTargets: PostBatchScheduleResult['refusedTargets'];
  updateIndexes: number[];
  writes: Prisma.PrismaPromise<unknown>[];
} {
  const writes: Prisma.PrismaPromise<unknown>[] = [];
  const updateIndexes: number[] = [];
  const refusedTargets: PostBatchScheduleResult['refusedTargets'] = [];

  for (const item of items) {
    const postId = String(item.postId);
    const existing = existingById.get(postId);

    if (!existing) {
      continue;
    }

    const scheduledDate = item.timezone
      ? TimezoneUtil.convertToUTC(new Date(item.scheduledDate), item.timezone)
      : new Date(item.scheduledDate);

    const ingredientIds =
      EntityIdUtil.normalizeIds(item.ingredientIds ?? []) ?? [];
    const category =
      ingredientIds.length > 0
        ? categoryForScheduledMedia(
            existing.category,
            ingredientIds,
            categoryByIngredientId,
          )
        : existing.category;

    let validation: ReturnType<typeof assertValidChannelTargetSchedule>;
    try {
      validation = assertValidChannelTargetSchedule({
        caption: item.text,
        category,
        credentialId: target.credentialId,
        ingredients: ingredientIds,
        platform: target.platform,
        publishMode: 'scheduled',
        settings: existing.targetSettings as Record<string, unknown> | null,
        ...tiktokOptionsFor({ ...target, brandId: existing.brandId }),
        visibility: existing.visibility,
      });
    } catch (error: unknown) {
      if (!(error instanceof InvalidChannelTargetScheduleException)) {
        throw error;
      }
      context.logger.log('Skipped batch item that failed channel validation', {
        error: error.message,
        postId,
      });
      refusedTargets.push({
        targetId: postId,
        reason: scheduleRefusalError(error).message,
      });
      continue;
    }

    // Scheduling a root post cascades to its children, exactly as `patch`
    // does — and, as there, before the post's own update is applied.
    if (!existing.parentId) {
      const cascadeData: Prisma.PostUncheckedUpdateManyInput = {
        credentialId: target.credentialId,
        platform: target.platform,
        scheduledDate,
        targetExecutionState: TargetExecutionState.SCHEDULED,
      };

      writes.push(
        context.prisma.post.updateMany({
          data: cascadeData,
          where: scopedWhere(organizationId, {
            parentId: postId,
            targetExecutionState: { not: TargetExecutionState.PUBLISHED },
          }),
        }),
      );
    }

    // `category` is a real Prisma enum, so the payload still has to go
    // through `normalizeData`. Post status values are canonical lowercase
    // strings everywhere in the persistence layer.
    const data = context.normalizeData({
      ...(ingredientIds.length > 0 && { category }),
      credentialId: target.credentialId,
      description: item.text,
      platform: target.platform,
      scheduledDate,
      targetExecutionState: TargetExecutionState.SCHEDULED,
      ...tikTokValidationColumns(validation),
      ...(item.timezone !== undefined && { timezone: item.timezone }),
    });

    updateIndexes.push(writes.length);
    writes.push(
      context.prisma.post.update({
        data: {
          ...data,
          // The media are ordered links: a bare string[] is not a valid Prisma
          // payload, and the array order is the slide order.
          ingredientLinks: replacePostIngredientLinks(ingredientIds),
        } as Prisma.PostUpdateInput,
        include: {
          credential: true,
          ingredientLinks: orderedPostIngredientLinks(),
        },
        where: scopedWhere(organizationId, { id: postId }),
      }),
    );
  }

  return { refusedTargets, updateIndexes, writes };
}

/**
 * The posts this person may not schedule, because that would approve them. It
 * is asked before the posts move: a scheduled post no longer shows that a rule
 * held it.
 */
async function findApproverRefusals(
  context: Pick<PostBatchScheduleContext, 'actorUserId' | 'prisma'>,
  organizationId: string,
  posts: readonly ExistingPost[],
): Promise<ScheduleRefusal[]> {
  const roots = posts.filter((post) => !post.parentId);
  const settled = await Promise.allSettled(
    roots.map((post) =>
      assertMayCloseOpenReview(context.prisma, {
        actorUserId: context.actorUserId ?? post.userId,
        organizationId,
        posts: [post],
      }),
    ),
  );
  return settled.flatMap((result, index) => {
    if (result.status === 'fulfilled') return [];
    if (!(result.reason instanceof PostApproverRequiredException))
      throw result.reason;
    return [{ error: result.reason, targetId: roots[index].id }];
  });
}

/** Adds what earlier steps refused to the list this refusal already carries. */
function withEarlierRefusals(
  error: unknown,
  earlier: PostBatchScheduleResult['refusedTargets'],
): unknown {
  if (!(error instanceof Error)) return error;
  const own =
    'refusedTargets' in error && Array.isArray(error.refusedTargets)
      ? error.refusedTargets
      : [];
  return Object.assign(error, { refusedTargets: [...earlier, ...own] });
}

/**
 * Schedule a batch of posts in a fixed number of round-trips.
 *
 * `patch` costs 2–4 sequential queries per post (approval context, mutability
 * assertion, current-post read, the update itself, the child cascade), so
 * scheduling N posts through it was 2N–4N serial round-trips driven by a
 * caller-supplied array. This collapses to one scoped existence read, one
 * mutability assertion per approval-guarded post (concurrent, read-only), a
 * single `$transaction` carrying every write, and one cache invalidation.
 *
 * Scoping, status transitions, timezone conversion, the child cascade and the
 * version-bound approval mint all match `create`/`patch` — only the number of
 * round-trips changes.
 */
export async function batchSchedulePosts(
  context: PostBatchScheduleContext,
  items: readonly PostBatchScheduleItem[],
  organizationId: string,
  target: PostBatchScheduleTarget,
): Promise<PostBatchScheduleResult> {
  if (items.length === 0) {
    return { refusedTargets: [], missingPostIds: [], posts: [] };
  }

  const requestedIds = [...new Set(items.map((item) => String(item.postId)))];

  const existingPosts = await context.prisma.post.findMany({
    select: {
      agentStrategyId: true,
      brandId: true,
      groupId: true,
      category: true,
      id: true,
      parentId: true,
      policyViolations: true,
      publishApprovalId: true,
      reviewDecision: true,
      reviewItemId: true,
      reviewTurboRunId: true,
      targetExecutionState: true,
      userId: true,
      targetSettings: true,
      visibility: true,
    },
    where: scopedWhere(organizationId, { id: { in: requestedIds } }),
  });
  const foundIds = new Set(existingPosts.map((post) => post.id));
  const missingPostIds = requestedIds.filter((id) => !foundIds.has(id));
  const approverRefusals = await findApproverRefusals(
    context,
    organizationId,
    existingPosts,
  );
  const refusedIds = new Set(approverRefusals.map(({ targetId }) => targetId));
  const existingById = new Map<string, ExistingPost>(
    existingPosts
      .filter((post) => !refusedIds.has(post.id))
      .map((post) => [post.id, post]),
  );
  if (existingPosts.length > 0) {
    // Scheduling is a publish intent: an organization that never paid is
    // refused before anything is written.
    await assertPublishingPaymentAdmission(context.prisma, {
      organizationId,
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
  }

  // Mutability is a read-only guard, so it runs concurrently ahead of the
  // transaction rather than once per post inside the write loop.
  const approvalGuardedIds = existingPosts
    .filter((post: ExistingPost) => Boolean(post.publishApprovalId))
    .map((post: ExistingPost) => post.id);

  const approvalsService = context.publishApprovalsService;
  if (approvalsService && approvalGuardedIds.length > 0) {
    await Promise.all(
      approvalGuardedIds.map((id: string) =>
        approvalsService.assertPostMutable(organizationId, id),
      ),
    );
  }

  const requestedIngredientIds = [
    ...new Set(
      items.flatMap(
        (item) => EntityIdUtil.normalizeIds(item.ingredientIds ?? []) ?? [],
      ),
    ),
  ];
  const ingredientRows =
    requestedIngredientIds.length > 0
      ? await context.prisma.ingredient.findMany({
          select: { category: true, id: true },
          where: scopedWhere(organizationId, {
            id: { in: requestedIngredientIds },
          }),
        })
      : [];
  const categoryByIngredientId = new Map<string, string>(
    ingredientRows.map((row: { category: string; id: string }) => [
      row.id,
      row.category,
    ]),
  );

  await context.tiktokAudience?.refreshForBooking(organizationId, [
    target.credentialId,
  ]);
  const tiktokOptionsFor: TikTokOptionsFor = await readTikTokBookingOptions(
    context.prisma,
    organizationId,
    [target],
  );
  const planned = existingPosts.some((post) => post.agentStrategyId)
    ? await context.prisma.$transaction(async (tx) => {
        const refusedTargets: PostBatchScheduleResult['refusedTargets'] = [];
        const updateIndexes: number[] = [];
        const results: unknown[] = [];
        for (const item of items) {
          if (!existingById.has(String(item.postId))) continue;
          const current = await tx.post.findFirst({
            where: scopedWhere(organizationId, { id: String(item.postId) }),
          });
          if (!current) continue;
          const plan = planBatchWrites(
            { ...context, prisma: tx },
            [item],
            new Map([[current.id, current]]),
            organizationId,
            target,
            categoryByIngredientId,
            tiktokOptionsFor,
          );
          refusedTargets.push(...plan.refusedTargets);
          if (plan.writes.length === 0) continue;
          await assertStrategyCadenceAdmission(tx, {
            ...current,
            targetExecutionState: TargetExecutionState.SCHEDULED,
            scheduledDate: item.timezone
              ? TimezoneUtil.convertToUTC(
                  new Date(item.scheduledDate),
                  item.timezone,
                )
              : new Date(item.scheduledDate),
          });
          updateIndexes.push(
            ...plan.updateIndexes.map((index) => index + results.length),
          );
          for (const write of plan.writes) results.push(await write);
        }
        return { refusedTargets, updateIndexes, results };
      })
    : await executeLegacyBatchWrites(
        context,
        items,
        existingById,
        organizationId,
        target,
        categoryByIngredientId,
        tiktokOptionsFor,
      );
  const { refusedTargets, updateIndexes, results } = planned;

  const allRefusals = [
    ...approverRefusals.map(({ targetId, error }) => ({
      reason: scheduleRefusalError(error).message,
      targetId,
    })),
    ...refusedTargets,
  ];
  // The posts this person may not approve were left as they were; say so.
  const reportApproverRefusals = () => {
    if (approverRefusals.length > 0)
      throw withEarlierRefusals(approverRefusals[0].error, allRefusals);
  };

  if (results.length === 0) {
    reportApproverRefusals();
    return { refusedTargets, missingPostIds, posts: [] };
  }

  const invalidateCache = async () =>
    context.cacheService?.invalidateByTags([...context.cacheTags]);
  await invalidateCache();
  const posts = updateIndexes.map((index) =>
    context.normalizeDocument(results[index]),
  );
  try {
    await bindScheduledPublishApprovals({
      actorUserId: context.actorUserId,
      logger: context.logger,
      postLifecycleService:
        context.postLifecycleService ??
        new PostLifecycleService(context.prisma, context.logger),
      posts,
      scheduledPostWorkflowQueue: context.scheduledPostWorkflowQueue,
      provenanceSurface: 'posts-batch-schedule',
      publishApprovalsService: context.publishApprovalsService,
    });
  } catch (error: unknown) {
    // Refused posts were paused after the first invalidation.
    await invalidateCache();
    throw withEarlierRefusals(error, allRefusals);
  }
  context.logger.log('Batch scheduled posts', {
    invalid: refusedTargets.length,
    missing: missingPostIds.length,
    organizationId,
    requested: requestedIds.length,
    updated: updateIndexes.length,
  });
  reportApproverRefusals();
  return { refusedTargets, missingPostIds, posts };
}

async function executeLegacyBatchWrites(
  context: PostBatchScheduleContext,
  items: readonly PostBatchScheduleItem[],
  existingById: Map<string, ExistingPost>,
  organizationId: string,
  target: PostBatchScheduleTarget,
  categoryByIngredientId: ReadonlyMap<string, string>,
  tiktokOptionsFor: TikTokOptionsFor,
) {
  const { refusedTargets, updateIndexes, writes } = planBatchWrites(
    context,
    items,
    existingById,
    organizationId,
    target,
    categoryByIngredientId,
    tiktokOptionsFor,
  );

  if (writes.length === 0) {
    return { refusedTargets, updateIndexes, results: [] };
  }

  const results = await context.prisma.$transaction(writes);

  return { refusedTargets, updateIndexes, results };
}
