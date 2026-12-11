import {
  isReplicateSubmissionRejected,
  ReplicateProviderError,
  toReplicateProviderError,
} from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { AgentFailureReason } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

const apiError = (status: number) => ({
  message: `status ${status}`,
  response: { status },
});

describe('toReplicateProviderError', () => {
  it.each([
    [402, AgentFailureReason.INSUFFICIENT_CREDITS, false],
    [429, AgentFailureReason.RATE_LIMITED, true],
    [401, AgentFailureReason.PROVIDER_AUTHENTICATION, false],
    [403, AgentFailureReason.PROVIDER_ACCESS_DENIED, false],
    [404, AgentFailureReason.MODEL_UNAVAILABLE, false],
    [422, AgentFailureReason.PROVIDER_CONFIGURATION, false],
  ])('types a %i refusal as a definite rejection', (status, reason, retry) => {
    const typed = toReplicateProviderError(apiError(status));

    expect(typed).toBeInstanceOf(ReplicateProviderError);
    expect((typed as ReplicateProviderError).reason).toBe(reason);
    expect((typed as ReplicateProviderError).isRetryable).toBe(retry);
    expect((typed as ReplicateProviderError).statusCode).toBe(status);
    expect(isReplicateSubmissionRejected(typed)).toBe(true);
  });

  it.each([
    [402, 'insufficient-credit'],
    [429, 'throttled'],
  ])(
    'marks a %i as a Replicate balance failure for Sentry',
    (status, failure) => {
      const typed = toReplicateProviderError(apiError(status));

      expect((typed as ReplicateProviderError).providerBalance).toEqual({
        failure,
        provider: 'replicate',
      });
    },
  );

  it.each([401, 403, 404, 422])(
    'does not mark a %i as a balance failure',
    (status) => {
      const typed = toReplicateProviderError(apiError(status));

      expect((typed as ReplicateProviderError).providerBalance).toBeUndefined();
    },
  );

  it.each([500, 502, 503, 408, 409])(
    'leaves a %i unclassified because the prediction may exist',
    (status) => {
      const raw = Object.assign(new Error('upstream'), {
        response: { status },
      });

      expect(toReplicateProviderError(raw)).toBe(raw);
      expect(isReplicateSubmissionRejected(raw)).toBe(false);
    },
  );

  it('leaves an error without a status unchanged', () => {
    const raw = new Error('socket hang up');

    expect(toReplicateProviderError(raw)).toBe(raw);
    expect(isReplicateSubmissionRejected(raw)).toBe(false);
  });
});
