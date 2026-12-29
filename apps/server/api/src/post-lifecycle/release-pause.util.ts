import type { SchedulerTx } from '@api/collections/post-groups/services/post-group.types';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { TargetExecutionState } from '@genfeedai/contracts';
import type { IScheduleStatusTransition } from '@genfeedai/contracts/interfaces';
import type { Post, Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/**
 * Writes the pause of a scheduled post on the history of its release, with who
 * caused it and why. The release status is derived from its posts and stays
 * "scheduled" while another channel is, so the pause of one post is kept here
 * even when the status does not change.
 */
export const recordReleasePause = traced(
  'recordReleasePause',
  async (
    tx: {
      postGroup: Pick<SchedulerTx['postGroup'], 'findFirst' | 'updateMany'>;
    },
    post: Pick<Post, 'groupId' | 'id' | 'organizationId' | 'parentId'>,
    pause: { actorId?: string | null; reason?: string },
  ): Promise<void> => {
    if (!post.groupId || post.parentId) return;
    const group = await tx.postGroup.findFirst({
      select: { statusTransitions: true },
      where: scopedWhere(post.organizationId, { id: post.groupId }),
    });
    // Posts can share a group id that was never a release.
    if (!group) return;
    const entry: IScheduleStatusTransition = {
      actorId: pause.actorId ?? null,
      at: new Date().toISOString(),
      from: TargetExecutionState.SCHEDULED,
      ...(pause.reason ? { reason: pause.reason } : {}),
      targetId: post.id,
      to: TargetExecutionState.PAUSED,
    };
    const earlier = Array.isArray(group.statusTransitions)
      ? group.statusTransitions
      : [];
    await tx.postGroup.updateMany({
      data: {
        statusTransitions: [
          ...earlier,
          entry,
        ] as unknown as Prisma.InputJsonValue,
      },
      where: scopedWhere(post.organizationId, { id: post.groupId }),
    });
  },
);
