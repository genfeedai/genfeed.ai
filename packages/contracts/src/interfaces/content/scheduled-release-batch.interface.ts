import type { BrandPolicyRule } from '../organization/brand-publish-policy.interface';
import type { IHeldRelease } from './held-release.interface';

/**
 * A week of releases scheduled over MCP with one approval (#10134). The MCP
 * client sends `releases` to `create_scheduled_release`; one approval covers
 * the batch, a person reviews every post on the web, and approving there makes
 * the server schedule the releases itself.
 */

/**
 * Most releases one `create_scheduled_release` batch may carry. An MCP client
 * card shows that many posts in full, so the person can read every post and
 * approve the whole batch with one tap in the chat.
 */
export const SCHEDULED_RELEASE_BATCH_MAX = 50;

/**
 * Argument of a batch approval holding the posts the requester left out on
 * the review card (#13003). Only the API writes it, when it records the
 * Approve, so every later run of the approval schedules the same posts.
 */
export const MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT = 'reviewExcludedIndexes';

/** Days a pending MCP approval waits before it is closed as expired. */
export const MCP_APPROVAL_EXPIRY_DAYS = 7;

/** Why an expired approval was closed; recorded as its result. */
export const MCP_APPROVAL_EXPIRED_REASON = 'expired';

export interface IScheduledReleaseBatchItemError {
  /** Set when the release exists and this post of it was held. */
  heldRelease?: IHeldRelease;
  /** Position of the release in the request's `releases`. */
  index: number;
  message: string;
}

export interface IScheduledReleaseBatchCreatedRelease {
  index: number;
  releaseId: string;
}

export interface IScheduledReleaseBatchResult {
  created: IScheduledReleaseBatchCreatedRelease[];
  errors: IScheduledReleaseBatchItemError[];
}

export interface IScheduledReleaseBatchMedia {
  /** Library asset of the slide; unlike `url`, it never changes. */
  assetId: string;
  kind: 'image' | 'video' | 'audio';
  /** Slide order, from 0. */
  order: number;
  /** Null when the reviewer may not open the asset. Signed links rotate. */
  url: string | null;
}

/** One channel a release posts to, as the reviewer reads it. */
export interface IScheduledReleaseBatchChannel {
  accountHandle: string | null;
  accountLabel: string | null;
  platform: string;
  /** The text this channel publishes (its caption, else the release text). */
  text: string;
  scheduledAt: string | null;
  timezone: string | null;
}

export interface IScheduledReleaseBatchPost {
  accountHandle: string | null;
  accountLabel: string | null;
  /** Position in the approval's `releases`; the key for removing a post. */
  index: number;
  media: IScheduledReleaseBatchMedia[];
  platform: string;
  /** The text this channel publishes (the target caption, else the release text). */
  text: string;
  scheduledAt: string | null;
  timezone: string | null;
  title: string;
  /** Set once the post was scheduled. */
  releaseId: string | null;
  /** Set when the post could not be scheduled. */
  error: string | null;
  /** True when a reviewer removed the post before approving. */
  isRemoved: boolean;
  /**
   * Every channel of the release, the first included; the fields above
   * describe the first. Absent from previews made before it existed.
   */
  channels?: IScheduledReleaseBatchChannel[];
}

export type ScheduledReleaseBatchStatus =
  | 'pending'
  | 'scheduling'
  | 'scheduled'
  | 'partially_scheduled'
  | 'declined'
  | 'expired';

/** Everything the web review shows for one batch approval. */
export interface IScheduledReleaseBatchReview {
  approvalId: string;
  brandLabel: string | null;
  expiresAt: string | null;
  posts: IScheduledReleaseBatchPost[];
  requestedAt: string;
  requestedByLabel: string | null;
  status: ScheduledReleaseBatchStatus;
  total: number;
}

/** The tool whose approval can carry a batch. */
export const SCHEDULED_RELEASE_TOOL_NAME = 'create_scheduled_release';

/**
 * The releases of a batch call, or null when the call is not a batch. A batch
 * is `create_scheduled_release` with `releases`; `release` stays one release.
 */
export function readScheduledReleaseBatch(
  toolName: string,
  args: unknown,
): unknown[] | null {
  if (toolName !== SCHEDULED_RELEASE_TOOL_NAME) return null;
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    return null;
  }
  const { releases } = args as { releases?: unknown };
  return Array.isArray(releases) ? releases : null;
}

/**
 * Every release a scheduling call carries: its batch, or its one `release`.
 * Empty when the call schedules nothing.
 */
export function readScheduledReleases(
  toolName: string,
  args: unknown,
): unknown[] {
  const batch = readScheduledReleaseBatch(toolName, args);
  if (batch) return batch;
  if (toolName !== SCHEDULED_RELEASE_TOOL_NAME) return [];
  if (typeof args !== 'object' || args === null) return [];
  const { release } = args as { release?: unknown };
  return release === undefined || release === null ? [] : [release];
}

/** What an MCP client is told about a batch waiting for approval. */
export interface IScheduledReleaseBatchPending {
  /** Releases left out because they were invalid, by position in the request. */
  invalid: IScheduledReleaseBatchItemError[];
  /** True when the batch fits the preview, so it can be approved in the chat. */
  isApprovableHere: boolean;
  /** At most {@link SCHEDULED_RELEASE_BATCH_MAX} posts, each in full. */
  posts: IScheduledReleaseBatchPost[];
  /** Releases queued for approval. */
  total: number;
}

/**
 * A brand Policy hold a release would meet when it publishes, stated before
 * the person confirms it in the conversation.
 */
export interface IReleasePolicyHold {
  detail: string;
  /** Position in the request's releases; absent for an existing release. */
  index?: number;
  /**
   * True when the person's yes in the conversation counts as the review the
   * rule asks for. False when a member must still approve it in the app.
   */
  isClearedByConfirmation: boolean;
  platform: string;
  rule: BrandPolicyRule;
}
