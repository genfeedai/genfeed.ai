import { readHttpExceptionDetail } from '@api/helpers/utils/error-response/http-exception-detail.util';
import { BeatApiConfirmedFailureError } from '@api/services/integrations/beatapi/beatapi.service';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { FalRequestFailedError } from '@api/services/integrations/fal/errors/fal-request-failed.error';
import { FliqSubmissionRejectedError } from '@api/services/integrations/fliq/fliq.service';
import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import { HiggsFieldProviderError } from '@api/services/integrations/higgsfield/errors/higgsfield-provider.error';
import { KlingSubmissionRejectedError } from '@api/services/integrations/klingai/services/klingai.service';
import {
  isReplicateSubmissionRejected,
  ReplicatePredictionFailedError,
  ReplicateProviderError,
} from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { ValidationError as FalValidationError } from '@fal-ai/client';
import { HttpException, HttpStatus } from '@nestjs/common';
import { isAxiosError } from 'axios';

/**
 * True when the provider's own answer shows the output can never arrive, so
 * its credit hold may be released at once: BeatAPI or Replicate refused or failed it, or
 * fal reported it failed, removed it from the queue or rejected it as invalid
 * (its own client's `ValidationError`, HTTP 422, which is not an axios error).
 * A wait that merely ran out is not one: the request may still be running.
 */
export function isKnownVideoDispatchFailure(error: unknown): boolean {
  return (
    error instanceof KlingSubmissionRejectedError ||
    error instanceof FliqSubmissionRejectedError ||
    error instanceof HeyGenSubmissionRejectedError ||
    (isAxiosError(error) &&
      [400, 401, 403, 404, 422, 429].includes(error.response?.status ?? 0)) ||
    error instanceof BeatApiConfirmedFailureError ||
    error instanceof FalOutOfCreditError ||
    error instanceof FalRequestFailedError ||
    error instanceof FalValidationError ||
    (error instanceof HiggsFieldProviderError &&
      error.statusCode !== undefined &&
      [400, 401, 403, 404, 422, 429].includes(error.statusCode)) ||
    isReplicateSubmissionRejected(error)
  );
}

const NO_CHARGE_STATEMENT = 'No credits were charged.';

/**
 * A refusal covers the outputs it hit, not the whole generation. When sibling
 * outputs were already accepted they stay funded and rendering, so the
 * statement is limited to the refused output.
 */
function scopeFundingStatement(
  detail: string,
  acceptedOutputs: number,
): string {
  return acceptedOutputs > 0
    ? detail.replace(
        NO_CHARGE_STATEMENT,
        `No credits were charged for the refused output. The ${acceptedOutputs} accepted ${acceptedOutputs === 1 ? 'output is' : 'outputs are'} still rendering and stay charged.`,
      )
    : detail;
}

/**
 * Maps a submission Replicate refused outright, or a prediction it reported
 * failed, to a client-facing NestJS
 * exception so it never leaves the video service as an unhandled 500. The
 * refusal is definite, so the output is already failed and its credits
 * released. Any other error is returned unchanged.
 */
export function toVideoDispatchException(
  error: unknown,
  acceptedOutputs = 0,
): unknown {
  if (
    error instanceof ReplicatePredictionFailedError ||
    error instanceof FalRequestFailedError
  ) {
    return new HttpException(
      {
        detail: scopeFundingStatement(
          'The provider could not render this video. No credits were charged.',
          acceptedOutputs,
        ),
        title: 'Provider failed the render',
      },
      HttpStatus.BAD_GATEWAY,
    );
  }
  if (!(error instanceof ReplicateProviderError)) return error;
  if (error.statusCode === 402 && !error.isRetryable) {
    return new HttpException(
      {
        detail:
          'Replicate reported insufficient credit for this request. This is not about your Genfeed credits. Try another model.',
        title: 'Provider out of credit',
      },
      HttpStatus.BAD_GATEWAY,
      { cause: error },
    );
  }
  if (!isReplicateSubmissionRejected(error)) return error;
  if (error.statusCode === 429) {
    return new HttpException(
      {
        detail: scopeFundingStatement(
          'Replicate is limiting requests right now. No credits were charged. Try again shortly.',
          acceptedOutputs,
        ),
        title: 'Provider throttled',
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
  return new HttpException(
    {
      detail: scopeFundingStatement(
        'Replicate refused this request. No credits were charged.',
        acceptedOutputs,
      ),
      title: 'Provider rejected the request',
    },
    HttpStatus.BAD_GATEWAY,
  );
}

const DEFAULT_PRE_SUBMISSION_FAILURE =
  'Generation failed before provider submission';

/**
 * Safe user-facing reason written to `generationError` when a video generation
 * fails at submit and its hold is released.
 */
export function videoDispatchFailureReason(error: unknown): string {
  const mapped = toVideoDispatchException(error);
  if (mapped instanceof HttpException) {
    const detail = readHttpExceptionDetail(mapped);
    if (detail) return detail;
  }
  return DEFAULT_PRE_SUBMISSION_FAILURE;
}

/**
 * The reason kept on a failed output the provider never confirmed: a mapped
 * provider reason when there is one, otherwise the error's own message, so a
 * failure can be explained after the fact instead of reading "Processing
 * failed". Capped; it is stored, not pushed to the client.
 */
export function videoFailureReason(error: unknown): string {
  const reason = videoDispatchFailureReason(error);
  if (reason !== DEFAULT_PRE_SUBMISSION_FAILURE) return reason;
  const message = error instanceof Error ? error.message.trim() : '';
  return message ? message.slice(0, 300) : reason;
}
