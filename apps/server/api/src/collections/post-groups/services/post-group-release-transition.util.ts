import type { SchedulerTx } from '@api/collections/post-groups/services/post-group.types';
import type { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { describeScheduleRefusal } from '@api/collections/posts/services/post-schedule-refusal.util';
import { scopedWhere } from '@api/index';
import { ReleaseStatus } from '@genfeedai/contracts';
import { releaseRollupTargetState } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type {
  IReleaseGroup,
  IScheduleStatusTransition,
} from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

/**
 * Writes one entry on the release's `statusTransitions`, with who moved it
 * and why. The release status is derived from its targets, so without this a
 * resume or a cancel leaves no trace on the release at all.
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

export function approvalFailureReason(error: unknown): string {
  return `Approval of the release failed: ${describeScheduleRefusal(error)}`;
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
    // `recordReleasePause` has already written each pause with its reason.
    if (moved.status === change.from || moved.status === ReleaseStatus.PAUSED) {
      return moved;
    }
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
