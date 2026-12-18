/**
 * Instagram API response types
 */

/**
 * Instagram Business Account page information
 */
export interface InstagramPageResponse {
  id: string;
  image?: string;
  label?: string;
  username?: string;
  platform?: string;
  /**
   * True when this account's id is already held by another live (connected)
   * credential of the brand the picker is scoped to. Only set by
   * `CredentialsController.findAllInstagramPages` for the picker's own
   * candidate list; `InstagramService.listAuthorizedInstagramAccounts`
   * itself has no brand context and never sets it.
   */
  isAlreadyConnected?: boolean;
}

/** `GET /debug_token`: what Meta says about one access token. */
export interface InstagramDebugTokenResponse {
  data?: {
    expires_at?: number;
    granular_scopes?: Array<{ scope?: string; target_ids?: string[] }>;
    is_valid?: boolean;
    scopes?: string[];
  };
}

/** What Meta says one token was granted: permissions and the assets chosen. */
export interface InstagramTokenGrant {
  /** Instagram account ids the customer chose for `instagram_basic`. */
  instagramTargetIds: string[];
  /** Permission names that carry chosen assets, for diagnosis. */
  scopedPermissions: string[];
  scopes: string[] | undefined;
  /** Chosen-asset count per permission (counts only), for diagnosis. */
  targetCountByPermission?: Record<string, number>;
}

/**
 * The pending Instagram credential an account selection settles, with the
 * connection columns each further selected account inherits.
 */
export interface InstagramSelectionCredential {
  accessTokenExpiry?: Date | null;
  brandId?: string | null;
  externalBusinessId?: string | null;
  grantedScopes?: string[] | null;
  grantedScopesCapturedAt?: Date | null;
  id: string;
  isHistoryImportRequested?: boolean | null;
  userId?: string | null;
}

/**
 * Instagram credential with decrypted access token
 */
export interface InstagramCredentialResponse {
  id: string;
  accessToken: string;
  externalId?: string;
  isConnected?: boolean;
  /** Present only when the grant was captured; omitted for unknown historical grants. */
  grantedScopes?: string[];
}

/**
 * Raw Graph API comment node, as returned by `/{media-id}/comments`.
 */
export interface InstagramGraphCommentNode {
  id?: string;
  text?: string;
  timestamp?: string;
  username?: string;
  from?: { id?: string; username?: string };
  replies?: { data?: InstagramGraphCommentNode[] };
}

export interface InstagramGraphCommentsResponse {
  data?: InstagramGraphCommentNode[];
}

/**
 * Raw Graph API message node nested inside a conversation.
 */
export interface InstagramGraphMessageNode {
  id?: string;
  message?: string;
  created_time?: string;
  from?: { id?: string; username?: string; name?: string };
}

/**
 * Raw Graph API conversation node, as returned by `/{page-id}/conversations`.
 */
export interface InstagramGraphConversationNode {
  id?: string;
  updated_time?: string;
  unread_count?: number;
  participants?: {
    data?: Array<{ id?: string; username?: string; name?: string }>;
  };
  messages?: { data?: InstagramGraphMessageNode[] };
}

export interface InstagramGraphConversationsResponse {
  data?: InstagramGraphConversationNode[];
}

/**
 * A single comment (top-level or reply) on an Instagram media object,
 * flattened so that replies carry the top-level comment id as their thread id.
 */
export interface InstagramMediaComment {
  commentId: string;
  threadId: string;
  text: string;
  createdAt: Date;
  authorExternalId?: string;
  authorUsername?: string;
}

/**
 * Inbound message inside an Instagram Graph conversation.
 */
export interface InstagramConversationMessage {
  messageId: string;
  text: string;
  createdAt: Date;
  senderExternalId?: string;
  senderUsername?: string;
  senderName?: string;
}

/**
 * A Graph API conversation thread with the connected Instagram account, keyed
 * by the Graph conversation id and carrying the counterparty participant.
 */
export interface InstagramConversationThread {
  conversationId: string;
  updatedAt?: Date;
  unreadCount?: number;
  participantExternalId?: string;
  participantUsername?: string;
  participantName?: string;
  messages: InstagramConversationMessage[];
}

/**
 * Instagram trending hashtag data
 */
export interface InstagramTrendingHashtag {
  topic: string;
  mentions: number;
  growthRate: number;
}

export type InstagramMessageRecipient = { id: string } | { comment_id: string };

/** One post the official hashtag search returned for a hashtag. */
export interface InstagramHashtagMediaItem {
  caption?: string;
  commentsCount: number;
  id: string;
  likeCount: number;
  mediaType?: string;
  /** Omitted by Instagram for albums, licensed audio and reels with downloads off. */
  mediaUrl?: string;
  permalink: string;
  timestamp?: string;
}

/** The top media for one hashtag read through the official hashtag search. */
export interface InstagramHashtagMedia {
  hashtag: string;
  items: InstagramHashtagMediaItem[];
}

/** The track a person picked for a Reel in the composer, with what the list showed. */
export interface InstagramReelAudioSelection {
  artist?: string;
  /** The Instagram `audio_id`, sent as the `audioId` target setting. */
  audioId: string;
  /** 1 to 100; Instagram uses 100 when omitted. */
  audioVolume?: number;
  title: string;
  /** 1 to 100; Instagram uses 100 when omitted. */
  videoVolume?: number;
}
