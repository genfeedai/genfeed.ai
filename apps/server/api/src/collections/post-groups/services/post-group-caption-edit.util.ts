import type { SchedulerPostTarget } from '@api/collections/post-groups/services/post-group.types';
import { TargetExecutionState } from '@genfeedai/contracts';
import type { UpdateReleaseGroupInput } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';

/**
 * An edit that only changes the release's text or title: no media, channel,
 * schedule, status or brand change.
 */
export function isCaptionOnlyEdit(input: UpdateReleaseGroupInput): boolean {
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
export function isEveryTargetPublished(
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
