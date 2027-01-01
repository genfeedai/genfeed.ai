import {
  isKnownVideoDispatchFailure,
  toVideoDispatchException,
  videoDispatchFailureReason,
  videoFailureReason,
} from '@api/collections/videos/services/video-generation-dispatch-error.util';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { ReplicateProviderError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { ApiError, ValidationError } from '@fal-ai/client';
import { AgentFailureReason } from '@genfeedai/contracts';
import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

function throttled(): ReplicateProviderError {
  return new ReplicateProviderError(
    AgentFailureReason.RATE_LIMITED,
    'Replicate throttled the request',
    { isRetryable: true, statusCode: 429 },
  );
}

function detailOf(exception: unknown): string {
  if (!(exception instanceof HttpException)) throw new Error('not http');
  const body = exception.getResponse() as { detail: string };
  return body.detail;
}

describe('toVideoDispatchException', () => {
  it('states that no credits were charged when no output was accepted', () => {
    expect(detailOf(toVideoDispatchException(throttled()))).toContain(
      'No credits were charged. Try again shortly.',
    );
  });

  it('limits the no-charge statement to the refused output when siblings were accepted', () => {
    const detail = detailOf(toVideoDispatchException(throttled(), 2));

    expect(detail).toContain('No credits were charged for the refused output.');
    expect(detail).toContain('The 2 accepted outputs are still rendering');
    expect(detail).not.toContain('No credits were charged. ');
  });

  it('uses the singular for one accepted sibling', () => {
    expect(detailOf(toVideoDispatchException(throttled(), 1))).toContain(
      'The 1 accepted output is still rendering',
    );
  });
});

describe('videoFailureReason', () => {
  it('keeps the error message when no provider reason maps to it', () => {
    expect(
      videoFailureReason(new Error('image is required for WAN Video 2.2')),
    ).toBe('image is required for WAN Video 2.2');
  });

  it('prefers the mapped provider reason', () => {
    expect(videoFailureReason(throttled())).toContain('limiting requests');
  });

  it('falls back to the generic reason for a non-error and caps long messages', () => {
    expect(videoFailureReason(undefined)).toBe(
      'Generation failed before provider submission',
    );
    expect(videoFailureReason(new Error('x'.repeat(500)))).toHaveLength(300);
  });
});

describe('isKnownVideoDispatchFailure', () => {
  it("treats fal's own validation rejection (HTTP 422) as a known failure, so the hold is released", () => {
    const error = new ValidationError({
      body: { detail: [] },
      message: '',
      requestId: 'req-1',
      status: 422,
    });

    expect(isKnownVideoDispatchFailure(error)).toBe(true);
  });

  it('keeps the hold for any other fal API error, whose outcome is unknown', () => {
    const error = new ApiError({
      body: {},
      message: 'upstream error',
      requestId: 'req-2',
      status: 500,
    });

    expect(isKnownVideoDispatchFailure(error)).toBe(false);
  });
});

describe('a fal account without credit', () => {
  const refusal = new FalOutOfCreditError({ isCustomerKey: false });

  it('is a final failure the caller and the job can both read', () => {
    expect(isKnownVideoDispatchFailure(refusal)).toBe(true);
    expect(toVideoDispatchException(refusal)).toBe(refusal);
    expect(videoDispatchFailureReason(refusal)).toBe(
      'Provider out of credit: fal reported insufficient credit for this request. This is not about your Genfeed credits. Try another model.',
    );
  });
});
