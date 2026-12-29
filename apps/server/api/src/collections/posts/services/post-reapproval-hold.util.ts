import { getActionOriginContext } from '@api/action-origin/action-origin.context';
import type { PostLearningMutationContext } from '@api/collections/posts/services/post-learning-mutation.util';
import { moveChildPosts } from '@api/post-lifecycle/child-posts.util';
import { recordReleasePause } from '@api/post-lifecycle/release-pause.util';
import { TargetExecutionState } from '@genfeedai/contracts';
import type { Post, Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { ConflictException } from '@nestjs/common';

type HoldContext = Pick<
  PostLearningMutationContext,
  'publishApprovalsService' | 'writePost'
>;
interface HoldPlan {
  organizationId: string;
  rows: readonly Pick<Post, 'id' | 'targetExecutionState'>[];
}

/** An edited post keeps its date and waits for a new approval. */
export const reapprovalHold = {
  targetExecutionState: TargetExecutionState.PAUSED,
  targetError: {
    code: 'publish_reapproval_required',
    isRetryable: false,
    message: 'Scheduling paused. Approve your changes to resume this post.',
  },
};

/** The release says who edited the post it stopped, not only that it stopped. */
export function recordEditPause(
  tx: Prisma.TransactionClient,
  post: Parameters<typeof recordReleasePause>[1],
  reason: string,
  actorId?: string | null,
): Promise<void> {
  return recordReleasePause(tx, post, {
    actorId: actorId ?? getActionOriginContext().actorUserId,
    reason,
  });
}

// The approved version includes each reply's content and position. Both
// parents are part of the locked plan when a reply moves between threads.
export const holdScheduledParents = traced(
  'holdScheduledParents',
  async (
    tx: Prisma.TransactionClient,
    context: HoldContext,
    plan: HoldPlan,
    parentIds: (string | null | undefined)[],
    afterCommit: (() => void)[],
  ): Promise<void> => {
    for (const parent of plan.rows) {
      if (
        !parentIds.includes(parent.id) ||
        parent.targetExecutionState !== TargetExecutionState.SCHEDULED
      )
        continue;
      if (!context.publishApprovalsService)
        throw new ConflictException(
          'Publish approval authority is required for this parent post.',
        );
      await context.publishApprovalsService.invalidatePost(
        plan.organizationId,
        parent.id,
        'Post thread content or membership changed.',
        undefined,
        tx,
        (emit) => afterCommit.push(emit),
      );
      const held = await context.writePost(
        tx,
        {
          id: parent.id,
          organizationId: plan.organizationId,
          isDeleted: false,
        },
        reapprovalHold,
        [],
      );
      const stopped = { ...held, organizationId: plan.organizationId };
      await moveChildPosts(tx, stopped);
      await recordEditPause(
        tx,
        stopped,
        'A comment or reply of this post changed, so it needs approval again',
      );
    }
  },
);
