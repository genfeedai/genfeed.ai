import type { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { TargetExecutionState } from '@genfeedai/contracts';
import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

export const approveScheduledReleaseTargets = traced(
  'approveScheduledReleaseTargets',
  async (
    release: IReleaseGroup,
    userId: string,
    mode: 'immediate' | 'scheduled',
    approvals: Pick<PublishApprovalsService, 'createForCurrentPost'>,
  ): Promise<void> => {
    const results = await Promise.allSettled(
      (release.targets ?? [])
        .filter(
          (target) => target.executionState === TargetExecutionState.SCHEDULED,
        )
        .map((target) =>
          approvals.createForCurrentPost({
            actorUserId: userId,
            mode,
            organizationId: release.organizationId,
            postId: target.id,
            provenance: { releaseId: release.id, surface: 'post-groups' },
          }),
        ),
    );
    const failure = results.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  },
);

export const invalidateReleaseApprovals = traced(
  'invalidateReleaseApprovals',
  async (
    approvals: Pick<PublishApprovalsService, 'invalidatePost'>,
    release: IReleaseGroup,
    userId: string,
    reason: string,
  ): Promise<void> => {
    await Promise.all(
      (release.targets ?? []).map((target) =>
        approvals.invalidatePost(
          release.organizationId,
          target.id,
          reason,
          userId,
        ),
      ),
    );
  },
);

/**
 * An edit that stays scheduled approves the new version for the editor. Without
 * it the post stays "scheduled" and valid, then is refused when it is due. A
 * manual retry already carries its own approval.
 */
export const approveEditedTarget = traced(
  'approveEditedTarget',
  async (
    approvals: Pick<PublishApprovalsService, 'createForCurrentPost'>,
    params: {
      groupId: string;
      manualRetry: boolean;
      organizationId: string;
      release: IReleaseGroup;
      targetId: string;
      userId: string;
    },
  ): Promise<void> => {
    const edited = params.release.targets?.find(
      (target) => target.id === params.targetId,
    );
    if (
      params.manualRetry ||
      edited?.executionState !== TargetExecutionState.SCHEDULED
    ) {
      return;
    }
    await approvals.createForCurrentPost({
      actorUserId: params.userId,
      mode: 'scheduled',
      organizationId: params.organizationId,
      postId: params.targetId,
      provenance: { releaseId: params.groupId, surface: 'post-groups-edit' },
    });
  },
);

/**
 * A failed target keeps its failed state when only its date changes, so it
 * would never fire. Scheduling it again on the same record gives it a new
 * attempt and approval without creating a second post.
 */
export const scheduleFailedTargets = traced(
  'scheduleFailedTargets',
  async (
    release: IReleaseGroup,
    schedule: (targetId: string) => Promise<IReleaseGroup>,
  ): Promise<IReleaseGroup> => {
    let current = release;
    for (const target of release.targets ?? []) {
      if (target.executionState === TargetExecutionState.FAILED) {
        current = await schedule(target.id);
      }
    }
    return current;
  },
);
