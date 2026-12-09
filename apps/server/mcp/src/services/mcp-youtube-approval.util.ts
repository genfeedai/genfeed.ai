import { isRecord } from '@genfeedai/utils/data/extract.util';

/** The release arguments a scheduling call carries: one `release` or a `releases` batch. */
function readReleases(args: Record<string, unknown> | undefined): unknown[] {
  if (Array.isArray(args?.releases)) return args.releases;
  return args?.release === undefined ? [] : [args.release];
}

/**
 * Whether a scheduling call names a YouTube target. The API stays the
 * authority: a call this misses (a release named only by id) is refused there
 * and queued for approval from that refusal. This only lets a call that names
 * YouTube skip the agent's own `confirmed` flag, which a model can set itself,
 * and wait for the member's Approve instead.
 */
export function namesYoutubeTarget(
  args: Record<string, unknown> | undefined,
): boolean {
  return readReleases(args).some(
    (release) =>
      isRecord(release) &&
      Array.isArray(release.targets) &&
      release.targets.some(
        (target) =>
          isRecord(target) &&
          typeof target.platform === 'string' &&
          target.platform.toLowerCase() === 'youtube',
      ),
  );
}
