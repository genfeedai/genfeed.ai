import { createHash } from 'node:crypto';
import { stableStringify } from '@genfeedai/contracts/constants/canonical-json.constant';
import {
  type IReleasePolicyHold,
  type IScheduledReleaseBatchPost,
  SCHEDULED_RELEASE_BATCH_PREVIEW_MAX,
} from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { SchedulerClient } from '@mcp/services/client/scheduler.client';
import type {
  ReleaseReviewPost,
  ReleaseReviewSnapshot,
} from '@mcp/shared/interfaces/mcp-release-review.interface';
import type { McpPolicyPreview } from '@mcp/tools/mcp-tool-error';
import { RELEASE_REVIEW_DIGESTS_ARGUMENT } from '@mcp/ui/card-release-review';

const RELEASE_TOOL_NAME = 'create_scheduled_release';

export type ReleaseReviewClient = {
  scheduler: Pick<
    SchedulerClient,
    'previewReleasePolicyHolds' | 'previewScheduledReleaseBatch'
  >;
};

type ReviewLogger = { warn(message: string, error?: unknown): void };

/** The releases a `create_scheduled_release` call schedules, in order. */
export function reviewedReleases(
  args: Record<string, unknown> | undefined,
): Record<string, unknown>[] {
  const releases = Array.isArray(args?.releases)
    ? args.releases
    : args?.release === undefined
      ? []
      : [args.release];
  return releases.map((release) => (isRecord(release) ? release : {}));
}

/** One release per channel: the preview describes a release's first target only. */
function channels(releases: readonly Record<string, unknown>[]) {
  return releases.flatMap((release, releaseIndex) => {
    const targets = Array.isArray(release.targets) ? release.targets : [];
    return (targets.length ? targets : [{}]).map((target) => ({
      release: { ...release, targets: [target] },
      releaseIndex,
      target: isRecord(target) ? target : {},
    }));
  });
}

/** The part of a post the person judges; signed media URLs change per read. */
function shownPost(post: IScheduledReleaseBatchPost) {
  return {
    accountHandle: post.accountHandle,
    accountLabel: post.accountLabel,
    media: post.media.map((item) => ({ kind: item.kind, order: item.order })),
    platform: post.platform,
    scheduledAt: post.scheduledAt,
    text: post.text,
    timezone: post.timezone,
    title: post.title,
  };
}

function digest(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

/**
 * What the review card shows of a release call (#13003): every channel's post
 * as the scheduler would publish it, the brand Policy holds, and a fingerprint
 * per release of both. Approving on the card sends the fingerprints back, so a
 * call whose content, account, timing or holds changed since is never run on
 * that approval.
 */
export async function snapshotReleaseReview(
  client: ReleaseReviewClient,
  args: Record<string, unknown> | undefined,
  logger: ReviewLogger,
): Promise<ReleaseReviewSnapshot> {
  const releases = reviewedReleases(args);
  const expanded = channels(releases);
  const isTooLarge = expanded.length > SCHEDULED_RELEASE_BATCH_PREVIEW_MAX;
  // A preview that throws before it returns still leaves the in-chat confirmation.
  const [previewed, checked] = await Promise.allSettled([
    isTooLarge
      ? null
      : Promise.resolve().then(() =>
          client.scheduler.previewScheduledReleaseBatch(
            expanded.map((item) => item.release),
          ),
        ),
    Promise.resolve().then(() =>
      client.scheduler.previewReleasePolicyHolds({ releases }),
    ),
  ]);
  if (previewed.status === 'rejected') {
    logger.warn('Could not preview the releases for review', previewed.reason);
  }
  if (checked.status === 'rejected') {
    logger.warn('Could not preview the brand Policy holds', checked.reason);
  }
  const listed = previewed.status === 'fulfilled' ? previewed.value : null;
  const posts: ReleaseReviewPost[] | null =
    listed && listed.length === expanded.length
      ? listed.flatMap((post) => {
          const channel = expanded[post.index];
          return channel
            ? [
                {
                  ...post,
                  releaseIndex: channel.releaseIndex,
                  target: channel.target,
                },
              ]
            : [];
        })
      : null;
  const holds = checked.status === 'fulfilled' ? checked.value : null;
  const isComplete = posts !== null && posts.length === expanded.length;
  return {
    digests: isComplete
      ? releases.map((release, index) =>
          releaseDigest(release, index, posts, holds),
        )
      : null,
    holds,
    isTooLarge,
    posts: isComplete ? posts : null,
    releases,
  };
}

function releaseDigest(
  release: Record<string, unknown>,
  index: number,
  posts: readonly ReleaseReviewPost[],
  holds: readonly IReleasePolicyHold[] | null,
): string {
  return digest({
    holds:
      holds
        ?.filter((hold) => hold.index === undefined || hold.index === index)
        .map((hold) => ({
          detail: hold.detail,
          isClearedByConfirmation: hold.isClearedByConfirmation,
          platform: hold.platform,
          rule: hold.rule,
        })) ?? null,
    posts: posts.filter((post) => post.releaseIndex === index).map(shownPost),
    release,
  });
}

/** The brand Policy part of a snapshot, as the confirmation message names it. */
export function releaseReviewPolicy(
  snapshot: ReleaseReviewSnapshot,
): McpPolicyPreview {
  return snapshot.holds
    ? {
        holds: snapshot.holds,
        kind: 'checked',
        titles: snapshot.releases.map((release) =>
          typeof release.title === 'string' ? release.title : null,
        ),
      }
    : { kind: 'unavailable' };
}

/**
 * Whether a card approval still matches what runs now: one fingerprint per
 * release, each equal to the one the card showed.
 */
export function isReleaseReviewCurrent(
  snapshot: ReleaseReviewSnapshot,
  digests: readonly unknown[],
): boolean {
  const current = snapshot.digests;
  return (
    current !== null &&
    current.length === digests.length &&
    current.every((value, index) => value === digests[index])
  );
}

/**
 * Takes the card's fingerprints off a release call, so they never reach the
 * scheduler. Any other tool keeps its arguments untouched.
 */
export function takeReleaseReviewDigests<
  TArgs extends Record<string, unknown> | undefined,
>(name: string, args: TArgs): { args: TArgs; digests: unknown[] | null } {
  if (name !== RELEASE_TOOL_NAME || !args) return { args, digests: null };
  const { [RELEASE_REVIEW_DIGESTS_ARGUMENT]: digests, ...rest } = args;
  if (digests === undefined) return { args, digests: null };
  // A malformed value never matches, so it can only send the card back.
  return {
    args: rest as TArgs,
    digests: Array.isArray(digests) ? digests : [],
  };
}
