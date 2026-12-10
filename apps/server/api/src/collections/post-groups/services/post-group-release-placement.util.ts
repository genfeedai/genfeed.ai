import type {
  SchedulerPostGroup,
  SchedulerPostTarget,
} from '@api/collections/post-groups/services/post-group.types';
import { ReleaseStatus, TargetExecutionState } from '@genfeedai/contracts';

/**
 * A post that went live ahead of its slot keeps the slot as its scheduled
 * date, because that date is part of the approved content and is never
 * rewritten. Readers place a published post at the moment it went live, so a
 * calendar or a report never shows it in the future of its own publish time.
 */
export function placedAtOrBeforePublish(
  scheduledAt: Date | null,
  publishedAt: Date | null | undefined,
): Date | null {
  if (!scheduledAt || !publishedAt) {
    return scheduledAt;
  }
  return publishedAt.getTime() < scheduledAt.getTime()
    ? publishedAt
    : scheduledAt;
}

/**
 * Where the release sits on a calendar. The group's own `scheduledAt` goes
 * stale the moment one of its targets is rescheduled on its own (a retry, a
 * post edited from its page, a reopen), so a queued release is placed by the
 * earliest schedule of the targets that will actually go out.
 *
 * The group's value stays authoritative where it is a deliberate placement:
 * a live release, and an overdue queued one moved forward from its targets,
 * are the cases the calendar lets an operator move "card only". A group slot
 * earlier than every active target is stale after rescheduling, even once
 * that old slot is past due.
 */
export function releasePlacement(
  group: SchedulerPostGroup,
  targets: readonly SchedulerPostTarget[],
  status: ReleaseStatus,
  now: Date,
): Date | null {
  const isLive =
    status === ReleaseStatus.PUBLISHED ||
    status === ReleaseStatus.PARTIALLY_PUBLISHED ||
    targets.some(
      (target) =>
        target.targetExecutionState === TargetExecutionState.PUBLISHED,
    );
  if (isLive) {
    // A card moved on its own sits away from every target's slot and stays
    // where the operator put it. A card still on the slot of a target that went
    // live ahead of it is just the stale slot, so it follows the publish time.
    const stale = targets.find(
      (target) =>
        target.targetExecutionState === TargetExecutionState.PUBLISHED &&
        target.scheduledDate &&
        group.scheduledAt &&
        target.scheduledDate.getTime() === group.scheduledAt.getTime(),
    );
    return placedAtOrBeforePublish(
      group.scheduledAt,
      stale ? stale.publishedAt : null,
    );
  }

  const queuedTimes = targets
    .filter(
      (target) =>
        target.targetExecutionState !== TargetExecutionState.CANCELLED &&
        target.targetExecutionState !== TargetExecutionState.SKIPPED,
    )
    .flatMap((target) => (target.scheduledDate ? [target.scheduledDate] : []))
    .map((date) => date.getTime());
  if (queuedTimes.length === 0) {
    return group.scheduledAt;
  }
  const earliestQueuedTime = Math.min(...queuedTimes);

  const isQueued =
    status === ReleaseStatus.SCHEDULED || status === ReleaseStatus.PAUSED;
  if (
    isQueued &&
    group.scheduledAt &&
    group.scheduledAt.getTime() <= now.getTime() &&
    group.scheduledAt.getTime() >= earliestQueuedTime
  ) {
    return group.scheduledAt;
  }

  return new Date(earliestQueuedTime);
}
