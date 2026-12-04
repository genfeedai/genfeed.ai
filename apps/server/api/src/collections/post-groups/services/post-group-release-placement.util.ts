import type {
  SchedulerPostGroup,
  SchedulerPostTarget,
} from '@api/collections/post-groups/services/post-group.types';
import { ReleaseStatus, TargetExecutionState } from '@genfeedai/contracts';

/**
 * Where the release sits on a calendar. The group's own `scheduledAt` goes
 * stale the moment one of its targets is rescheduled on its own (a retry, a
 * post edited from its page, a reopen), so a queued release is placed by the
 * earliest schedule of the targets that will actually go out.
 *
 * The group's value stays authoritative where it is a deliberate placement:
 * a live release, and a queued one already past due, are the two cases the
 * calendar lets an operator move "card only" without touching the targets.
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
    return group.scheduledAt;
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

  const isQueued =
    status === ReleaseStatus.SCHEDULED || status === ReleaseStatus.PAUSED;
  if (
    isQueued &&
    group.scheduledAt &&
    group.scheduledAt.getTime() <= now.getTime()
  ) {
    return group.scheduledAt;
  }

  return new Date(Math.min(...queuedTimes));
}
