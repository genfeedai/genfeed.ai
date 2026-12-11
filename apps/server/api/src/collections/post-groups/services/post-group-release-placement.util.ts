import type { SchedulerPostTarget } from '@api/collections/post-groups/services/post-group.types';
import { TargetExecutionState } from '@genfeedai/contracts';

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

/** The calendar follows the channel posts; it has no independent placement. */
export function releasePlacement(
  targets: readonly Pick<
    SchedulerPostTarget,
    'scheduledDate' | 'publishedAt' | 'targetExecutionState'
  >[],
): Date | null {
  const activeTargets = targets.filter(
    (target) =>
      target.targetExecutionState !== TargetExecutionState.CANCELLED &&
      target.targetExecutionState !== TargetExecutionState.SKIPPED,
  );
  const scheduledTimes = (
    activeTargets.length ? activeTargets : targets
  ).flatMap((target) => {
    const at = target.scheduledDate
      ? placedAtOrBeforePublish(target.scheduledDate, target.publishedAt)
      : target.publishedAt;
    return at ? [at.getTime()] : [];
  });
  return scheduledTimes.length ? new Date(Math.min(...scheduledTimes)) : null;
}
