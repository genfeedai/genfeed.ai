import {
  isReplicateSubmissionRejected,
  ReplicatePredictionFailedError,
  ReplicateProviderError,
} from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Maps a submission Replicate refused outright, or a prediction it reported
 * failed, to a client-facing NestJS
 * exception so it never leaves the video service as an unhandled 500. The
 * refusal is definite, so the output is already failed and its credits
 * released. Any other error is returned unchanged.
 */
export function toVideoDispatchException(error: unknown): unknown {
  if (error instanceof ReplicatePredictionFailedError) {
    return new HttpException(
      {
        detail:
          'The provider could not render this video. No credits were charged.',
        title: 'Provider failed the render',
      },
      HttpStatus.BAD_GATEWAY,
    );
  }
  if (!(error instanceof ReplicateProviderError)) return error;
  if (error.statusCode === 402 && !error.isRetryable) {
    return new HttpException(
      {
        detail: 'Replicate reported insufficient credit for this request.',
        title: 'Provider out of credit',
      },
      HttpStatus.BAD_GATEWAY,
    );
  }
  if (!isReplicateSubmissionRejected(error)) return error;
  if (error.statusCode === 429) {
    return new HttpException(
      {
        detail:
          'Replicate is throttling this account, usually because its credit balance is low. No credits were charged. Try again shortly.',
        title: 'Provider throttled',
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
  return new HttpException(
    {
      detail: 'Replicate refused this request. No credits were charged.',
      title: 'Provider rejected the request',
    },
    HttpStatus.BAD_GATEWAY,
  );
}
