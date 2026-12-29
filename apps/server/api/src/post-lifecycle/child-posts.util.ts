import type { SchedulerTx } from '@api/collections/post-groups/services/post-group.types';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { TargetExecutionState } from '@genfeedai/contracts';
import type { Post } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const { CANCELLED, DRAFT, FAILED, PAUSED, SCHEDULED } = TargetExecutionState;

/** The states whose comments and replies are sent once their post is scheduled. */
export const CHILD_STATES_SENT_WITH_POST: readonly TargetExecutionState[] = [
  DRAFT,
  FAILED,
  PAUSED,
  SCHEDULED,
];

/** The states a comment or reply leaves to stay in the queue state of its post. */
const FOLLOWED_FROM: Partial<Record<string, readonly TargetExecutionState[]>> =
  {
    [CANCELLED]: [DRAFT, FAILED, PAUSED, SCHEDULED],
    [DRAFT]: [CANCELLED, PAUSED, SCHEDULED],
    [PAUSED]: [SCHEDULED],
    [SCHEDULED]: CHILD_STATES_SENT_WITH_POST,
  };

type ParentPost = Pick<
  Post,
  | 'credentialId'
  | 'id'
  | 'organizationId'
  | 'parentId'
  | 'platform'
  | 'scheduledDate'
  | 'targetExecutionState'
  | 'timezone'
>;

/**
 * The comments and replies of a post are delivered behind it, and the publish
 * worker loads only the SCHEDULED ones. Whoever wrote them (a release, the
 * composer, an agent), they take the queue state of their post, or it goes live
 * without them. One that is already out is left as it is.
 */
export const moveChildPosts = traced(
  'moveChildPosts',
  async (
    tx: { post: Pick<SchedulerTx['post'], 'updateMany'> },
    parent: ParentPost,
  ): Promise<void> => {
    const from = FOLLOWED_FROM[parent.targetExecutionState];
    if (!from || parent.parentId) return;
    await tx.post.updateMany({
      data: {
        targetExecutionState: parent.targetExecutionState,
        ...(parent.targetExecutionState === SCHEDULED && {
          credentialId: parent.credentialId,
          platform: parent.platform,
          scheduledDate: parent.scheduledDate,
          timezone: parent.timezone,
        }),
      },
      where: scopedWhere(parent.organizationId, {
        parentId: parent.id,
        targetExecutionState: { in: [...from] },
      }),
    });
  },
);
