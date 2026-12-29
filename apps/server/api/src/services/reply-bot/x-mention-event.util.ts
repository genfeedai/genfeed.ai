import { X_MENTION_EVENT_TYPE } from '@api/services/reply-bot/x-mention.constants';
import {
  readRecord,
  readRecordOrNull,
  readString,
} from '@genfeedai/utils/data/extract.util';

/** One post that mentions Genfeed and asks for something. */
export type XMention = {
  /** Numeric X user id. Handles can change owner, so they identify nobody. */
  authorId: string;
  /** What the author wrote, without the handles and the linked post's URL. */
  instruction: string;
  /**
   * Genfeed's handle is only among the handles a reply starts with. X puts
   * those there itself when the post replied to involves Genfeed, so this
   * alone does not show that the author asked for anything.
   */
  isPossiblyAutomatic: boolean;
  isReply: boolean;
  /** The post quoted or linked in the text. */
  linkedPostId?: string;
  ownUserId: string;
  ownUsername: string;
  postId: string;
  repliedToId?: string;
};

const LEADING_HANDLES_PATTERN = /^\s*(?:@\w{1,15}\b[\s,:]*)+/;
const HANDLES_AND_LINKS_PATTERN = /@\w{1,15}\b|https?:\/\/\S+/g;
const HAS_WORD_PATTERN = /[\p{L}\p{N}]/u;
const REPOST_PATTERN = /^RT @/;
const POST_URL_PATTERN =
  /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/\w+(?:\/web)?\/status\/(\d+)/i;

/** Whether a webhook body is one X Activity mention delivery. */
export function isXMentionDelivery(payload: unknown): boolean {
  const data = readRecordOrNull(readRecordOrNull(payload)?.data);
  return data?.event_type === X_MENTION_EVENT_TYPE;
}

/** X returns post text with these three characters escaped. */
export function decodeXPostText(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

/** Whether post text names this X handle. */
export function mentionsXUsername(text: string, username: string): boolean {
  const handles = text.match(/@\w{1,15}\b/g) ?? [];
  return handles.some(
    (handle) => handle.slice(1).toLowerCase() === username.toLowerCase(),
  );
}

/**
 * Reads a mention delivery. Returns null for a repost, a body without the
 * fields needed to act on it, and a post with nothing but handles and links.
 */
export function readXMention(body: unknown): XMention | null {
  const data = readRecord(readRecord(body).data);
  const post = readRecord(data.payload);
  const postId = readString(post.id);
  const authorId = readString(post.author_id);
  const text = readString(post.text);
  const ownUserId = readString(readRecord(data.filter).user_id);
  if (!postId || !authorId || !text || !ownUserId) return null;

  const references = readRecords(post.referenced_tweets);
  if (
    REPOST_PATTERN.test(text) ||
    references.some((reference) => reference.type === 'retweeted')
  ) {
    return null;
  }

  const entities = readRecord(post.entities);
  const ownUsername = readString(
    readRecords(entities.mentions).find((mention) => mention.id === ownUserId)
      ?.username,
  );
  if (!ownUsername) return null;

  const linkedPost = readLinkedPost(entities.urls, postId);
  const withoutLink = linkedPost?.shortUrl
    ? text.replaceAll(linkedPost.shortUrl, '')
    : text;
  const instruction = withoutLink.replace(LEADING_HANDLES_PATTERN, '').trim();
  if (
    !HAS_WORD_PATTERN.test(instruction.replace(HANDLES_AND_LINKS_PATTERN, ''))
  ) {
    return null;
  }

  const conversationId = readString(post.conversation_id);
  const repliedToId = readString(
    references.find((reference) => reference.type === 'replied_to')?.id,
  );
  const isReply =
    Boolean(repliedToId) ||
    (conversationId !== undefined && conversationId !== postId);

  return {
    authorId,
    instruction: decodeXPostText(instruction),
    isPossiblyAutomatic:
      isReply && !mentionsXUsername(instruction, ownUsername),
    isReply,
    linkedPostId: linkedPost?.id,
    ownUserId,
    ownUsername,
    postId,
    repliedToId,
  };
}

function readRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(readRecord) : [];
}

function readLinkedPost(
  urls: unknown,
  postId: string,
): { id: string; shortUrl?: string } | undefined {
  for (const url of readRecords(urls)) {
    const id = POST_URL_PATTERN.exec(readString(url.expanded_url) ?? '')?.[1];
    // Attached media also links to a status URL: the post's own.
    if (id && id !== postId) return { id, shortUrl: readString(url.url) };
  }
  return undefined;
}
