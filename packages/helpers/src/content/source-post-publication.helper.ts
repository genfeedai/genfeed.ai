import type { SourcePostKind } from '@genfeedai/contracts';
import { readRecordOrNull } from '@genfeedai/contracts/constants/type-guards.constant';

/**
 * What a collected social item is: a standalone post, a reply to someone
 * else, a segment of the author's own thread, or an X item collected before
 * reply state was kept. Replies are comments, not posts: nothing that ranks,
 * saves or cross-posts posts may treat one as a post.
 */
export type SourcePostPublicationKind =
  | 'post'
  | 'reply'
  | 'thread_segment'
  | 'unknown';

export interface SourcePostPublicationInput {
  platform: string;
  /** The collected item as stored (`SourcePost.raw`). */
  raw: unknown;
  text?: string | null;
}

export interface PostPublicationInput {
  parentId?: string | null;
  targetSettings?: unknown;
}

const X_PLATFORMS = new Set(['twitter', 'x']);

function readId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Reads `raw.inReplyToId`. X timelines store the replied-to account's id
 * there, so a value equal to `raw.authorId` is the author's own thread.
 *
 * Collectors that know reply state always write the key (null for a post).
 * Only X collects replies; on any other platform a missing key is a post.
 * On X a missing key means the item predates reply tracking: a leading
 * mention still marks a reply, anything else is unknown.
 */
export function classifySourcePostPublication(
  input: SourcePostPublicationInput,
): SourcePostPublicationKind {
  const raw = readRecordOrNull(input.raw);
  const hasReplyKey = raw !== null && 'inReplyToId' in raw;
  const inReplyTo = hasReplyKey ? readId(raw.inReplyToId) : null;
  if (inReplyTo) {
    const authorId = readId(raw?.authorId);
    return authorId && authorId === inReplyTo ? 'thread_segment' : 'reply';
  }
  if (hasReplyKey) return 'post';
  if (!X_PLATFORMS.has(input.platform.trim().toLowerCase())) return 'post';
  return input.text?.trimStart().startsWith('@') ? 'reply' : 'unknown';
}

/** Platform ids a collected item names, stored on `SourcePost.raw`. */
export function readSourcePostReferences(raw: unknown): {
  conversationExternalId: string | null;
  inReplyToExternalId: string | null;
  quotedExternalId: string | null;
} {
  const record = readRecordOrNull(raw);
  return {
    conversationExternalId: readId(record?.conversationId),
    inReplyToExternalId: readId(record?.inReplyToPostId),
    quotedExternalId: readId(record?.quotedPostId),
  };
}

/** The stored kind of a collected item; null when it cannot be told. */
export function toSourcePostKind(
  input: SourcePostPublicationInput,
): `${SourcePostKind}` | null {
  switch (classifySourcePostPublication(input)) {
    case 'reply':
      return 'REPLY';
    case 'thread_segment':
      return 'THREAD_SEGMENT';
    case 'post':
      return readSourcePostReferences(input.raw).quotedExternalId
        ? 'QUOTE'
        : 'POST';
    default:
      return null;
  }
}

/**
 * A reply or thread segment, never a standalone post. Unknown is not a reply
 * here: callers that act automatically must also refuse `unknown`.
 */
export function isReplyPublication(kind: SourcePostPublicationKind): boolean {
  return kind === 'reply' || kind === 'thread_segment';
}

/** A Genfeed post row that holds a reply the browser extension captured. */
export function isCapturedReply(targetSettings: unknown): boolean {
  const capture = readRecordOrNull(
    readRecordOrNull(targetSettings)?.extensionCapture,
  );
  return capture?.publicationKind === 'reply';
}

/**
 * A Genfeed post that is a reply: a thread child (`parentId`) or a reply the
 * browser extension captured (`targetSettings.extensionCapture`).
 */
export function isReplyPost(post: PostPublicationInput): boolean {
  return Boolean(post.parentId) || isCapturedReply(post.targetSettings);
}
