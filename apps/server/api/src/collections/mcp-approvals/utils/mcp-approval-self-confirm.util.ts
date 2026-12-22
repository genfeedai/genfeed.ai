import { isYoutubePlatform } from '@api/action-origin/youtube-app-only.policy';
import { SCHEDULED_RELEASE_TOOL_NAME } from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';

function readReleases(args: unknown): unknown[] {
  if (!isRecord(args)) return [];
  if (Array.isArray(args.releases)) return args.releases;
  return args.release === undefined ? [] : [args.release];
}

/** Every target a scheduling call names, across one `release` or a batch. */
export function readReleaseTargets(args: unknown): Record<string, unknown>[] {
  return readReleases(args).flatMap((release) =>
    isRecord(release) && Array.isArray(release.targets)
      ? release.targets.filter(isRecord)
      : [],
  );
}

function namesOnlyOtherPlatforms(release: unknown): boolean {
  return (
    isRecord(release) &&
    Array.isArray(release.targets) &&
    release.targets.length > 0 &&
    release.targets.every(
      (target) =>
        isRecord(target) &&
        typeof target.platform === 'string' &&
        target.platform.trim() !== '' &&
        !isYoutubePlatform(target.platform.trim()),
    )
  );
}

/**
 * Whether the member who asked to schedule these posts may answer the review
 * card themselves, whatever their role (#13003). Any member can already
 * schedule posts by confirming in the conversation, so answering the card
 * grants nothing new. YouTube stays with owners and admins, so every target
 * must name a platform, and none YouTube; a credential is checked against its
 * target's platform when the release is created.
 */
export function canRequesterAnswerOwnApproval(
  toolName: string,
  args: unknown,
): boolean {
  if (toolName !== SCHEDULED_RELEASE_TOOL_NAME) return false;
  const releases = readReleases(args);
  return releases.length > 0 && releases.every(namesOnlyOtherPlatforms);
}
