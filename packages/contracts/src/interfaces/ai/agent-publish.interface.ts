import type { PostVisibility } from '../..';
import type { ValidatedAgentScope } from './agent-scope-context.interface';

export interface AgentPublishCredential {
  id?: unknown;
  platform?: unknown;
}

export interface AgentPublishContext {
  autonomyMode?: string;
  confirmationOrigin?: 'thread-ui-action';
  isProactive?: boolean;
  organizationId: string;
  runId?: string;
  strategyId?: string;
  threadId?: string;
  userId: string;
  validatedScope?: ValidatedAgentScope;
}

export interface AgentPublishTargetAttachment {
  body: string;
  kind: string;
  order?: number;
  platform?: string;
}

export interface AgentPublishTargetPayload {
  attachments?: AgentPublishTargetAttachment[];
  caption?: string;
  credentialId: string;
  platform: string;
  scheduledAt?: string;
  settings?: Record<string, unknown>;
  signatureIds?: string[];
  timezone?: string;
  visibility?: PostVisibility;
}

export interface PublishConfirmedContentInput {
  caption?: string;
  channelCaptions?: AgentChannelCaption[];
  contentId: string;
  credentials: AgentPublishCredential[];
  ctx: AgentPublishContext;
  ingredient: Record<string, unknown>;
  platforms: string[];
  postingSetId?: string;
  scheduledAt?: string;
  sourceActionId: string;
  targets?: AgentPublishTargetPayload[];
  timezone?: string;
  visibility: PostVisibility;
}

/** Copy written for one channel of a publish card. */
export interface AgentChannelCaption {
  caption: string;
  platform: string;
}

/** What the agent asked a publish card for. */
export interface AgentPublishCardInput {
  caption?: string;
  channelCaptions?: AgentChannelCaption[];
  contentId: string;
  /** Genfeed picks the time when none is given. */
  isTimeSuggested?: boolean;
  platforms?: string[];
  scheduledAt?: string;
  targets?: AgentPublishTargetPayload[];
  timezone?: string;
  visibility: PostVisibility;
}

/** The parts of a publish request that identify its card. */
export interface AgentPublishCardRequest {
  contentId: string;
  organizationId: string;
  platforms: string[];
  scheduledAt?: string;
  threadId?: string;
  userId: string;
}

export interface ScheduleCanonicalPostInput {
  ctx: AgentPublishContext;
  groupId: string;
  postId: string;
  scheduledAt: string;
}

export interface AgentPublishIdempotencyInput {
  baseContent: string;
  contentId: string;
  organizationId: string;
  platforms: string[];
  scheduledAt?: string;
  sourceActionId: string;
  targets?: AgentPublishTargetPayload[];
  threadId?: string;
  userId: string;
  visibility: PostVisibility;
}
