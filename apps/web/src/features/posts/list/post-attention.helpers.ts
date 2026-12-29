import { isRefusedSchedule } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';

/** A member's own pause is not a request for help. */
export function needsPostAttention(post: {
  status?: string | null;
  targetExecutionState?: string | null;
  targetError?: unknown;
}): boolean {
  return (
    post.status?.toLowerCase() === 'failed' ||
    isRefusedSchedule(post.targetExecutionState, post.targetError)
  );
}
