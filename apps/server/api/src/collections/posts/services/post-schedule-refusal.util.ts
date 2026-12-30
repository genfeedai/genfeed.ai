import type { BrandLinkScope } from '@api/helpers/utils/brand-link-scope/brand-link-scope.util';
import { formatPlatformLabel } from '@genfeedai/contracts';
import type {
  IChannelTarget,
  IChannelTargetError,
  IHeldRelease,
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

const REFUSAL_REASON_LIMIT = 600;

interface HeldScheduleBody {
  code?: unknown;
  detail?: unknown;
  holdReason: string;
  violations?: unknown;
}

function readHeldScheduleBody(error: Error): HeldScheduleBody | null {
  if (!(error instanceof HttpException)) return null;
  const body = error.getResponse();
  if (body === null || typeof body !== 'object') return null;
  return typeof (body as HeldScheduleBody).holdReason === 'string'
    ? (body as HeldScheduleBody)
    : null;
}

/** The Policy rules a hold names, as `rule: detail`. */
function holdRules(hold: HeldScheduleBody): string[] {
  return Array.isArray(hold.violations)
    ? hold.violations
        .map((violation: { detail?: unknown; rule?: unknown }) =>
          [violation?.rule, violation?.detail]
            .filter((part): part is string => typeof part === 'string')
            .join(': '),
        )
        .filter((rule) => rule.length > 0)
    : [];
}

/**
 * Why a schedule was refused, for the release history. A publish hold's message
 * says why the post is held but not which hold it was, its error code or the
 * Policy rules it broke, so all of them are named.
 */
export function describeScheduleRefusal(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const hold = readHeldScheduleBody(error);
  if (!hold) return error.message;
  const rules = holdRules(hold);
  const detail = typeof hold.detail === 'string' ? hold.detail : error.message;
  const cause =
    typeof hold.code === 'string'
      ? `${hold.holdReason}, code ${hold.code}`
      : hold.holdReason;
  return [
    `held for review (${cause})`,
    detail,
    ...(rules.length > 0 ? [`Rules: ${rules.join('; ')}`] : []),
  ]
    .join(' ')
    .slice(0, REFUSAL_REASON_LIMIT);
}

type Destination = Pick<IChannelTarget, 'id' | 'credentialId' | 'platform'>;
interface ReleaseApproval {
  release: { id: string; targets?: readonly Destination[] };
  approvedIds: readonly string[];
  mode: 'scheduled' | 'immediate';
  /** Slugs of the release's own brand and organization, for its web link. */
  linkScope?: BrandLinkScope;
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

const heldReleaseKey = Symbol('heldRelease');

/** The existing release behind a refused approval, when there is one. */
export function readHeldRelease(error: unknown): IHeldRelease | undefined {
  return error instanceof Error
    ? (error as Error & { [heldReleaseKey]?: IHeldRelease })[heldReleaseKey]
    : undefined;
}

/** The release and its held posts, only as the release itself lists them. */
function describeHeldRelease(
  { release, linkScope }: ReleaseApproval,
  refusals: readonly ScheduleRefusal[],
): IHeldRelease {
  const targets = (release.targets ?? []).flatMap((target) => {
    const refusal = refusals.find(({ targetId }) => targetId === target.id);
    if (!refusal) return [];
    const hold =
      refusal.error instanceof Error
        ? readHeldScheduleBody(refusal.error)
        : null;
    const rules = hold ? holdRules(hold) : [];
    return [
      {
        credentialId: target.credentialId,
        platform: target.platform,
        reason: scheduleRefusalError(refusal.error).message,
        ...(rules.length > 0 ? { rules } : {}),
        targetId: target.id,
      },
    ];
  });
  return {
    brandSlug: linkScope?.brandSlug ?? null,
    organizationSlug: linkScope?.organizationSlug ?? null,
    releaseId: release.id,
    targets,
  };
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
    ...(approval
      ? { [heldReleaseKey]: describeHeldRelease(approval, refusals) }
      : {}),
    ...(outcome ? { message: outcome.message, [outcomeKey]: outcome } : {}),
  });
  throw error;
}
