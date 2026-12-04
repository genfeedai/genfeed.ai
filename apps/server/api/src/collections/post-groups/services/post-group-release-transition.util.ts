import type { SchedulerTx } from '@api/collections/post-groups/services/post-group.types';
import { ATTACHMENT_POST_LABEL_SUFFIXES } from '@api/collections/post-groups/services/post-group-attachment-posts.util';
import type { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { scopedWhere } from '@api/index';
import type { TargetExecutionState } from '@genfeedai/contracts';
import type { IScheduleStatusTransition } from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

/**
 * Writes one entry on the release's `statusTransitions`, with who moved it
 * and why. The release status is derived from its targets, so without this a
 * pause that nobody asked for leaves no trace on the release at all.
 */
export const recordReleaseStatusTransition = traced(
  'recordReleaseStatusTransition',
  async (
    tx: Pick<SchedulerTx, 'postGroup'>,
    contractService: Pick<
      PostGroupContractService,
      'toJson' | 'withTransition'
    >,
    params: {
      actorId: string;
      from: string;
      groupId: string;
      organizationId: string;
      reason: string;
      to: string;
    },
  ): Promise<IScheduleStatusTransition[] | null> => {
    const group = await tx.postGroup.findFirst({
      select: { statusTransitions: true },
      where: scopedWhere(params.organizationId, { id: params.groupId }),
    });
    if (!group) return null;
    const transitions = contractService.withTransition(
      group.statusTransitions,
      params.from,
      params.to,
      params.actorId,
      params.reason,
    );
    await tx.postGroup.updateMany({
      data: { statusTransitions: contractService.toJson(transitions) },
      where: scopedWhere(params.organizationId, { id: params.groupId }),
    });
    return transitions;
  },
);

/**
 * A comment or thread post is delivered behind its parent, and the release
 * actions (pause, resume, cancel) only reach the parents. Move the children
 * with the parent so a resumed post does not post without its first comment.
 */
export const moveAttachmentPostsWithParent = traced(
  'moveAttachmentPostsWithParent',
  async (
    tx: Pick<SchedulerTx, 'post'>,
    params: {
      fromStates: readonly TargetExecutionState[];
      nextState: TargetExecutionState;
      organizationId: string;
      parentId: string;
    },
  ): Promise<void> => {
    await tx.post.updateMany({
      data: { targetExecutionState: params.nextState },
      where: scopedWhere(params.organizationId, {
        OR: ATTACHMENT_POST_LABEL_SUFFIXES.map((suffix) => ({
          label: { endsWith: suffix },
        })),
        parentId: params.parentId,
        targetExecutionState: { in: [...params.fromStates] },
      }),
    });
  },
);
