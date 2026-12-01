import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import type { PublishResult } from '@api/index';
import { TargetExecutionState } from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';
import {
  createChannelTargetError,
  createFailedPublishResult,
} from '@workers/crons/posts/post-publish-error.util';
import { SCHEDULED_POST_RETRY_BACKOFF_SECONDS } from '@workers/services/scheduled-post.constants';
import { resolveUnverifiedDeferral } from '@workers/services/scheduled-post.utils';
import type {
  SchedulerPublishTargetUpdate,
  SchedulerPublishTransitionGuard,
} from '@workers/services/scheduler-publish-state.service';

interface UnverifiedDeferralDeps {
  logger: Pick<LoggerService, 'warn'>;
  logPrefix: string;
  notifyUnverified(post: PostEntity, attemptStartedAt: Date): Promise<void>;
  persistPublishState(
    post: PostEntity,
    update: SchedulerPublishTargetUpdate,
    reason: string,
    guard: SchedulerPublishTransitionGuard,
  ): Promise<boolean>;
}

/**
 * The provider outcome is unknown and cannot be verified yet. The occurrence
 * stays PUBLISHING for reconciliation with its own verification backoff;
 * this never touches the publish retry budget and never ends FAILED. Past
 * the verification window the error turns into an explicit operator-visible
 * `publish_outcome_unverified`, and verification continues at a slow backoff.
 */
export async function deferUnverifiedDelivery(
  deps: UnverifiedDeferralDeps,
  post: PostEntity,
  attemptStartedAt: Date,
  workflowExecutionId: string,
): Promise<PublishResult> {
  const now = new Date();
  const { backoffSeconds, code, isWindowExpired, message } =
    resolveUnverifiedDeferral(attemptStartedAt, now);

  deps.logger.warn(`${deps.logPrefix} deferring unverified publish`, {
    code,
    postId: post.id,
    retryCount: post.retryCount || 0,
  });
  // Discovery re-queues PUBLISHING posts once lastAttemptAt is older than the
  // retry backoff; date it ahead so the verification backoff applies instead.
  const persisted = await deps.persistPublishState(
    post,
    {
      error: createChannelTargetError(code, message, true),
      executionState: TargetExecutionState.PUBLISHING,
      lastAttemptAt: new Date(
        now.getTime() +
          (backoffSeconds - SCHEDULED_POST_RETRY_BACKOFF_SECONDS) * 1000,
      ),
      workflowExecutionId,
    },
    message,
    {
      expectedWorkflowExecutionId: workflowExecutionId,
      priorExecutionStates: [TargetExecutionState.PUBLISHING],
    },
  );
  if (isWindowExpired && persisted) {
    await deps.notifyUnverified(post, attemptStartedAt);
  }
  return {
    ...createFailedPublishResult('', message),
    executionState: TargetExecutionState.PUBLISHING,
  };
}
