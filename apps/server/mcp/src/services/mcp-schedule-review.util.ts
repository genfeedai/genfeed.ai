import { createHash } from 'node:crypto';
import {
  type IScheduledReleaseBatchItemError,
  type IScheduledReleaseBatchPending,
  type IScheduledReleaseBatchPost,
  MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT,
  SCHEDULED_RELEASE_TOOL_NAME,
} from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { SchedulerClient } from '@mcp/services/client/scheduler.client';
import { requiresMcpAgentConfirmation } from '@mcp/services/mcp-approval-gate.util';
import { logMcpFailure } from '@mcp/services/mcp-failure-log.util';
import { buildBatchPending } from '@mcp/services/mcp-scheduled-batch.util';
import type {
  McpApprovalResource,
  McpScheduleReview,
  McpScheduleReviewPostDetails,
} from '@mcp/shared/interfaces/approval.interface';

/**
 * The review card shown before posts are scheduled (#13003). A dated
 * `create_scheduled_release` call is queued as an approval and drawn as a card
 * with every post in full; nothing is scheduled until the person approves the
 * exact posts they read there.
 */

type PreviewScheduler = Pick<SchedulerClient, 'previewScheduledReleaseBatch'>;

/** Target fields shown elsewhere on the card, or (`settings`) listed apart. */
const TARGET_FIELDS_SHOWN = new Set([
  'caption',
  'credentialId',
  'platform',
  'scheduledDate',
  'settings',
  'timezone',
]);

const NOTHING_SHOWN: ReadonlySet<string> = new Set();

/** Release fields shown elsewhere on the card, so not listed as settings. */
const RELEASE_FIELDS_SHOWN = new Set([
  'baseContent',
  'brandId',
  'media',
  'scheduledDate',
  'targets',
  'timezone',
  'title',
]);

const SCHEDULED_RELEASE_FIELDS_SHOWN = new Set([
  ...RELEASE_FIELDS_SHOWN,
  'status',
]);

/** Whether this call schedules posts that a review card shows first. */
export function isScheduleReviewCall(
  name: string,
  args: Record<string, unknown> | undefined,
): boolean {
  return (
    name === SCHEDULED_RELEASE_TOOL_NAME &&
    requiresMcpAgentConfirmation(name, args)
  );
}

/** The releases a scheduling call carries: its batch, or its one release. */
export function scheduleReviewReleases(
  args: Record<string, unknown> | undefined,
): unknown[] {
  if (Array.isArray(args?.releases)) return args.releases;
  return args?.release === undefined ? [] : [args.release];
}

/**
 * A digest of what the card shows of each post: account, text, media in
 * order, time and every channel with its own account, text and time. An approve is checked against it, so a post whose media,
 * caption, account or time changed after the card was drawn is not scheduled.
 */
export function reviewDigest(
  posts: readonly IScheduledReleaseBatchPost[],
): string {
  const shown = posts.map((post) => [
    post.index,
    post.platform,
    post.accountHandle,
    post.accountLabel,
    post.title,
    post.text,
    post.scheduledAt,
    post.timezone,
    post.media.map((item) => [item.order, item.kind, item.assetId]),
    (post.channels ?? []).map((channel) => [
      channel.platform,
      channel.accountHandle,
      channel.accountLabel,
      channel.text,
      channel.scheduledAt,
      channel.timezone,
    ]),
  ]);
  return createHash('sha256').update(JSON.stringify(shown)).digest('base64url');
}

/**
 * Whether the preview holds every release of the call exactly once, in order.
 * A card approves only what it shows, so a preview that is capped, drops a
 * release or repeats one never offers an Approve.
 */
function isCompleteReview(
  batch: IScheduledReleaseBatchPending,
  total: number,
): boolean {
  return (
    batch.isApprovableHere &&
    batch.posts.length === total &&
    batch.posts.every((post, position) => post.index === position)
  );
}

/**
 * The digest of the approval's posts as Genfeed reads them now. Throws when
 * the posts can no longer all be read, which counts as changed.
 */
export async function currentReviewDigest(
  scheduler: PreviewScheduler,
  approval: McpApprovalResource,
): Promise<string> {
  const releases = scheduleReviewReleases(approval.arguments);
  const pending = await buildBatchPending(scheduler, releases, []);
  if (!isCompleteReview(pending, releases.length)) {
    throw new Error('The preview no longer shows every post of the approval.');
  }
  return reviewDigest(pending.posts);
}

function settingValue(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return null;
}

/** Deepest nesting a setting is spelled out to; deeper values show as JSON. */
const SETTING_DEPTH_MAX = 4;

/**
 * A setting as `name: value` lines, nested settings and lists spelled out
 * (`recurrence.frequency: weekly`), so every setting the call carries is shown.
 */
function settingLines(key: string, value: unknown, depth = 0): string[] {
  const shown = settingValue(value);
  if (shown !== null) return [`${key}: ${shown}`];
  if (value === null || value === undefined) return [];
  if (depth >= SETTING_DEPTH_MAX) return [`${key}: ${JSON.stringify(value)}`];
  if (Array.isArray(value)) {
    if (value.length === 0) return [];
    const scalars = value.map(settingValue);
    if (scalars.every((entry): entry is string => entry !== null)) {
      return [`${key}: ${scalars.join(', ')}`];
    }
    return value.flatMap((entry, position) =>
      settingLines(`${key}[${position + 1}]`, entry, depth + 1),
    );
  }
  if (isRecord(value)) {
    return Object.entries(value).flatMap(([name, entry]) =>
      settingLines(`${key}.${name}`, entry, depth + 1),
    );
  }
  return [];
}

function fieldLines(
  record: Record<string, unknown>,
  shownElsewhere: ReadonlySet<string>,
): string[] {
  return Object.entries(record).flatMap(([key, value]) =>
    shownElsewhere.has(key) ? [] : settingLines(key, value),
  );
}

/**
 * Every channel and setting of a release beyond what the post shows: release
 * settings such as recurrence and attachments, then each channel's own. The
 * person approves where each post goes and how.
 */
export function scheduleReviewDetails(
  releases: readonly unknown[],
): McpScheduleReviewPostDetails[] {
  return releases.map((release, index) => {
    const record = isRecord(release) ? release : {};
    const targets = Array.isArray(record.targets)
      ? record.targets.filter(isRecord)
      : [];
    const targetSettings = targets.flatMap((target) => {
      const platform = settingValue(target.platform) ?? 'channel';
      const settings = isRecord(target.settings)
        ? fieldLines(target.settings, NOTHING_SHOWN)
        : settingLines('settings', target.settings);
      return [...fieldLines(target, TARGET_FIELDS_SHOWN), ...settings].map(
        (line) => `${platform}: ${line}`,
      );
    });
    return {
      channels: targets.map(
        (target) => settingValue(target.platform) ?? 'channel',
      ),
      index,
      settings: [
        ...fieldLines(
          record,
          // "status: scheduled" under a post that still waits reads as done.
          record.status === 'scheduled'
            ? SCHEDULED_RELEASE_FIELDS_SHOWN
            : RELEASE_FIELDS_SHOWN,
        ),
        ...targetSettings,
      ],
    };
  });
}

/**
 * The review card's half of a pending result: every post in full, a digest
 * of them for the Approve proof, and each release's channels and settings.
 * Undefined when the approval does not schedule posts or they cannot all be
 * read: a card that cannot show every post offers no Approve.
 */
export async function scheduleReviewFor(
  scheduler: PreviewScheduler,
  approval: McpApprovalResource,
  invalid: IScheduledReleaseBatchItemError[],
  logger: { warn(message: string, error?: unknown): void },
): Promise<McpScheduleReview | undefined> {
  if (!isScheduleReviewCall(approval.toolName, approval.arguments)) {
    return undefined;
  }
  const releases = scheduleReviewReleases(approval.arguments);
  if (releases.length === 0) return undefined;
  try {
    const batch = await buildBatchPending(scheduler, releases, invalid);
    if (!isCompleteReview(batch, releases.length)) {
      logger.warn(
        `The preview shows ${batch.posts.length} of ${releases.length} posts, so the card offers no Approve`,
      );
      return undefined;
    }
    return {
      batch,
      details: scheduleReviewDetails(releases),
      digest: reviewDigest(batch.posts),
      isBatch: Array.isArray(approval.arguments?.releases),
    };
  } catch (error: unknown) {
    logMcpFailure(
      logger,
      'warn',
      'Could not preview the posts to review',
      error,
    );
    return undefined;
  }
}

/**
 * The batch posts the person left out on the card, checked against the
 * batch. Refused when it is not a list of positions, names a post the batch
 * does not hold, or leaves nothing to schedule.
 */
export function readExcludedIndexes(value: unknown, total: number): number[] {
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    !value.every(
      (entry): entry is number =>
        Number.isSafeInteger(entry) && entry >= 0 && entry < total,
    )
  ) {
    throw new Error(
      'excludedIndexes must list positions of posts in this batch.',
    );
  }
  const excluded = [...new Set(value)].sort((a, b) => a - b);
  if (excluded.length >= total) {
    throw new Error(
      'Every post was left out, so nothing would be scheduled. Reject the batch instead.',
    );
  }
  return excluded;
}

/**
 * The batch posts left out when the approval was approved, as the API recorded
 * them with the approve (#13003), or `undefined` when none were. Every run of
 * the approval honors them, also one after a run that was cut off. Throws on a
 * malformed record, so nothing is scheduled from it.
 */
export function approvedExclusions(
  args: Record<string, unknown> | undefined,
): number[] | undefined {
  const value = args?.[MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT];
  if (value === undefined) return undefined;
  return readExcludedIndexes(value, scheduleReviewReleases(args).length);
}

/** The approved call as the tool runs it: without the recorded exclusions. */
export function withoutApprovedExclusions(
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (!(MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT in args)) return args;
  const { [MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT]: _recorded, ...toolArgs } =
    args;
  return toolArgs;
}
