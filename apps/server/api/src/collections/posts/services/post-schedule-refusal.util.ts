import { formatPlatformLabel } from '@genfeedai/contracts';
import type {
  IChannelTarget,
  IChannelTargetError,
} from '@genfeedai/contracts/interfaces';
import { HttpException, InternalServerErrorException } from '@nestjs/common';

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

type Destination = Pick<IChannelTarget, 'id' | 'credentialId' | 'platform'>;
interface ReleaseApproval {
  release: { id: string; targets?: readonly Destination[] };
  approvedIds: readonly string[];
  mode: 'scheduled' | 'immediate';
}

const outcomeKey = Symbol('releaseApproval');
interface ReleaseOutcome {
  releaseId: string;
  message: string;
  approved: Destination[];
}

export function readReleaseOutcome(error: unknown): ReleaseOutcome | undefined {
  return error instanceof Error
    ? (error as Error & { [outcomeKey]?: ReleaseOutcome })[outcomeKey]
    : undefined;
}

function describePartialApproval(
  { release, approvedIds, mode }: ReleaseApproval,
  refused: readonly { targetId: string; reason: string }[],
): ReleaseOutcome | undefined {
  const targets = release.targets ?? [];
  const approved = targets.filter((t) => approvedIds.includes(t.id));
  if (!approved.length) return;
  const label = (target: Destination) => {
    const channel = formatPlatformLabel(target.platform) ?? target.platform;
    return targets.some(
      (t) => t.id !== target.id && t.platform === target.platform,
    )
      ? `${channel} (${target.credentialId})`
      : channel;
  };
  const stopped = refused.map(({ targetId, reason }) => {
    const target = targets.find((t) => t.id === targetId);
    return `${target ? label(target) : targetId} was refused. ${reason}`;
  });
  const state =
    mode === 'scheduled' ? 'still scheduled' : 'queued for publishing';
  const verb = approved.length === 1 ? 'is' : 'are';
  const message = [
    ...stopped,
    `${approved.map(label).join(', ')} ${verb} ${state}. Do not send to ${approved.length === 1 ? 'that channel' : 'those channels'} again.`,
  ].join(' ');
  return { releaseId: release.id, message, approved };
}

/** Preserve typed holds and their HTTP status, including YouTube member approval. */
export function reportScheduleRefusals(
  refusals: ScheduleRefusal[],
  approval?: ReleaseApproval,
): void {
  if (!refusals.length) return;
  const first = refusals[0].error;
  const refusedTargets = refusals.map(({ targetId, error }) => ({
    targetId,
    reason: scheduleRefusalError(error).message,
  }));
  const outcome = approval && describePartialApproval(approval, refusedTargets);
  const error =
    first instanceof Error ? first : new InternalServerErrorException();
  Object.assign(error, {
    refusedTargets,
    ...(outcome ? { message: outcome.message, [outcomeKey]: outcome } : {}),
  });
  throw error;
}
