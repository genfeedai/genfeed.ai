import type { SchedulerPostTarget } from '@api/collections/post-groups/services/post-group.types';
import { ReleaseStatus, TargetExecutionState } from '@genfeedai/contracts';
import type {
  UpdateChannelTargetInput,
  UpdateReleaseGroupInput,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { ConflictException } from '@nestjs/common';

const PUBLISHED_SCHEDULE_LOCKED_MESSAGE =
  'A published post is locked and cannot be rescheduled. Publish it again to schedule a new post.';

/**
 * A published post is history: its schedule never moves. Publishing it again
 * creates a new post instead.
 */
export function assertReleaseScheduleUnlocked(status: ReleaseStatus): void {
  if (status === ReleaseStatus.PUBLISHED) {
    throw new ConflictException(PUBLISHED_SCHEDULE_LOCKED_MESSAGE);
  }
}

/** An edit of a release that changes when, or how often, it goes out. */
export function assertReleaseEditKeepsSchedule(
  input: UpdateReleaseGroupInput,
  currentStatus: ReleaseStatus,
): void {
  if (
    input.scheduledDate !== undefined ||
    input.timezone !== undefined ||
    input.recurrence !== undefined
  ) {
    assertReleaseScheduleUnlocked(currentStatus);
  }
}

/** A published channel target keeps the time it went out. */
export function assertTargetScheduleUnlocked(
  target: Pick<SchedulerPostTarget, 'targetExecutionState'>,
  input: UpdateChannelTargetInput,
): void {
  if (
    (input.scheduledDate !== undefined || input.timezone !== undefined) &&
    target.targetExecutionState === TargetExecutionState.PUBLISHED
  ) {
    throw new ConflictException(PUBLISHED_SCHEDULE_LOCKED_MESSAGE);
  }
}

/**
 * A channel's replies are queued behind its post, so they can change only while
 * the post can: before this edit and after it.
 */
export function assertTargetAttachmentsEditable(
  target: Pick<SchedulerPostTarget, 'targetExecutionState'>,
  input: UpdateChannelTargetInput,
  editableStates: ReadonlySet<string>,
): void {
  if (
    input.attachments !== undefined &&
    !(
      editableStates.has(target.targetExecutionState) &&
      editableStates.has(input.executionState ?? target.targetExecutionState)
    )
  ) {
    throw new ConflictException(
      'The replies of a post that is publishing, published or cancelled cannot be changed.',
    );
  }
}
