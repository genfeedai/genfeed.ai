import type {
  SchedulerPostTarget,
  SchedulerTx,
} from '@api/collections/post-groups/services/post-group.types';
import { assertPublishRetry } from '@api/collections/posts/services/assert-publish-retry';
import { reapprovalHold } from '@api/collections/posts/services/post-reapproval-hold.util';
import { assertMayCloseOpenReview } from '@api/publish-approvals/publish-approval-permission';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  PostProviderPublishReceiptStatus,
  ReleaseStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type {
  UpdateChannelTargetInput,
  UpdateReleaseGroupInput,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { TIKTOK_SETTINGS_REJECTED_CODE } from '@genfeedai/contracts/interfaces';
import { isPostAwaitingReview } from '@genfeedai/helpers/content/post-review.helper';
import { isLegacyTikTokPrivacyRefusal } from '@helpers/publisher/publish-recovery.helper';
import { traced } from '@libs/tracing/traced';
import { ConflictException } from '@nestjs/common';

const PUBLISHED_SCHEDULE_LOCKED_MESSAGE =
  'A published post is locked and cannot be rescheduled. Publish it again to schedule a new post.';

/**
 * A published post is history: its schedule never moves. Publishing it again
 * creates a new post instead.
 */
export function assertReleaseScheduleUnlocked(status: ReleaseStatus): void {
  if (status === ReleaseStatus.PUBLISHED) {
    throw new ConflictException(PUBLISHED_SCHEDULE_LOCKED_MESSAGE);
  }
}

/** An edit of a release that changes when, or how often, it goes out. */
export function assertReleaseEditKeepsSchedule(
  input: UpdateReleaseGroupInput,
  currentStatus: ReleaseStatus,
): void {
  if (
    input.scheduledDate !== undefined ||
    input.timezone !== undefined ||
    input.recurrence !== undefined
  ) {
    assertReleaseScheduleUnlocked(currentStatus);
  }
}

export const readApprovalState = traced(
  'readApprovalState',
  (
    tx: Pick<SchedulerTx, 'post'>,
    organizationId: string,
    targets: readonly Pick<SchedulerPostTarget, 'id'>[],
  ) =>
    tx.post.findMany({
      select: {
        policyViolations: true,
        publishApprovalId: true,
        reviewDecision: true,
        reviewItemId: true,
        reviewTurboRunId: true,
        targetError: true,
        targetExecutionState: true,
      },
      where: scopedWhere(organizationId, {
        id: { in: targets.map(({ id }) => id) },
      }),
    }),
);

/** An edit withdrew the approval of this post and nobody approved it since. */
function needsReapproval(post: {
  publishApprovalId: string | null;
  targetError: unknown;
}): boolean {
  const error = post.targetError;
  return (
    !post.publishApprovalId &&
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === reapprovalHold.targetError.code
  );
}

/** A resume met a post that still waits for approval. */
export class OpenApprovalConflictException extends ConflictException {
  constructor() {
    super(
      'A post here is waiting for approval. Open it and approve it before you resume.',
    );
  }
}

/**
 * Resuming a whole release or series approves every post it puts back on its
 * schedule, also the ones nobody looked at. It is refused while one of them has
 * an open approval: a member approves that post by name, from its own page.
 */
const assertNoOpenApproval = traced(
  'assertNoOpenApproval',
  async (
    tx: Pick<SchedulerTx, 'post'>,
    organizationId: string,
    targets: readonly Pick<
      SchedulerPostTarget,
      'id' | 'targetExecutionState'
    >[],
  ): Promise<void> => {
    const paused = targets.filter(
      ({ targetExecutionState }) =>
        targetExecutionState === TargetExecutionState.PAUSED,
    );
    const posts = await readApprovalState(tx, organizationId, paused);
    if (
      posts.some((post) => isPostAwaitingReview(post) || needsReapproval(post))
    ) {
      throw new OpenApprovalConflictException();
    }
  },
);

/**
 * Whether this person may put these paused posts back on their schedule. With
 * no post named, one open approval refuses them all.
 */
export const assertMayResume = traced(
  'assertMayResume',
  async (
    tx: SchedulerTx,
    actor: { actorUserId: string; organizationId: string },
    targets: readonly Pick<
      SchedulerPostTarget,
      'id' | 'targetExecutionState'
    >[],
    targetIds?: readonly string[],
  ): Promise<void> => {
    if (!targetIds) {
      await assertNoOpenApproval(tx, actor.organizationId, targets);
    }
    const resuming = targets.filter(
      ({ id, targetExecutionState }) =>
        targetExecutionState === TargetExecutionState.PAUSED &&
        (targetIds?.includes(id) ?? true),
    );
    await assertMayCloseOpenReview(tx, {
      ...actor,
      posts: await readApprovalState(tx, actor.organizationId, resuming),
    });
  },
);

/**
 * Whether this person may schedule this post. It is asked before the post
 * moves: a scheduled post no longer shows that a rule held it.
 */
export const assertMaySchedule = traced(
  'assertMaySchedule',
  async (
    tx: SchedulerTx,
    actor: { organizationId: string; userId: string },
    target: Pick<SchedulerPostTarget, 'id'>,
  ): Promise<void> =>
    assertMayCloseOpenReview(tx, {
      actorUserId: actor.userId,
      organizationId: actor.organizationId,
      posts: await readApprovalState(tx, actor.organizationId, [target]),
    }),
);

/**
 * Scheduling a release records the caller's own approval. A post that still
 * waits for a review decision is refused, so nobody approves it by moving it:
 * the decision belongs to Approvals, which checks who may make it. A post a
 * rule held takes someone who may approve posts.
 */
export const assertNotAwaitingReview = traced(
  'assertNotAwaitingReview',
  async (
    tx: SchedulerTx,
    actor: { actorUserId: string; organizationId: string },
    input: UpdateReleaseGroupInput,
    targets: readonly Pick<
      SchedulerPostTarget,
      'id' | 'targetExecutionState'
    >[],
  ): Promise<void> => {
    if (input.status !== ReleaseStatus.SCHEDULED) {
      return;
    }
    const starting = targets.filter(
      ({ targetExecutionState }) =>
        targetExecutionState === TargetExecutionState.DRAFT ||
        targetExecutionState === TargetExecutionState.PAUSED ||
        targetExecutionState === TargetExecutionState.FAILED,
    );
    const posts = await readApprovalState(tx, actor.organizationId, starting);
    if (posts.some(isPostAwaitingReview)) {
      throw new ConflictException(
        'This post is waiting for approval. Approve it before you schedule it.',
      );
    }
    await assertMayCloseOpenReview(tx, { ...actor, posts });
  },
);

/** A published channel target keeps the time it went out. */
export function assertTargetScheduleUnlocked(
  target: Pick<SchedulerPostTarget, 'targetExecutionState'>,
  input: UpdateChannelTargetInput,
): void {
  if (
    (input.scheduledDate !== undefined || input.timezone !== undefined) &&
    target.targetExecutionState === TargetExecutionState.PUBLISHED
  ) {
    throw new ConflictException(PUBLISHED_SCHEDULE_LOCKED_MESSAGE);
  }
}

/**
 * A channel's replies are queued behind its post, so they can change only while
 * the post can: before this edit and after it.
 */
export function assertTargetAttachmentsEditable(
  target: Pick<SchedulerPostTarget, 'targetExecutionState'>,
  input: UpdateChannelTargetInput,
  editableStates: ReadonlySet<string>,
): void {
  if (
    input.attachments !== undefined &&
    !(
      editableStates.has(target.targetExecutionState) &&
      editableStates.has(input.executionState ?? target.targetExecutionState)
    )
  ) {
    throw new ConflictException(
      'The replies of a post that is publishing, published or cancelled cannot be changed.',
    );
  }
}

// A changed schedule creates a new occurrence. Its worker cannot see a receipt
// keyed to the old date, so check the entire post before giving it a new one.
const REFUSED_PUBLISH_CODES = new Set([
  'provider_refused',
  'provider_unavailable',
  'rate_limited',
  TIKTOK_SETTINGS_REJECTED_CODE,
]);

// These say why the post stopped, not that it stayed unsent. The publish run
// leaves a released receipt when nothing reached the channel; older posts may
// have none.
const RECEIPT_PROVEN_PUBLISH_CODES = new Set([
  'publish_retries_exhausted',
  'publish_validation_failed',
  'schedule_missed',
]);

export const assertFailedRescheduleSafe = traced(
  'assertFailedRescheduleSafe',
  async (
    tx: Pick<SchedulerTx, 'postProviderPublishReceipt'>,
    organizationId: string,
    target: SchedulerPostTarget,
  ): Promise<void> => {
    assertPublishRetry(target.targetError);
    const error = target.targetError;
    const code =
      error && typeof error === 'object' && !Array.isArray(error)
        ? error.code
        : undefined;
    const refused =
      typeof code === 'string' &&
      (isLegacyTikTokPrivacyRefusal(error) ||
        REFUSED_PUBLISH_CODES.has(code) ||
        (RECEIPT_PROVEN_PUBLISH_CODES.has(code) &&
          (await tx.postProviderPublishReceipt.findFirst({
            where: scopedWhere(organizationId, {
              postId: target.id,
              status: PostProviderPublishReceiptStatus.RELEASED,
            }),
            select: { id: true },
          }))));
    if (
      !refused ||
      target.externalId ||
      target.externalShortcode ||
      target.url ||
      target.publishedAt ||
      target.publicationDate ||
      (await tx.postProviderPublishReceipt.findFirst({
        where: scopedWhere(organizationId, {
          postId: target.id,
          OR: [
            { status: { not: PostProviderPublishReceiptStatus.RELEASED } },
            { externalId: { not: null } },
            { persistedAt: { not: null } },
          ],
        }),
        select: { id: true },
      }))
    ) {
      throw new ConflictException(
        'Delivery could not be ruled out. Check the channel before trying again.',
      );
    }
  },
);

export function isFailedReschedule(
  target: SchedulerPostTarget,
  input: UpdateReleaseGroupInput | UpdateChannelTargetInput,
): input is typeof input & { scheduledDate: string } {
  return (
    target.targetExecutionState === TargetExecutionState.FAILED &&
    input.scheduledDate !== undefined &&
    target.scheduledDate?.getTime() !== Date.parse(input.scheduledDate) &&
    Object.entries(input).every(
      ([key, value]) =>
        value === undefined || key === 'scheduledDate' || key === 'timezone',
    )
  );
}
