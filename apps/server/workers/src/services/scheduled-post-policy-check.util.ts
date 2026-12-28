import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import {
  POLICY_CHECK_UNAVAILABLE_CODE,
  SCHEDULED_POST_POLICY_CHECK_GIVE_UP_SECONDS,
  SCHEDULED_POST_POLICY_CHECK_WAIT_SECONDS,
  SCHEDULED_POST_RETRY_BACKOFF_SECONDS,
} from '@workers/services/scheduled-post.constants';

/** What a due post does when its brand Policy check could not run. */
export type PolicyCheckPlan =
  | {
      kind: 'wait';
      /** When the check first could not run; kept across waits. */
      firstFailedAt: Date;
      /** Dated so the sweep picks the post up again at the next check. */
      lastAttemptAt: Date;
      message: string;
    }
  | { kind: 'give_up'; message: string };

/** When the check first failed for the date the post is due on now. */
function readFirstFailedAt(post: PostEntity, dueAt: number): Date | null {
  const { targetError } = post as unknown as { targetError?: unknown };
  if (
    !isRecord(targetError) ||
    targetError.code !== POLICY_CHECK_UNAVAILABLE_CODE
  ) {
    return null;
  }
  // A failure from before the due date belongs to an earlier schedule.
  const failedAt = new Date(String(targetError.failedAt ?? ''));
  return failedAt.getTime() >= dueAt ? failedAt : null;
}

function readDueAt(post: PostEntity, now: Date): number | null {
  const due = [post.scheduledDate, post.nextScheduledDate]
    .flatMap((date) => (date ? [new Date(date).getTime()] : []))
    .filter((time) => time <= now.getTime());
  return due.length > 0 ? Math.max(...due) : null;
}

/**
 * Waits and checks again for a limited time, then gives up. Null when nothing
 * would try the post again: the sweep only reads posts with a due date.
 */
export function planPolicyCheckRetry(
  post: PostEntity,
  now: Date = new Date(),
): PolicyCheckPlan | null {
  const dueAt = readDueAt(post, now);
  if (dueAt === null) return null;
  const firstFailedAt = readFirstFailedAt(post, dueAt) ?? now;
  if (
    now.getTime() - firstFailedAt.getTime() >=
    SCHEDULED_POST_POLICY_CHECK_GIVE_UP_SECONDS * 1000
  ) {
    return {
      kind: 'give_up',
      message: `The brand Policy check could not run for ${SCHEDULED_POST_POLICY_CHECK_GIVE_UP_SECONDS / 3600} hours, so this post was not published. Retry it, or review it in the app.`,
    };
  }
  const retryAt = new Date(
    now.getTime() + SCHEDULED_POST_POLICY_CHECK_WAIT_SECONDS * 1000,
  );
  return {
    firstFailedAt,
    kind: 'wait',
    lastAttemptAt: new Date(
      retryAt.getTime() - SCHEDULED_POST_RETRY_BACKOFF_SECONDS * 1000,
    ),
    message: `The brand Policy check could not run, so this post is not published yet. The check runs again at ${retryAt.toISOString()}.`,
  };
}
