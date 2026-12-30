export interface SocialInboxScope {
  organizationId: string;
  userId?: string;
  brandId?: string;
}

export interface SocialInboxListQuery {
  page?: number;
  limit?: number;
  platform?: string;
  status?: string;
  automationState?: string;
  conversationType?: string;
  /**
   * When true, list every brand in the organization and ignore session brand
   * scope. Used by org-scoped Messages (`/:org/~/messages`).
   */
  allBrands?: boolean;
  /** Explicit brand filter for multi-brand org inboxes. */
  brandId?: string;
  credentialId?: string;
  assignedOwnerId?: string;
  tag?: string;
  search?: string;
  unread?: boolean;
  needsReview?: boolean;
}

export interface InboundSocialMessageInput {
  organizationId: string;
  brandId?: string;
  credentialId?: string;
  postId?: string;
  /** The collected native post it is under, when that is no Genfeed `Post`. */
  sourcePostId?: string;
  platform: string;
  conversationType: string;
  externalConversationId: string;
  externalThreadId?: string;
  externalParentId?: string;
  externalMessageId: string;
  externalParentMessageId?: string;
  body: string;
  sourceContentId?: string;
  sourceContentUrl?: string;
  sourceContentTitle?: string;
  sourceContentType?: string;
  accountExternalId?: string;
  accountHandle?: string;
  accountName?: string;
  participantExternalId?: string;
  participantHandle?: string;
  participantName?: string;
  participantAvatarUrl?: string;
  createdAt?: Date;
  /** True when the upstream platform explicitly reports this thread/message as already read. */
  isReadOnPlatform?: boolean;
  /** History: starts no workflow, counts as unread nowhere, notifies no one. */
  isBackfill?: boolean;
  metadata?: Record<string, unknown>;
  userId?: string;
}

/** The owned post an X reply answers. */
export interface XReplyTargetPost {
  brandId: string;
  description: string;
  externalId: string | null;
  id: string;
  /** Published on X itself: `id` names the collected `SourcePost`. */
  isNative?: boolean;
  label: string | null;
  url: string | null;
}

export interface XPostRepliesIngestInput {
  credentialId: string;
  replies: ReadonlyArray<{ post: XReplyTargetPost; reply: TwitterInboxTweet }>;
}

/** A message an ingestion call created, with the conversation that holds it. */
export interface CreatedSocialMessageRef {
  conversationId: string;
  externalMessageId: string;
}

export interface XPostRepliesIngestResult {
  conversationsCreated: number;
  /** Messages this call created (not ones it re-saw). */
  createdMessages: CreatedSocialMessageRef[];
  messagesCreated: number;
}

/** One owned YouTube post whose comment list or ingest failed without aborting the sweep. */
export interface YoutubeInboxPostFailure {
  errorName: string;
  message: string;
  postId: string;
}

export interface YoutubeCommentIngestResult {
  /** Comments and replies the listing returned, whether or not they were new. */
  commentsSeen: number;
  conversationsCreated: number;
  /** Connected YouTube credentials the sweep considered. */
  credentialsScanned: number;
  messagesCreated: number;
  postFailures: YoutubeInboxPostFailure[];
  /** Eligible owned videos the sweep tried to list. Zero means none qualified. */
  postsScanned: number;
}

export interface SocialActionInput {
  text: string;
  idempotencyKey?: string;
  workflowRunId?: string;
  recipientId?: string;
  messageType?: 'dm' | 'reply';
}

/** A comment reply a workflow's Post Reply step hands to the inbox. */
export interface SocialWorkflowReplyInput {
  text: string;
  idempotencyKey?: string;
  workflowRunId?: string;
  /** Post the reply now. Off leaves an Inbox draft for a member to approve. */
  isAutoSendEnabled: boolean;
}

type SocialWorkflowReplyStatus = 'drafted' | 'sent' | 'skipped';

export type SocialWorkflowReplyReason =
  | 'already_replied'
  | 'auto_send_off'
  | 'reply_in_progress'
  | 'youtube_needs_approval';

export interface SocialWorkflowReplyResult {
  /** The sent reply or the draft; absent when the reply was skipped. */
  message?: SocialMessageDocument;
  reason?: SocialWorkflowReplyReason;
  status: SocialWorkflowReplyStatus;
}

export interface SocialConversationPatch {
  status?: string;
  tags?: string[];
  assignedOwnerId?: string | null;
}

export type SocialInboxPage<T> = {
  docs: T[];
  total: number;
  totalDocs: number;
  limit: number;
  page: number;
  pages: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
};

export type OutboundAction = 'post_reply' | 'send_dm';
export type OutboundMessageType = 'dm' | 'reply';
export type OutboundPublishResult = {
  /** Provider id of the message the reply was posted under, when resolved at send time. */
  inReplyToId?: string;
  messageId: string;
  url?: string;
};
export type OutboundReservation = {
  isClaimed: boolean;
  message: SocialMessageDocument;
};

/**
 * Why a provider poll failed. `missing_permission` means the connected
 * account's grant lacks a scope the poll needs; reconnecting fixes it, and
 * retrying does not.
 */
export type SocialInboxProviderErrorReason =
  | 'missing_permission'
  | 'provider_error'
  | 'rate_limited';

/**
 * Another brand of the organization holds the comment or its thread, and the
 * caller's access does not reach that brand. Carries nothing about either.
 */
export class HeldByOtherBrandError extends Error {
  constructor() {
    super('Another brand of this organization holds this conversation');
    this.name = 'HeldByOtherBrandError';
  }
}

export class SocialInboxProviderError extends Error {
  override readonly cause?: unknown;
  readonly credentialIds: readonly string[];
  readonly cursor?: string;
  readonly isRateLimited: boolean;
  readonly platform: string;
  readonly reason: SocialInboxProviderErrorReason;

  constructor(
    message: string,
    options: {
      cause?: unknown;
      credentialIds?: readonly string[];
      cursor?: string;
      isRateLimited?: boolean;
      platform: string;
      reason?: SocialInboxProviderErrorReason;
    },
  ) {
    super(message);
    this.name = 'SocialInboxProviderError';
    this.cause = options.cause;
    this.credentialIds = options.credentialIds ?? [];
    this.cursor = options.cursor;
    this.isRateLimited = options.isRateLimited === true;
    this.platform = options.platform;
    this.reason =
      options.reason ??
      (this.isRateLimited ? 'rate_limited' : 'provider_error');
  }
}

import type { SocialMessageDocument } from '@api/collections/social-inbox/schemas/social-inbox.schema';
import type { TwitterInboxTweet } from '@api/services/integrations/twitter/services/twitter-inbox.service';
