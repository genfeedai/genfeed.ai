import {
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { getPublicAppUrl } from '@mcp/mcp/setup-page';
import type {
  McpHeldRelease,
  McpHeldReleaseTarget,
} from '@mcp/shared/interfaces/held-release.interface';

/** Reports a hold recorded earlier: the member may have reviewed it since. */
export const RECORDED_HOLD_MESSAGE =
  'This was already approved and run. The posts below were held for review then; read the release to see its current state, and do not create it again.';

function readString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

/**
 * The existing release the API names with a refusal, each held post with the
 * page where a member reviews it (#15179). Undefined when none is named. No
 * link is made without both slugs: a link outside the brand that owns the post
 * could open another one.
 */
export function readHeldRelease(value: unknown): McpHeldRelease | undefined {
  if (!isRecord(value) || !Array.isArray(value.targets)) return undefined;
  const releaseId = readString(value.releaseId);
  if (!releaseId) return undefined;
  const organizationSlug = readString(value.organizationSlug);
  const brandSlug = readString(value.brandSlug);
  const targets = value.targets.flatMap((target): McpHeldReleaseTarget[] => {
    if (!isRecord(target)) return [];
    const targetId = readString(target.targetId);
    const reason = readString(target.reason);
    if (!targetId || !reason) return [];
    const rules = Array.isArray(target.rules)
      ? target.rules.filter((rule): rule is string => typeof rule === 'string')
      : [];
    return [
      {
        platform: readString(target.platform) ?? '',
        reason,
        targetId,
        ...(rules.length > 0 ? { rules } : {}),
        ...(organizationSlug && brandSlug
          ? {
              reviewUrl: `${getPublicAppUrl()}${createBrandAppRoute(
                organizationSlug,
                brandSlug,
                `${APP_ROUTES.PUBLISHING.POSTS}/${encodeURIComponent(targetId)}`,
              )}`,
            }
          : {}),
      },
    ];
  });
  return targets.length > 0 ? { releaseId, targets } : undefined;
}

/** What a client that reads only text needs to find each held post again. */
export function heldReleaseText(releases: readonly McpHeldRelease[]): string {
  return releases
    .flatMap(({ releaseId, targets }) => [
      `Existing release ${releaseId} is paused and keeps its publication time:`,
      ...targets.map(
        ({ platform, reason, reviewUrl, rules, targetId }) =>
          `- ${platform || 'Post'} (target ${targetId}): ${reason}${
            rules ? ` Rules: ${rules.join('; ')}.` : ''
          }${reviewUrl ? ` Review: ${reviewUrl}` : ''}`,
      ),
    ])
    .join('\n');
}

/** The releases behind the held posts of a batch, each listed once. */
export function heldBatchReleases(
  errors: readonly unknown[],
): McpHeldRelease[] {
  const byId = new Map<string, McpHeldRelease>();
  for (const error of errors) {
    const held = isRecord(error)
      ? readHeldRelease(error.heldRelease)
      : undefined;
    if (!held) continue;
    const known = byId.get(held.releaseId);
    byId.set(held.releaseId, {
      releaseId: held.releaseId,
      targets: [...(known?.targets ?? []), ...held.targets],
    });
  }
  return [...byId.values()];
}

function isHeldRelease(value: unknown): value is McpHeldRelease {
  return (
    isRecord(value) &&
    typeof value.releaseId === 'string' &&
    Array.isArray(value.targets) &&
    value.targets.every(
      (target) =>
        isRecord(target) &&
        typeof target.targetId === 'string' &&
        typeof target.reason === 'string',
    )
  );
}

/**
 * The releases an approval's run left held, from its recorded result, so a
 * repeated call names them instead of reading as scheduled. Empty when the run
 * held nothing.
 */
export function recordedHeldReleases(result: unknown): McpHeldRelease[] {
  if (!isRecord(result)) return [];
  // Genfeed records a batch approved on the web as the API's own outcome.
  if (Array.isArray(result.errors)) return heldBatchReleases(result.errors);
  const content = result.structuredContent;
  // A batch that scheduled some of its posts records a normal result.
  const source =
    isRecord(content) && isRecord(content.data) ? content.data : content;
  return isRecord(source) && Array.isArray(source.heldReleases)
    ? source.heldReleases.filter(isHeldRelease)
    : [];
}
