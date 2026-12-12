import type { PublishResult } from '@api/index';
import {
  X_QUOTE_REFUSED_CODE,
  X_QUOTED_POST_UNAVAILABLE_CODE,
} from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';
import {
  getPublishErrorCode,
  getPublishErrorMessage,
  isAmbiguousPublishError,
  isAmbiguousPublishResult,
  isRetryablePublishError,
  toPublishFailureCause,
} from '@workers/crons/posts/post-publish-error.util';

/** Attempts a follow-up gets before it is failed, not retried again. */
export const MAX_FOLLOW_UP_ATTEMPTS = 3;

export type PostFollowUpFailure =
  /** Nothing was sent and it may go again at the next sweep. */
  | { kind: 'retry'; code: string; message: string }
  /** It may have been sent. It is never sent again without the person. */
  | { kind: 'unknown'; code: string; message: string }
  /** The API refused it; the person posts it by hand. */
  | { kind: 'manual'; code: string; message: string }
  | { kind: 'failed'; code: string; message: string };

const OUTCOME_UNKNOWN_MESSAGE =
  'The network may have accepted it before the answer was lost. Check the destination account before sending it again, so it is not posted twice.';

/**
 * What a failed follow-up delivery means. A follow-up whose outcome is
 * unknown is held, never retried: a second attempt could post it twice.
 */
export function classifyFollowUpFailure(input: {
  attempts: number;
  /** A thrown provider failure. */
  error?: unknown;
  /** A returned failure. */
  result?: PublishResult;
}): PostFollowUpFailure {
  const cause =
    input.error !== undefined
      ? input.error
      : input.result
        ? toPublishFailureCause(input.result)
        : 'Follow-up failed';
  const message =
    input.error !== undefined
      ? getPublishErrorMessage(input.error)
      : (input.result?.error ?? 'Follow-up failed');
  const code =
    input.result?.errorCode ??
    (input.error !== undefined ? getPublishErrorCode(input.error) : 'failed');

  if (code === X_QUOTE_REFUSED_CODE) {
    return { code, kind: 'manual', message };
  }
  if (code === X_QUOTED_POST_UNAVAILABLE_CODE) {
    return { code, kind: 'failed', message };
  }

  const isUnknown =
    input.error !== undefined
      ? isAmbiguousPublishError(input.error)
      : input.result
        ? isAmbiguousPublishResult(input.result)
        : false;
  if (isUnknown) {
    return {
      code: 'outcome_unknown',
      kind: 'unknown',
      message: OUTCOME_UNKNOWN_MESSAGE,
    };
  }

  if (
    isRetryablePublishError(cause) &&
    input.attempts < MAX_FOLLOW_UP_ATTEMPTS
  ) {
    return { code, kind: 'retry', message };
  }
  return { code, kind: 'failed', message };
}
