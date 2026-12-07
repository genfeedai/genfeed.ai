import type { SchedulerTx } from '@api/collections/post-groups/services/post-group.types';
import { reapproveEditedTarget } from '@api/collections/post-groups/services/post-group-approvals.util';
import { ATTACHMENT_POST_LABEL_SUFFIXES } from '@api/collections/post-groups/services/post-group-attachment-posts.util';
import type { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import type { PostGroupTargetOperationDependencies } from '@api/collections/post-groups/services/post-group-target.operations';
import { scopedWhere } from '@api/index';
import type { TargetExecutionState } from '@genfeedai/contracts';
import { releaseRollupTargetState } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type {
  IReleaseGroup,
  IScheduleStatusTransition,
} from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';
import { HttpException } from '@nestjs/common';

/**
 * Writes one entry on the release's `statusTransitions`, with who moved it
 * and why. The release status is derived from its targets, so without this a
 * pause that nobody asked for leaves no trace on the release at all.
 */
const recordReleaseStatusTransition = traced(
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
export const moveCommentRows = traced(
  'moveCommentRows',
  async (
    tx: Pick<SchedulerTx, 'post'>,
    move: {
      fromStates: readonly TargetExecutionState[];
      nextState: TargetExecutionState;
      organizationId: string;
      parentId: string;
    },
  ): Promise<void> => {
    const { fromStates, nextState, organizationId, parentId } = move;
    await tx.post.updateMany({
      data: { targetExecutionState: nextState },
      where: scopedWhere(organizationId, {
        OR: ATTACHMENT_POST_LABEL_SUFFIXES.map((suffix) => ({
          label: { endsWith: suffix },
        })),
        parentId,
        targetExecutionState: { in: [...fromStates] },
      }),
    });
  },
);

/**
 * Reads the release status from its targets now and returns the call that,
 * once they have moved, writes the change onto the release being returned.
 */
export function trackStatus(
  tx: Pick<SchedulerTx, 'postGroup'>,
  contractService: Pick<
    PostGroupContractService,
    'deriveReleaseStatus' | 'toJson' | 'withTransition'
  >,
  groupId: string,
  targets: Parameters<typeof releaseRollupTargetState>[0][],
) {
  const from = contractService.deriveReleaseStatus(
    groupId,
    targets.map(releaseRollupTargetState),
  );
  return (
    moved: IReleaseGroup,
    change: { actorId: string; reason: string },
  ): Promise<IReleaseGroup> =>
    withRecordedStatusChange(tx, contractService, moved, { ...change, from });
}

const APPROVAL_FAILURE_REASON_LIMIT = 600;

interface HeldApprovalBody {
  detail?: unknown;
  holdReason: string;
  violations?: unknown;
}

function readHeldApprovalBody(error: Error): HeldApprovalBody | null {
  if (!(error instanceof HttpException)) return null;
  const body = error.getResponse();
  if (body === null || typeof body !== 'object') return null;
  return typeof (body as HeldApprovalBody).holdReason === 'string'
    ? (body as HeldApprovalBody)
    : null;
}

/**
 * A publish hold is an HttpException whose message is only its humanised class
 * name, so the release history would say "Branded Publish Hold Exception" and
 * nothing about what held it. The hold's own detail and the Policy rules it
 * broke say it.
 */
function describeApprovalFailure(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const hold = readHeldApprovalBody(error);
  if (!hold) return error.message;
  const rules = Array.isArray(hold.violations)
    ? hold.violations
        .map((violation: { detail?: unknown; rule?: unknown }) =>
          [violation?.rule, violation?.detail]
            .filter((part): part is string => typeof part === 'string')
            .join(': '),
        )
        .filter((rule) => rule.length > 0)
    : [];
  const detail = typeof hold.detail === 'string' ? hold.detail : error.message;
  return [
    `held for review (${hold.holdReason})`,
    detail,
    ...(rules.length > 0 ? [`Rules: ${rules.join('; ')}`] : []),
  ]
    .join(' ')
    .slice(0, APPROVAL_FAILURE_REASON_LIMIT);
}

export function approvalFailureReason(error: unknown): string {
  return `Approval of the release failed: ${describeApprovalFailure(error)}`;
}

/**
 * Writes the release's status change, when there was one, onto the release the
 * caller is about to return.
 */
const withRecordedStatusChange = traced(
  'withRecordedStatusChange',
  async (
    tx: Pick<SchedulerTx, 'postGroup'>,
    contractService: Pick<
      PostGroupContractService,
      'toJson' | 'withTransition'
    >,
    moved: IReleaseGroup,
    change: { actorId: string; from: string; reason: string },
  ): Promise<IReleaseGroup> => {
    if (moved.status === change.from) return moved;
    const transitions = await recordReleaseStatusTransition(
      tx,
      contractService,
      {
        ...change,
        groupId: moved.id,
        organizationId: moved.organizationId,
        to: moved.status,
      },
    );
    return transitions ? { ...moved, statusTransitions: transitions } : moved;
  },
);

/**
 * `reapproveEditedTarget` pauses the edited target when its re-approval fails.
 * The release status is derived, so the pause is also written on the release,
 * with its reason, or nothing would say why the post left the queue.
 */
export const reapproveAndRecordPause = traced(
  'reapproveAndRecordPause',
  async (
    deps: Parameters<typeof reapproveEditedTarget>[0],
    params: Parameters<typeof reapproveEditedTarget>[1],
    operations: PostGroupTargetOperationDependencies,
  ): Promise<void> => {
    try {
      await reapproveEditedTarget(deps, params);
    } catch (error: unknown) {
      const after =
        await operations.persistenceService.hydrateWithDerivedStatus(
          operations.prisma,
          params.organizationId,
          params.groupId,
        );
      await withRecordedStatusChange(
        operations.prisma,
        operations.contractService,
        after,
        {
          actorId: params.userId,
          from: params.release.status,
          reason: 'Re-approval of the edited channel target failed',
        },
      );
      throw error;
    }
  },
);
