import { TargetExecutionState } from '@genfeedai/contracts';
import { publishRecovery } from '@helpers/publisher/publish-recovery.helper';
import { ConflictException } from '@nestjs/common';

const fixes = {
  fixConnection: 'Reconnect the channel and reschedule from a draft.',
  fixContent: 'Edit the rejected content or media before publishing again.',
  fixCredits: 'Add credits and reschedule from a draft.',
  fixDuplicate:
    'Check the channel for the original post. Edit the duplicate before publishing again.',
  fixManual: 'Post the quote manually on X and confirm delivery.',
  fixParent: 'Resolve the parent post first.',
  fixProvider:
    'Genfeed could not post to this channel. This is on our side, not your account. Try again later from a draft.',
  fixQuota: 'Check the provider quota before rescheduling from a draft.',
};

export function assertPublishRetry(error: unknown): void {
  const fix = publishRecovery(error);
  if (fix) throw new ConflictException(fixes[fix]);
}

/** A retry must be eligible before approval and again at the persisted transition. */
export function resolvePublishRetry(
  target: { targetExecutionState: string; targetError: unknown },
  nextState: string | undefined,
): boolean {
  if (
    target.targetExecutionState !== TargetExecutionState.FAILED ||
    nextState !== TargetExecutionState.SCHEDULED
  )
    return false;
  assertPublishRetry(target.targetError);
  return true;
}
