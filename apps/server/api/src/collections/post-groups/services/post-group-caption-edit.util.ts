import type { SchedulerPostTarget } from '@api/collections/post-groups/services/post-group.types';
import { assertReleaseEditKeepsSchedule } from '@api/collections/post-groups/services/post-group-schedule-lock.util';
import type { PublishingCapability } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { ReleaseStatus, TargetExecutionState } from '@genfeedai/contracts';
import type { UpdateReleaseGroupInput } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';

/**
 * An edit that only changes the release's text or title: no media, channel,
 * schedule, status or brand change.
 */
function isCaptionOnlyEdit(input: UpdateReleaseGroupInput): boolean {
  const changesText =
    input.baseContent !== undefined || input.title !== undefined;
  return (
    changesText &&
    input.attachments === undefined &&
    input.brandId === undefined &&
    input.campaignId === undefined &&
    input.media === undefined &&
    input.recurrence === undefined &&
    input.scheduledDate === undefined &&
    input.status === undefined &&
    input.timezone === undefined
  );
}

/** Every channel target of the release has already published. */
function isEveryTargetPublished(
  targets: readonly Pick<SchedulerPostTarget, 'targetExecutionState'>[],
): boolean {
  return (
    targets.length > 0 &&
    targets.every(
      (target) =>
        target.targetExecutionState === TargetExecutionState.PUBLISHED,
    )
  );
}

/** An edit that changes what is sent, to whom or when, so it needs re-approval. */
export function changesReleaseDelivery(
  input: UpdateReleaseGroupInput,
): boolean {
  return (
    input.attachments !== undefined ||
    input.baseContent !== undefined ||
    input.brandId !== undefined ||
    input.media !== undefined ||
    input.recurrence !== undefined ||
    input.scheduledDate !== undefined ||
    input.timezone !== undefined
  );
}

/**
 * The publishing scope an edit of a release needs. A text-only edit of a
 * release whose targets have all published sends nothing: it fixes the stored
 * record, so it needs only the draft scope and no re-approval. An edit that
 * moves the schedule of a published release is refused.
 */
export function classifyReleaseEdit(
  input: UpdateReleaseGroupInput,
  currentStatus: ReleaseStatus,
  currentTargets: readonly Pick<SchedulerPostTarget, 'targetExecutionState'>[],
): { capability: PublishingCapability; isPublishedCaptionEdit: boolean } {
  assertReleaseEditKeepsSchedule(input, currentStatus);
  if (isCaptionOnlyEdit(input) && isEveryTargetPublished(currentTargets)) {
    return { capability: 'draft', isPublishedCaptionEdit: true };
  }
  const nextStatus = input.status ?? currentStatus;
  const changesPublishState =
    nextStatus === ReleaseStatus.PUBLISHED ||
    nextStatus === ReleaseStatus.PUBLISHING ||
    nextStatus === ReleaseStatus.PARTIALLY_PUBLISHED;
  const changesScheduleIntent =
    !changesPublishState &&
    (currentStatus !== ReleaseStatus.DRAFT ||
      nextStatus !== ReleaseStatus.DRAFT ||
      input.recurrence !== undefined ||
      input.scheduledDate !== undefined ||
      input.timezone !== undefined);
  const capability = changesPublishState
    ? 'publish'
    : changesScheduleIntent
      ? 'schedule'
      : 'draft';
  return { capability, isPublishedCaptionEdit: false };
}

/** The publishing scope that making a release in this status needs. */
export function publishingCapabilityForReleaseStatus(
  status: ReleaseStatus,
): PublishingCapability {
  if (status === ReleaseStatus.DRAFT) {
    return 'draft';
  }
  if (
    status === ReleaseStatus.PUBLISHED ||
    status === ReleaseStatus.PUBLISHING ||
    status === ReleaseStatus.PARTIALLY_PUBLISHED
  ) {
    return 'publish';
  }
  return 'schedule';
}
