import type {
  ManualRetryResolution,
  ResolveManualRetryParams,
  SchedulerPostTarget,
} from '@api/collections/post-groups/services/post-group.types';
import type { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { resolvePublishRetry } from '@api/collections/posts/services/assert-publish-retry';
import {
  describeScheduleRefusal,
  reportScheduleRefusals,
  type ScheduleRefusal,
  scheduleRefusalError,
} from '@api/collections/posts/services/post-schedule-refusal.util';
import type { ScheduledPostWorkflowSource } from '@api/collections/posts/services/scheduled-post-workflow-definition';
import type { ScheduledPostWorkflowQueueService } from '@api/collections/posts/services/scheduled-post-workflow-queue.service';
import type { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { findReleaseLinkScope } from '@api/helpers/utils/brand-link-scope/brand-link-scope.util';
import type { PostLifecycleService } from '@api/post-lifecycle/post-lifecycle.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  PublishApprovalStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  needsScheduleRecovery,
  type ScheduleRecoveryFrom,
  type UpdateChannelTargetInput,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';
import { ConflictException } from '@nestjs/common';

export const approveScheduledReleaseTargets = traced(
  'approveScheduledReleaseTargets',
  async (
    release: IReleaseGroup,
    userId: string,
    mode: 'immediate' | 'scheduled',
    approvals: Pick<PublishApprovalsService, 'createForCurrentPost'>,
    /** Approve only these targets; the rest of the release is left as it is. */
    targetIds?: readonly string[],
  ): Promise<{ approvedIds: string[]; refused: ScheduleRefusal[] }> => {
    const only = targetIds ? new Set(targetIds) : null;
    const targets = (release.targets ?? []).filter(
      (target) =>
        target.executionState === TargetExecutionState.SCHEDULED &&
        (only ? only.has(target.id) : true),
    );
    const results = await Promise.allSettled(
      targets.map(async (target) =>
        approvals.createForCurrentPost({
          actorUserId: userId,
          mode,
          organizationId: release.organizationId,
          postId: target.id,
          provenance: { releaseId: release.id, surface: 'post-groups' },
        }),
      ),
    );
    const approvedIds: string[] = [];
    const refused: ScheduleRefusal[] = [];
    for (const [index, result] of results.entries()) {
      const targetId = targets[index].id;
      if (result.status === 'rejected')
        refused.push({ targetId, error: result.reason });
      else approvedIds.push(targetId);
    }
    return { approvedIds, refused };
  },
);

/**
 * Answers what refused a release that already exists, naming the release and
 * the brand it belongs to. Does nothing when no target was refused.
 */
export const reportHeldRelease = traced(
  'reportHeldRelease',
  async (
    prisma: Pick<PrismaService, 'brand' | 'organization'>,
    release: IReleaseGroup,
    refused: ScheduleRefusal[],
    outcome: {
      approvedIds: readonly string[];
      mode: 'immediate' | 'scheduled';
    },
  ): Promise<void> => {
    if (refused.length === 0) return;
    const linkScope = await findReleaseLinkScope(prisma, release);
    reportScheduleRefusals(refused, { ...outcome, linkScope, release });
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

/** Whether an update of a channel target changes what was approved. */
export function changesApprovedVersion(
  input: UpdateChannelTargetInput,
): boolean {
  return (
    input.attachments !== undefined ||
    input.scheduledDate !== undefined ||
    input.settings !== undefined ||
    input.timezone !== undefined ||
    input.visibility !== undefined
  );
}

/** Whether an update schedules a post that was not scheduled. */
export function startsSchedule(
  input: UpdateChannelTargetInput,
  previousState: string,
): boolean {
  return (
    input.executionState === TargetExecutionState.SCHEDULED &&
    previousState !== TargetExecutionState.SCHEDULED
  );
}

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
      prisma: Pick<PrismaService, 'brand' | 'organization'>;
      publishApprovalsService: Pick<
        PublishApprovalsService,
        'createForCurrentPost' | 'invalidatePost'
      >;
    },
    params: {
      groupId: string;
      /** False when the post is only scheduled: a valid approval still counts. */
      isEdit: boolean;
      manualRetry: boolean;
      organizationId: string;
      release: IReleaseGroup;
      targetId: string;
      userId: string;
    },
  ): Promise<void> => {
    try {
      if (params.isEdit)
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
            error: scheduleRefusalError(error),
            notifyFailure: true,
            groupId: params.groupId,
            guard: { priorExecutionStates: [TargetExecutionState.SCHEDULED] },
            nextState: TargetExecutionState.PAUSED,
            organizationId: params.organizationId,
            postId: params.targetId,
            reason: `Re-approval of the edited channel target failed: ${describeScheduleRefusal(error)}`,
          });
        } catch {
          // A pause that fails too must not hide what failed first.
        }
      }
      await reportHeldRelease(
        dependencies.prisma,
        params.release,
        [{ targetId: params.targetId, error }],
        { approvedIds: [], mode: 'scheduled' },
      );
    }
  },
);

export const resolveManualRetry = traced(
  'resolveManualRetry',
  async (
    params: ResolveManualRetryParams,
    dependencies: {
      contractService: PostGroupContractService;
      publishApprovalsService: PublishApprovalsService;
    },
  ): Promise<ManualRetryResolution> => {
    const { existing, input } = params;
    const isManualRetry = resolvePublishRetry(existing, input.executionState);
    if (isManualRetry) {
      const approval =
        await dependencies.publishApprovalsService.createForCurrentPost({
          actorUserId: params.userId,
          mode: 'scheduled',
          organizationId: params.organizationId,
          postId: params.targetId,
          provenance: {
            releaseId: params.groupId,
            surface: 'post-groups-manual-retry',
          },
          transaction: params.tx,
        });
      const provenance = {
        ...approval.provenance,
        manualRetryCommand: {
          releaseId: params.groupId,
          requestedByUserId: params.userId,
          targetId: params.targetId,
          version: 1,
        },
      };
      await params.tx.publishApproval.update({
        data: { provenance: dependencies.contractService.toJson(provenance) },
        where: { id: approval.id, organizationId: approval.organizationId },
      });
      return {
        isManualRetry,
        manualRetryApproval: { ...approval, provenance },
      };
    }

    const approvalId = existing.publishApprovalId;
    const canReplay =
      existing.targetExecutionState === TargetExecutionState.SCHEDULED &&
      input.executionState === TargetExecutionState.SCHEDULED &&
      approvalId;
    if (!canReplay) {
      return { isManualRetry };
    }

    const row = await params.tx.publishApproval.findFirst({
      where: {
        id: approvalId,
        organizationId: params.organizationId,
        postId: params.targetId,
      },
    });
    if (!row) {
      return { isManualRetry };
    }

    const approval =
      dependencies.publishApprovalsService.toPublicInterface(row);
    const isDurableRetry =
      (approval.status === PublishApprovalStatus.APPROVED ||
        approval.status === PublishApprovalStatus.QUEUED ||
        approval.status === PublishApprovalStatus.FAILED) &&
      Boolean(approval.provenance.manualRetryCommand);

    return isDurableRetry
      ? { isManualRetry, manualRetryApproval: approval }
      : { isManualRetry };
  },
);

export const enqueueReleaseTargets = traced(
  'enqueueReleaseTargets',
  async (
    prisma: Pick<PrismaService, 'post'>,
    queue: Pick<ScheduledPostWorkflowQueueService, 'enqueue'>,
    release: IReleaseGroup,
    userId: string,
    targetIds?: string[],
    source: ScheduledPostWorkflowSource = 'publish_now',
  ): Promise<void> => {
    const allowedIds = targetIds ? new Set(targetIds) : null;
    const targets = (release.targets ?? []).filter(
      (target) =>
        target.executionState === TargetExecutionState.SCHEDULED &&
        (allowedIds ? allowedIds.has(target.id) : true),
    );
    if (targets.length === 0) {
      return;
    }

    const durableTargets = await prisma.post.findMany({
      select: {
        id: true,
        publishApproval: {
          select: {
            artifactVersionPinId: true,
            id: true,
            operationId: true,
          },
        },
      },
      where: scopedWhere(release.organizationId, {
        id: { in: targets.map((target) => target.id) },
      }),
    });
    const approvals = new Map(
      durableTargets.map((target) => [target.id, target.publishApproval]),
    );

    await Promise.all(
      targets.map(async (target) => {
        const approval = approvals.get(target.id);
        if (!approval) {
          throw new ConflictException(
            `Target ${target.id} has no version-bound publish approval.`,
          );
        }
        return queue.enqueue({
          approvalId: approval.id,
          operationId: approval.operationId,
          organizationId: release.organizationId,
          postId: target.id,
          source,
          userId,
          versionPinId: approval.artifactVersionPinId,
        });
      }),
    );
  },
);

/** The lifecycle compare-and-set handles concurrent clicks. A later replay
 * must still refer to the stopped slot, even if an earlier click has committed. */
export function assertRecoverySchedule(
  target: SchedulerPostTarget,
  expected?: ScheduleRecoveryFrom,
) {
  if (!expected) return;
  if (
    target.targetExecutionState !== expected.state ||
    (target.scheduledDate?.toISOString() ?? null) !== expected.scheduledDate ||
    !needsScheduleRecovery(target, Date.now())
  )
    throw new ConflictException(
      'This schedule changed. Refresh the post before trying again.',
    );
}
