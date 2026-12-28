import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import type { PublishResult } from '@api/index';
import { PublishErrorKind } from '@genfeedai/contracts';
import {
  PublishError,
  readPublishErrorKind,
} from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { LoggerService } from '@libs/logger/logger.service';
import { ProviderPublishAttemptUnavailableError } from '@workers/services/scheduled-post-provider-receipt.util';

const CHECK_BROKE_MESSAGE =
  'The checks before publishing could not be completed, so this post was not sent.';

type CheckError = {
  error: unknown;
  logger: Pick<LoggerService, 'error'>;
  post: PostEntity;
  url: string;
  workflowExecutionId: string;
};

/**
 * An error that says nothing about itself, thrown before the provider call,
 * means that a check could not run, not that it refused the post: try again.
 * It is logged here, because the retry stores and shows plain words only.
 */
function classifyCheckError({
  error,
  logger,
  post,
  url,
}: Omit<CheckError, 'workflowExecutionId'>): unknown {
  const isClassified =
    readPublishErrorKind(error) !== null ||
    (isRecord(error) && typeof error.isRetryable === 'boolean');
  if (isClassified) return error;
  logger.error(`${url} check before publishing broke`, error, {
    postId: post.id.toString(),
    retryCount: post.retryCount || 0,
  });
  return new PublishError(PublishErrorKind.RETRY_LATER, CHECK_BROKE_MESSAGE, {
    cause: error,
  });
}

/**
 * Records an error thrown while the post was reserved and nothing was sent.
 * When it cannot be recorded, or the post is no longer this run's to move, the
 * run reports no outcome: a post still PUBLISHING is taken up by a later sweep,
 * and one that was refused, published or taken over stays as it is.
 */
export async function recordCheckError(
  { error, logger, post, url, workflowExecutionId }: CheckError,
  record: (
    post: PostEntity,
    cause: unknown,
    workflowExecutionId: string,
    onNotApplied: () => never,
  ) => Promise<PublishResult>,
): Promise<PublishResult> {
  const cause = classifyCheckError({ error, logger, post, url });
  try {
    return await record(post, cause, workflowExecutionId, () => {
      throw new Error('This run no longer holds the post.');
    });
  } catch (recordError: unknown) {
    throw new ProviderPublishAttemptUnavailableError(post.id, recordError);
  }
}
