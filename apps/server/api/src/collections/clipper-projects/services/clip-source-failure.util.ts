import { toWorkflowFailureReason } from '@api/collections/workflows/utils/workflow-failure-reason.util';
import {
  CLIPPER_SOURCE_DOWNLOAD_FAILED_CODE,
  CLIPPER_SOURCE_NO_SPEECH_FAILURE,
  CLIPPER_SOURCE_TOO_LONG_CODE,
  type ClipperSourceContract,
  type ClipperSourceFailure,
  YOUTUBE_SOURCE_FAILURES,
} from '@genfeedai/contracts/interfaces';
import { BadRequestException } from '@nestjs/common';

const TOO_LONG_PATTERN =
  /This video is longer than \d+ minutes\. Pick a shorter one\.|Clip sources may be up to 6 hours long\./;

const YT_DLP_PATTERN = /\byt-dlp\b/;

/**
 * What a person reads when a clip run fails, and whether running it again can
 * help. The error arrives as text with the step and job it passed through.
 */
export function toClipSourceFailure(
  workflowError: string,
): ClipperSourceFailure {
  const youtube = YOUTUBE_SOURCE_FAILURES.find(({ message }) =>
    workflowError.includes(message),
  );
  if (youtube) {
    return { ...youtube, retryable: false };
  }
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
  if (YT_DLP_PATTERN.test(workflowError)) {
    return {
      code: CLIPPER_SOURCE_DOWNLOAD_FAILED_CODE,
      message:
        'We could not download this video from YouTube. Try again, or upload the video file.',
      retryable: true,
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
