import type { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import type { PostLifecycleService } from '@api/post-lifecycle/post-lifecycle.service';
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
    /** Approve only these targets; the rest of the release is left as it is. */
    targetIds?: readonly string[],
  ): Promise<void> => {
    const only = targetIds ? new Set(targetIds) : null;
    const results = await Promise.allSettled(
      (release.targets ?? [])
        .filter(
          (target) =>
            target.executionState === TargetExecutionState.SCHEDULED &&
            (only ? only.has(target.id) : true),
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
const approveEditedTarget = traced(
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

/**
 * The edit of a scheduled target is already committed when its approval is
 * dropped and re-created. A failure in either leaves the target scheduled with
 * no approval, to be refused when due, so it is paused (only from scheduled,
 * as a failed release approval pauses its targets) and the failure is
 * answered.
 */
export const reapproveEditedTarget = traced(
  'reapproveEditedTarget',
  async (
    dependencies: {
      postLifecycleService: Pick<PostLifecycleService, 'transition'>;
      publishApprovalsService: Pick<
        PublishApprovalsService,
        'createForCurrentPost' | 'invalidatePost'
      >;
    },
    params: {
      groupId: string;
      manualRetry: boolean;
      organizationId: string;
      release: IReleaseGroup;
      targetId: string;
      userId: string;
    },
  ): Promise<void> => {
    try {
      await dependencies.publishApprovalsService.invalidatePost(
        params.organizationId,
        params.targetId,
        'Channel destination settings or protected schedule intent changed.',
        params.userId,
      );
      await approveEditedTarget(dependencies.publishApprovalsService, params);
    } catch (error: unknown) {
      const edited = params.release.targets?.find(
        (target) => target.id === params.targetId,
      );
      if (edited?.executionState === TargetExecutionState.SCHEDULED) {
        try {
          await dependencies.postLifecycleService.transition({
            actorId: params.userId,
            groupId: params.groupId,
            guard: { priorExecutionStates: [TargetExecutionState.SCHEDULED] },
            nextState: TargetExecutionState.PAUSED,
            organizationId: params.organizationId,
            postId: params.targetId,
            reason: 'Re-approval of the edited channel target failed',
          });
        } catch {
          // A pause that fails too must not hide what failed first.
        }
      }
      throw error;
    }
  },
);
