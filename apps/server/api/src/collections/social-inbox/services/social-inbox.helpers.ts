import type {
  SocialConversationAvailability,
  SocialConversationDocument,
} from '@api/collections/social-inbox/schemas/social-inbox.schema';
import type { SocialInboxPage } from '@api/collections/social-inbox/services/social-inbox.types';
import {
  LINKEDIN_DM_NOT_IMPLEMENTED_REASON,
  LINKEDIN_DM_UNAVAILABLE_REASON,
} from '@api/services/integrations/linkedin/services/linkedin-inbox.constants';
import { replaceMarkup } from '@api/shared/utils/string/strip-markup.util';
import { Platform, SocialConversationType } from '@genfeedai/contracts';
import { FACEBOOK_MESSENGER_REPLY_WINDOW_MS } from '@genfeedai/contracts/constants';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { BadRequestException } from '@nestjs/common';

const WHITESPACE_RUNS_PATTERN = /\s+/g;

const SUPPORTED_PLATFORMS = new Set([
  'facebook',
  'instagram',
  'linkedin',
  'threads',
  'tiktok',
  'twitter',
  'youtube',
]);
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

// A DM thread is anchored to a participant, not to a piece of content, so the
// public reply action is structurally unavailable rather than merely missing an
// id. Surfacing the reason keeps the composer explainable instead of failing at
// action time.
const DM_POST_REPLY_REASON =
  'Direct message threads have no post or comment to reply on';
// A Page can answer a comment publicly. Messenger only lets a Page message
// someone who wrote to it first, so a commenter cannot be messaged from here.
const FACEBOOK_COMMENT_DM_REASON =
  'A Facebook comment cannot start a Messenger conversation';
// Threads has no direct messages: its inbox is the replies on a post.
const THREADS_DM_REASON = 'Threads has no direct messages';
// Meta accepts a Messenger reply only within 24 hours of the person's last
// message, so the composer says why a stale thread cannot be answered.
export const FACEBOOK_DM_WINDOW_REASON =
  "Messenger allows a reply only within 24 hours of the person's last message";
const FACEBOOK_DM_RECIPIENT_REASON =
  'Messenger reply requires the participant recipient id';
const TIKTOK_READ_ONLY_REASON = 'TikTok conversations are read-only in Genfeed';
const YOUTUBE_DM_REASON = 'YouTube Data API does not support channel DMs';
// X OAuth requests tweet/users/media scopes only (no `dm.write`), and the
// outbound DM path has no X provider, so an X DM can never be sent.
export const TWITTER_DM_REASON =
  'Sending X direct messages is not supported yet';
// Reading X DMs needs the `dm.read` scope. Accounts connected before it was
// requested keep their old grant until they reconnect.
export const X_DM_RECONNECT_REASON = 'Reconnect X to enable DMs';

export { LINKEDIN_DM_NOT_IMPLEMENTED_REASON, LINKEDIN_DM_UNAVAILABLE_REASON };

export function normalizePlatform(platform: string): string {
  return platform.trim().toLowerCase();
}

export function sanitizeBody(body: string): string {
  const stripped = replaceMarkup(body, '', true)
    .replace(WHITESPACE_RUNS_PATTERN, ' ')
    .trim();

  if (!stripped) {
    throw new BadRequestException('Message body cannot be empty');
  }

  return stripped.slice(0, 10_000);
}

export function clamp(
  value: string | null | undefined,
  max: number,
): string | undefined {
  return value ? value.slice(0, max) : undefined;
}

/**
 * Caps text at `max` code points with an ellipsis, cutting between whole
 * characters so a flag or other joined emoji is never left in half.
 */
export function ellipsize(
  value: string | null | undefined,
  max: number,
): string | undefined {
  if (!value) return undefined;
  if (Array.from(value).length <= max) return value;

  let kept = '';
  let length = 0;
  for (const { segment } of new Intl.Segmenter().segment(value)) {
    length += Array.from(segment).length;
    if (length >= max) break;
    kept += segment;
  }
  return `${kept}…`;
}

export function boundPage(page = 1): number {
  return Number.isFinite(page) && page > 0 ? Math.floor(page) : 1;
}

export function boundLimit(limit = DEFAULT_PAGE_SIZE): number {
  if (!Number.isFinite(limit)) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(Math.max(Math.floor(limit), 1), MAX_PAGE_SIZE);
}

export function toPage<T>(
  docs: T[],
  totalDocs: number,
  page: number,
  limit: number,
): SocialInboxPage<T> {
  const totalPages = Math.max(Math.ceil(totalDocs / limit), 1);
  return {
    docs,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
    limit,
    page,
    pages: totalPages,
    total: totalDocs,
    totalDocs,
    totalPages,
  };
}

/** Whether Meta still accepts a Messenger reply to a person's last message. */
export function isWithinFacebookReplyWindow(
  lastInboundAt: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!lastInboundAt) {
    return false;
  }
  const last = new Date(lastInboundAt).getTime();
  return (
    !Number.isNaN(last) &&
    now.getTime() - last <= FACEBOOK_MESSENGER_REPLY_WINDOW_MS
  );
}

function getFacebookDmReason(params: {
  lastInboundAt?: Date | string | null;
  participantExternalId?: string | null;
}): string | undefined {
  if (!params.participantExternalId) {
    return FACEBOOK_DM_RECIPIENT_REASON;
  }
  return isWithinFacebookReplyWindow(params.lastInboundAt)
    ? undefined
    : FACEBOOK_DM_WINDOW_REASON;
}

export function getAvailability(params: {
  platform: string;
  conversationType?: string | null;
  lastInboundAt?: Date | string | null;
  sourceContentId?: string | null;
  externalParentId?: string | null;
  participantExternalId?: string | null;
}): SocialConversationAvailability {
  if (!SUPPORTED_PLATFORMS.has(params.platform)) {
    return {
      canPostReply: false,
      canSendDm: false,
      postReplyReason: `${params.platform} reply support is not implemented`,
      sendDmReason: `${params.platform} DM support is not implemented`,
    };
  }

  const isDirectMessage = params.conversationType === SocialConversationType.DM;

  if (params.platform === Platform.TIKTOK) {
    return {
      canPostReply: false,
      canSendDm: false,
      postReplyReason: TIKTOK_READ_ONLY_REASON,
      sendDmReason: TIKTOK_READ_ONLY_REASON,
    };
  }

  if (params.platform === Platform.YOUTUBE) {
    if (isDirectMessage) {
      return {
        canPostReply: false,
        canSendDm: false,
        postReplyReason: DM_POST_REPLY_REASON,
        sendDmReason: YOUTUBE_DM_REASON,
      };
    }

    return {
      canPostReply: Boolean(params.externalParentId),
      canSendDm: false,
      postReplyReason: params.externalParentId
        ? undefined
        : 'YouTube reply requires a parent comment id',
      sendDmReason: YOUTUBE_DM_REASON,
    };
  }

  if (params.platform === Platform.FACEBOOK) {
    if (isDirectMessage) {
      const sendDmReason = getFacebookDmReason(params);
      return {
        canPostReply: false,
        canSendDm: sendDmReason === undefined,
        postReplyReason: DM_POST_REPLY_REASON,
        sendDmReason,
      };
    }

    return {
      canPostReply: Boolean(params.externalParentId),
      canSendDm: false,
      postReplyReason: params.externalParentId
        ? undefined
        : 'Facebook reply requires a comment id',
      sendDmReason: FACEBOOK_COMMENT_DM_REASON,
    };
  }

  if (params.platform === Platform.THREADS) {
    return {
      canPostReply: Boolean(params.externalParentId),
      canSendDm: false,
      postReplyReason: params.externalParentId
        ? undefined
        : 'Threads reply requires a reply id',
      sendDmReason: THREADS_DM_REASON,
    };
  }

  if (params.platform === Platform.LINKEDIN) {
    if (isDirectMessage) {
      return {
        canPostReply: false,
        canSendDm: false,
        postReplyReason: DM_POST_REPLY_REASON,
        sendDmReason: LINKEDIN_DM_UNAVAILABLE_REASON,
      };
    }

    return {
      canPostReply: Boolean(params.externalParentId),
      canSendDm: false,
      postReplyReason: params.externalParentId
        ? undefined
        : 'LinkedIn reply requires a comment id',
      sendDmReason: LINKEDIN_DM_UNAVAILABLE_REASON,
    };
  }

  if (params.platform === Platform.TWITTER) {
    if (isDirectMessage) {
      return {
        canPostReply: false,
        canSendDm: false,
        postReplyReason: DM_POST_REPLY_REASON,
        sendDmReason: TWITTER_DM_REASON,
      };
    }

    return {
      canPostReply: Boolean(params.externalParentId),
      canSendDm: false,
      postReplyReason: params.externalParentId
        ? undefined
        : 'X reply requires a tweet id',
      sendDmReason: TWITTER_DM_REASON,
    };
  }

  if (isDirectMessage) {
    return {
      canPostReply: false,
      canSendDm: Boolean(params.participantExternalId),
      postReplyReason: DM_POST_REPLY_REASON,
      sendDmReason: params.participantExternalId
        ? undefined
        : 'Instagram DM requires the participant recipient id',
    };
  }

  // A commenter who never messaged the account can only be reached by a
  // private reply addressed to their comment, so the DM needs the comment id.
  return {
    canPostReply: Boolean(params.externalParentId),
    canSendDm: Boolean(params.externalParentId),
    postReplyReason: params.externalParentId
      ? undefined
      : 'Instagram reply requires a comment id',
    sendDmReason: params.externalParentId
      ? undefined
      : 'Instagram private reply requires a comment id',
  };
}

export function readAvailability(
  conversation: Pick<
    SocialConversationDocument,
    | 'platform'
    | 'conversationType'
    | 'lastInboundAt'
    | 'externalParentId'
    | 'participantExternalId'
    | 'availability'
  >,
): SocialConversationAvailability {
  const stored = readRecord(conversation.availability);
  const derived = getAvailability(conversation);

  const platform = normalizePlatform(conversation.platform);

  // Read-only platform policy is authoritative. A stale/imported availability
  // JSON blob must never re-enable an outbound TikTok action.
  if (platform === Platform.TIKTOK) {
    return derived;
  }

  // X DMs are unsupported by policy; rows ingested before that policy stored
  // `canSendDm: true` and must not re-enable the send path. A Messenger reply
  // depends on the time of the person's last message, so a stored answer goes
  // stale; the policy is read again each time.
  const isDmPolicyAuthoritative =
    platform === Platform.TWITTER || platform === Platform.FACEBOOK;

  return {
    canPostReply:
      typeof stored.canPostReply === 'boolean'
        ? stored.canPostReply
        : derived.canPostReply,
    canSendDm: isDmPolicyAuthoritative
      ? derived.canSendDm
      : typeof stored.canSendDm === 'boolean'
        ? stored.canSendDm
        : derived.canSendDm,
    postReplyReason:
      typeof stored.postReplyReason === 'string'
        ? stored.postReplyReason
        : undefined,
    sendDmReason: isDmPolicyAuthoritative
      ? derived.sendDmReason
      : typeof stored.sendDmReason === 'string'
        ? stored.sendDmReason
        : undefined,
  };
}

/**
 * Replace a conversation's stored availability blob with the effective policy
 * so clients never offer an action the send path will refuse.
 */
export function withEffectiveAvailability(
  conversation: SocialConversationDocument,
): SocialConversationDocument {
  const availability = readAvailability(conversation);
  return {
    ...conversation,
    availability: {
      canPostReply: availability.canPostReply,
      canSendDm: availability.canSendDm,
      ...(availability.postReplyReason === undefined
        ? {}
        : { postReplyReason: availability.postReplyReason }),
      ...(availability.sendDmReason === undefined
        ? {}
        : { sendDmReason: availability.sendDmReason }),
    },
  };
}
