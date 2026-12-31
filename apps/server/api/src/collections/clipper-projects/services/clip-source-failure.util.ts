import { toWorkflowFailureReason } from '@api/collections/workflows/utils/workflow-failure-reason.util';
import {
  CLIPPER_SOURCE_NO_SPEECH_FAILURE,
  CLIPPER_SOURCE_TOO_LONG_CODE,
  type ClipperSourceContract,
  type ClipperSourceFailure,
} from '@genfeedai/contracts/interfaces';
import { BadRequestException } from '@nestjs/common';

const TOO_LONG_PATTERN =
  /This video is longer than \d+ minutes\. Pick a shorter one\.|Clip sources may be up to 6 hours long\./;

/**
 * What a person reads when a clip run fails, and whether running it again can
 * help. The error arrives as text with the step and job it passed through.
 */
export function toClipSourceFailure(
  workflowError: string,
): ClipperSourceFailure {
  if (workflowError.includes(CLIPPER_SOURCE_NO_SPEECH_FAILURE.message)) {
    return { ...CLIPPER_SOURCE_NO_SPEECH_FAILURE, retryable: false };
  }
  const tooLong = TOO_LONG_PATTERN.exec(workflowError);
  if (tooLong) {
    return {
      code: CLIPPER_SOURCE_TOO_LONG_CODE,
      message: tooLong[0],
      retryable: false,
    };
  }
  return {
    code: 'clip_source_processing_failed',
    message: toWorkflowFailureReason(workflowError),
    retryable: true,
  };
}

export function assertClipSourceRetryable(source: ClipperSourceContract): void {
  if (source.failure?.retryable === false) {
    throw new BadRequestException(source.failure.message);
  }
  if (source.retryCount >= source.maxRetries) {
    throw new BadRequestException('The clip source retry limit was reached.');
  }
}
