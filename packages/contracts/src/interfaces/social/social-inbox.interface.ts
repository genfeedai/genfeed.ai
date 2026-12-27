import type {
  SocialActionActorType as SocialActionActorTypeEnum,
  SocialAutomationState as SocialAutomationStateEnum,
  SocialConversationStatus as SocialConversationStatusEnum,
  SocialConversationType as SocialConversationTypeEnum,
  SocialInboxPlatform,
  SocialMessageDirection as SocialMessageDirectionEnum,
  SocialMessageOrigin as SocialMessageOriginEnum,
  SocialMessageType as SocialMessageTypeEnum,
  SocialMessageWorkflowTriggerStatus,
  SocialReplyCampaignRecipientStatus as SocialReplyCampaignRecipientStatusEnum,
  SocialReplyCampaignStatus as SocialReplyCampaignStatusEnum,
} from '../..';

export type SocialPlatform = `${SocialInboxPlatform}`;
export type SocialConversationStatus = `${SocialConversationStatusEnum}`;
export type SocialAutomationState = `${SocialAutomationStateEnum}`;
export type SocialConversationType = `${SocialConversationTypeEnum}`;
export type SocialMessageDirection = `${SocialMessageDirectionEnum}`;
export type SocialMessageOrigin = `${SocialMessageOriginEnum}`;
export type SocialMessageType = `${SocialMessageTypeEnum}`;
export type SocialActionActorType = `${SocialActionActorTypeEnum}`;
export type SocialReplyCampaignStatus = `${SocialReplyCampaignStatusEnum}`;
export type SocialReplyCampaignRecipientStatus =
  `${SocialReplyCampaignRecipientStatusEnum}`;

export interface SocialActionProvenance {
  action?: string;
  actedAt?: string;
  actorType?: SocialActionActorType;
  approvedAt?: string;
  approvedBy?: string | null;
  approvedMessageId?: string;
  platform?: SocialPlatform;
  rejectedAt?: string;
  rejectedBy?: string | null;
  status?: string;
  userId?: string | null;
  workflowRunId?: string | null;
}

export interface SocialConversationAvailability {
  canPostReply: boolean;
  canSendDm: boolean;
  postReplyReason?: string;
  sendDmReason?: string;
}

export interface SocialConversation {
  id: string;
  organization?: string;
  organizationId?: string;
  user?: string | null;
  userId?: string | null;
  brand?: string | null;
  brandId?: string | null;
  credential?: string | null;
  credentialId?: string | null;
  post?: string | null;
  postId?: string | null;
  sourcePostId?: string | null;
  platform: SocialPlatform;
  conversationType: SocialConversationType;
  externalConversationId?: string | null;
  externalThreadId?: string | null;
  externalParentId?: string | null;
  sourceContentId?: string | null;
  sourceContentUrl?: string | null;
  sourceContentTitle?: string | null;
  sourceContentType?: string | null;
  accountExternalId?: string | null;
  accountHandle?: string | null;
  accountName?: string | null;
  participantExternalId?: string | null;
  participantHandle?: string | null;
  participantName?: string | null;
  participantAvatarUrl?: string | null;
  status: SocialConversationStatus;
  priority: string;
  unreadCount: number;
  /** Monotonic cursor over messages that arrived unread; a read receipt sends the value it rendered. */
  inboundSequence: number;
  /** False when the thread holds observed comments only. */
  isInboxVisible?: boolean;
  needsReview: boolean;
  automationState: SocialAutomationState;
  assignedOwnerId?: string | null;
  tags: string[];
  latestMessageText?: string | null;
  latestMessageAt?: string | null;
  lastInboundAt?: string | null;
  lastOutboundAt?: string | null;
  availability?: SocialConversationAvailability;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface SocialMessage {
  id: string;
  conversation?: string;
  conversationId?: string;
  organization?: string;
  organizationId?: string;
  user?: string | null;
  userId?: string | null;
  brand?: string | null;
  brandId?: string | null;
  credential?: string | null;
  credentialId?: string | null;
  post?: string | null;
  postId?: string | null;
  sourcePostId?: string | null;
  /** The stored comment this one answers. */
  parentMessageId?: string | null;
  platform: SocialPlatform;
  direction: SocialMessageDirection;
  messageType: SocialMessageType;
  origin?: SocialMessageOrigin | null;
  /** False for observed comments, which stay out of the inbox. */
  isInboxVisible?: boolean;
  /** When the platform published it. */
  publishedAt?: string | null;
  body: string;
  externalMessageId?: string | null;
  externalParentMessageId?: string | null;
  senderExternalId?: string | null;
  senderHandle?: string | null;
  senderName?: string | null;
  senderAvatarUrl?: string | null;
  authorRole?: string | null;
  status: string;
  sourceUrl?: string | null;
  idempotencyKey?: string | null;
  workflowRunId?: string | null;
  workflowTriggerStatus?: SocialMessageWorkflowTriggerStatus | null;
  workflowTriggerJobId?: string | null;
  workflowTriggerError?: string | null;
  workflowTriggerAttemptedAt?: string | null;
  workflowTriggerQueuedAt?: string | null;
  actionProvenance?: SocialActionProvenance;
  failureReason?: string | null;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export type SocialInboxReference =
  | {
      brandId?: string;
      conversationId: string;
      kind: 'social-conversation';
      organizationId: string;
    }
  | {
      brandId?: string;
      conversationId: string;
      kind: 'social-message';
      messageId: string;
      organizationId: string;
    };

export interface SocialInboxRealtimeEvent {
  conversationId: string;
  kind: 'conversation-updated' | 'message-created' | 'message-updated';
}

/**
 * Published on the org inbox room when a background inbox sync job ends, so the
 * Messages screen can show what the sync did instead of only "started".
 */
export interface SocialInboxSyncRealtimeEvent {
  kind: 'sync-completed' | 'sync-failed';
  /** YouTube comment sync only: comments the listing returned (new or known). */
  commentsSeen?: number;
  conversationType: 'comment' | 'dm';
  conversationsCreated?: number;
  /** Sanitized failure reason, only on `sync-failed`. */
  message?: string;
  messagesCreated?: number;
  platform: string;
  /** YouTube comment sync only: owned videos that failed to list. */
  postFailureCount?: number;
  /** YouTube comment sync only: eligible owned videos listed. */
  postsScanned?: number;
}

export interface SocialInboxAgentMessageContext {
  body: string;
  direction: SocialMessageDirection;
  messageId: string;
  messageType: SocialMessageType;
}

export interface SocialInboxAgentContextRecord {
  conversationId: string;
  kind: SocialInboxReference['kind'];
  messageId?: string;
  messages: SocialInboxAgentMessageContext[];
}

export interface SocialInboxQuery {
  /** List every brand in the organization, ignoring session brand scope. */
  allBrands?: boolean;
  assignedOwnerId?: string;
  automationState?: SocialAutomationState;
  /** Explicit brand filter. */
  brandId?: string;
  conversationType?: SocialConversationType;
  credentialId?: string;
  limit?: number;
  needsReview?: boolean;
  page?: number;
  platform?: SocialPlatform;
  search?: string;
  status?: SocialConversationStatus;
  tag?: string;
  unread?: boolean;
}

/** Brand filter for the Messages unread badge. */
export interface SocialInboxUnreadCountQuery {
  allBrands?: boolean;
  brandId?: string;
}

/** Conversations with unread inbound messages, behind the Messages badge. */
export interface SocialInboxUnreadCount {
  id: string;
  unreadCount: number;
}

export interface SocialMessageQuery {
  cursor?: string;
  limit?: number;
  page?: number;
}

export interface SocialActionInput {
  idempotencyKey?: string;
  messageType?: 'dm' | 'reply';
  recipientId?: string;
  text: string;
  workflowRunId?: string;
}

/** Receipt returned by every inbox sync route — the sweep runs on a worker. */
export interface SocialInboxSyncEnqueueResult {
  jobId?: string;
  status: string;
}

/** Rate-limit envelope for a throttled reply campaign. */
export interface SocialReplyCampaignRateLimits {
  /** Minimum seconds between two consecutive sends. */
  minDelaySeconds: number;
  maxPerDay: number;
  maxPerHour: number;
}

export interface SocialReplyCampaign {
  id: string;
  organizationId?: string;
  brandId?: string | null;
  userId?: string | null;
  name: string;
  description?: string | null;
  platform: SocialPlatform;
  messageType: 'dm' | 'reply';
  status: SocialReplyCampaignStatus;
  bodyTemplate: string;
  maxPerHour: number;
  maxPerDay: number;
  minDelaySeconds: number;
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  dispatchCursor: number;
  startedAt?: string | null;
  pausedAt?: string | null;
  completedAt?: string | null;
  nextRunAt?: string | null;
  lastDispatchedAt?: string | null;
  lastError?: string | null;
  workflowId?: string | null;
  workflowExecutionId?: string | null;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface SocialReplyCampaignRecipient {
  id: string;
  campaignId?: string;
  organizationId?: string;
  conversationId: string;
  messageId?: string | null;
  status: SocialReplyCampaignRecipientStatus;
  position: number;
  scheduledAt?: string | null;
  dispatchedAt?: string | null;
  sentAt?: string | null;
  attemptCount: number;
  idempotencyKey: string;
  body?: string | null;
  failureReason?: string | null;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ReplyAudienceChoice {
  brandId?: string;
  messageType: 'dm' | 'reply';
  platform: SocialPlatform;
}

export interface ReplyAudiencePreview {
  audienceToken: string;
  count: number;
  total: number;
}

export interface ConfirmedReplyCampaign
  extends Omit<SocialReplyCampaignInput, 'conversationIds' | 'messageType'>,
    ReplyAudienceChoice {
  audienceToken: string;
  requestId: string;
}

export interface SocialReplyCampaignInput {
  bodyTemplate: string;
  /** Conversations to enroll, in drain order. */
  conversationIds: string[];
  description?: string;
  maxPerDay?: number;
  maxPerHour?: number;
  messageType?: 'dm' | 'reply';
  minDelaySeconds?: number;
  name: string;
  platform: SocialPlatform;
}

export interface SocialReplyCampaignPatch {
  bodyTemplate?: string;
  description?: string;
  maxPerDay?: number;
  maxPerHour?: number;
  minDelaySeconds?: number;
  name?: string;
}

export interface SocialReplyCampaignQuery {
  allBrands?: boolean;
  brandId?: string;
  limit?: number;
  page?: number;
  platform?: SocialPlatform;
  status?: SocialReplyCampaignStatus;
}

export interface SocialReplyCampaignRecipientQuery {
  limit?: number;
  page?: number;
  status?: SocialReplyCampaignRecipientStatus;
}

export interface SocialSuggestedReply {
  id: string;
  draft: string;
  /** Set when the draft used Genfeed's default style, not the brand's rules. */
  notice?: string;
}
