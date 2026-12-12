import { PublishErrorKind } from '@genfeedai/contracts';
import {
  X_QUOTE_REFUSED_CODE,
  X_QUOTED_POST_UNAVAILABLE_CODE,
} from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';
import { PublishError } from '@genfeedai/contracts/interfaces';
import {
  classifyFollowUpFailure,
  MAX_FOLLOW_UP_ATTEMPTS,
} from '@workers/services/post-follow-up-outcome.util';

function failedResult(overrides: Record<string, unknown> = {}) {
  return {
    error: 'nope',
    executionState: 'failed',
    externalId: null,
    platform: 'twitter',
    success: false,
    url: '',
    ...overrides,
  } as never;
}

describe('classifyFollowUpFailure', () => {
  it('hands a quote X refused to the person to post by hand', () => {
    expect(
      classifyFollowUpFailure({
        attempts: 1,
        result: failedResult({ errorCode: X_QUOTE_REFUSED_CODE }),
      }).kind,
    ).toBe('manual');
  });

  it('fails a follow-up whose source post is gone', () => {
    expect(
      classifyFollowUpFailure({
        attempts: 1,
        result: failedResult({ errorCode: X_QUOTED_POST_UNAVAILABLE_CODE }),
      }).kind,
    ).toBe('failed');
  });

  it('never retries an outcome it cannot know, so it cannot post twice', () => {
    const thrown = new PublishError(PublishErrorKind.OUTCOME_UNKNOWN, 'reset');
    expect(classifyFollowUpFailure({ attempts: 1, error: thrown }).kind).toBe(
      'unknown',
    );
    expect(
      classifyFollowUpFailure({
        attempts: 1,
        result: failedResult({ errorKind: PublishErrorKind.OUTCOME_UNKNOWN }),
      }).kind,
    ).toBe('unknown');
  });

  it('retries a rate limit until the attempts run out', () => {
    const thrown = new PublishError(PublishErrorKind.RATE_LIMITED, 'slow down');
    expect(classifyFollowUpFailure({ attempts: 1, error: thrown }).kind).toBe(
      'retry',
    );
    expect(
      classifyFollowUpFailure({
        attempts: MAX_FOLLOW_UP_ATTEMPTS,
        error: thrown,
      }).kind,
    ).toBe('failed');
  });

  it('fails a refusal that can never succeed', () => {
    expect(
      classifyFollowUpFailure({
        attempts: 1,
        error: new PublishError(PublishErrorKind.CONTENT_REJECTED, 'rejected'),
      }).kind,
    ).toBe('failed');
    expect(
      classifyFollowUpFailure({ attempts: 1, result: failedResult() }).kind,
    ).toBe('failed');
  });
});
