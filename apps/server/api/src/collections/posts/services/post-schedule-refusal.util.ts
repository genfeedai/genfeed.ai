import type { IChannelTargetError } from '@genfeedai/contracts/interfaces';
import { HttpException } from '@nestjs/common';

export interface ScheduleRefusal {
  targetId: string;
  error: unknown;
}

/** Only an approval's public explanation belongs in the bell and email. */
export function scheduleRefusalError(error: unknown): IChannelTargetError {
  const body =
    error instanceof HttpException && error.getStatus() < 500
      ? error.getResponse()
      : null;
  let message =
    'We could not check this post for publishing. Please try again.';
  if (typeof body === 'string') message = body;
  if (body && typeof body === 'object') {
    if ('detail' in body && typeof body.detail === 'string')
      message = body.detail;
    else if ('message' in body && typeof body.message === 'string')
      message = body.message;
    if ('diagnostics' in body && Array.isArray(body.diagnostics)) {
      // A file may also be too large. Explain the issue an encode cannot fix first.
      const blockers = body.diagnostics.filter((d) => d?.severity === 'error');
      const problem =
        blockers.find(
          (d) => d.property === 'duration' || d.property === 'aspectRatio',
        ) ?? blockers[0];
      if (problem?.code === 'media_conversion_failed')
        message = 'The video could not be converted for this channel.';
      else if (problem?.property === 'duration')
        message = problem.code?.endsWith('_above_maximum')
          ? 'The video is too long for this channel.'
          : 'The video is too short for this channel.';
      else if (problem?.property === 'aspectRatio')
        message =
          problem.kind === 'image'
            ? 'This channel does not accept the shape of the image.'
            : 'This channel does not accept the shape of the video.';
      else if (
        ['fileSize', 'height', 'width'].includes(problem?.property) &&
        problem.code?.endsWith('_above_maximum')
      )
        message =
          problem.kind === 'image'
            ? 'The image is too large for this channel.'
            : 'The video is too large for this channel.';
    }
  }
  return {
    code: 'schedule_approval_refused',
    failedAt: new Date().toISOString(),
    isRetryable: false,
    message,
  };
}

/** Preserve typed holds and their HTTP status, including YouTube member approval. */
export function reportScheduleRefusals(refusals: ScheduleRefusal[]): void {
  if (!refusals.length) return;
  const first = refusals[0].error;
  const refusedTargets = refusals.map(({ targetId, error }) => ({
    targetId,
    reason: scheduleRefusalError(error).message,
  }));
  if (first instanceof Error) Object.assign(first, { refusedTargets });
  throw first;
}
