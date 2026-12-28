import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import type { PublishResult } from '@api/index';
import { TargetExecutionState } from '@genfeedai/contracts';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { LoggerService } from '@libs/logger/logger.service';
import type { PrismaService } from '@libs/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';
import {
  createChannelTargetError,
  createRetryScheduledResult,
  getPublishErrorMessage,
} from '@workers/crons/posts/post-publish-error.util';
import {
  POLICY_CHECK_UNAVAILABLE_CODE,
  SCHEDULED_POST_POLICY_CHECK_GIVE_UP_SECONDS,
  SCHEDULED_POST_POLICY_CHECK_WAIT_SECONDS,
  SCHEDULED_POST_RETRY_BACKOFF_SECONDS,
} from '@workers/services/scheduled-post.constants';
import type { ScheduledPostDeliveryService } from '@workers/services/scheduled-post-delivery.service';
import type { ScheduledPostFailureService } from '@workers/services/scheduled-post-failure.service';
import { isScheduledTimeMissed } from '@workers/services/scheduled-post-missed.util';

interface PolicyCheckRetryDeps {
  delivery: Pick<ScheduledPostDeliveryService, 'failTerminalValidation'>;
  failures: Pick<ScheduledPostFailureService, 'keepScheduled'>;
  logger: Pick<LoggerService, 'warn'>;
  prisma: Pick<PrismaService, 'postGroup'>;
}

/** What a due post does when its brand Policy check could not run. */
type PolicyCheckPlan =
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
function planPolicyCheckRetry(
  post: PostEntity,
  now: Date,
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

/**
 * The brand Policy check of a due post could not run. The post stays scheduled
 * and the sweep claims it again later, which runs the check again before
 * anything is sent. It fails once the give-up window has passed, when it missed
 * its time, or when it cannot be kept scheduled.
 */
export const retryPolicyCheck = traced(
  'retryPolicyCheck',
  async (
    { delivery, failures, logger, prisma }: PolicyCheckRetryDeps,
    post: PostEntity,
    error: Error,
  ): Promise<PublishResult | { reason: 'not_eligible'; skipped: true }> => {
    // A post in PUBLISHING may already be with its provider.
    const plan =
      post.targetExecutionState === TargetExecutionState.SCHEDULED &&
      !(await isScheduledTimeMissed(prisma, post))
        ? planPolicyCheckRetry(post, new Date())
        : null;
    if (plan?.kind !== 'wait') {
      return delivery.failTerminalValidation(
        post,
        plan ? new Error(plan.message) : error,
      );
    }
    try {
      const isWaiting = await failures.keepScheduled(
        post,
        createChannelTargetError(
          POLICY_CHECK_UNAVAILABLE_CODE,
          plan.message,
          true,
          plan.firstFailedAt,
        ),
        plan.lastAttemptAt,
      );
      logger.warn('Brand Policy check could not run', {
        isWaiting,
        postId: post.id,
      });
      // Whoever changed the post since owns it now.
      if (!isWaiting) return { reason: 'not_eligible', skipped: true };
    } catch (persistError: unknown) {
      logger.warn('Could not keep a post scheduled for its Policy check', {
        error: getPublishErrorMessage(persistError),
        postId: post.id,
      });
      return delivery.failTerminalValidation(post, error);
    }
    return createRetryScheduledResult(post.platform ?? '');
  },
);
