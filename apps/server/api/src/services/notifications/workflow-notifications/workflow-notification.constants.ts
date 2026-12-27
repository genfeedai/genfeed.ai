import type { FormattedAgentError } from '@genfeedai/agent/server';

const RELATIVE_PATH_PATTERN = /^\/[^/]/;

export const AGENT_STATUS_NOTIFICATION_TOPIC = 'agent.status';
export const WORKFLOW_STATUS_NOTIFICATION_TOPIC = 'workflow.status';
export const EMAIL_NOTIFICATION_CHANNEL = 'email';
export type WorkflowOutcome = 'completed' | 'failed';

export interface WorkflowStatusNotificationPayload {
  summary?: string;
  sourcePath?: string;
  strategyId?: string;
  failure?: FormattedAgentError | null;
  version: 1;
  executionId: string;
  workflowId: string;
  workflowLabel: string;
  status: WorkflowOutcome;
  error: string | null;
  trigger: string | null;
}

export function readNotificationSourcePath(value: unknown): string | undefined {
  if (
    typeof value !== 'string' ||
    value.length > 2000 ||
    !RELATIVE_PATH_PATTERN.test(value) ||
    [...value].some(
      (character) => character.charCodeAt(0) <= 32 || character === '\\',
    )
  )
    return undefined;
  try {
    const url = new URL(value, 'https://notification.invalid');
    return url.origin === 'https://notification.invalid'
      ? `${url.pathname}${url.search}${url.hash}`
      : undefined;
  } catch {
    return undefined;
  }
}

export interface AgentReviewNotificationPayload {
  version: 1;
  kind: 'agent_review';
  strategyId: string;
  strategyLabel: string;
  postId: string;
  platform: string;
  autoPublishEnabled: boolean;
  approvalStreak: number;
  expired: boolean;
  summary: string;
  sourcePath?: string;
}

export const COLLABORATION_NOTIFICATION_TOPIC = 'collaboration.activity';
/** The `NotificationEvent.sourceType` of a review or mention alert (#9947). */
export const COLLABORATION_SOURCE_TYPE = 'collaboration';

type CollaborationNotificationEvent =
  | 'handoff_received'
  | 'review_requested'
  | 'review_approved'
  | 'review_changes_requested'
  | 'mentioned';

/**
 * What a review or mention alert says and where it points. The bell derives
 * its link from the ids (so brand access is checked when it is read); the email
 * uses `sourcePath`.
 */
export interface CollaborationNotificationPayload {
  version: 1;
  kind: 'collaboration';
  event: CollaborationNotificationEvent;
  /** The asset, thread or task, for display. */
  label: string;
  /** One sentence naming who did what. */
  summary: string;
  brandId?: string;
  ingredientId?: string;
  ingredientCategory?: string;
  taskIdentifier?: string;
  threadId?: string;
  sourcePath?: string;
}

export const PUBLISHING_STATUS_NOTIFICATION_TOPIC = 'publishing.status';
export const INTEGRATION_STATUS_NOTIFICATION_TOPIC = 'integration.status';

export type AlertEmailEvent =
  | 'post_failed'
  | 'manual_post_needed'
  | 'publish_unverified'
  | 'channel_disconnected';

/**
 * What an alert email says. The producer writes it when the failure happens, so
 * a later edit to the post never rewrites the alert. `credentialId` names the
 * account it is about; delivery reads the picture, name and reconnect link
 * from it.
 */
export type AlertEmailNotificationPayload = {
  version: 1;
  kind: 'alert_email';
  event: AlertEmailEvent;
  brandId?: string;
  postId?: string;
  headline?: string;
  /** The post or channel, for display. */
  label: string;
  /** What happened and what it means, in a sentence or two. */
  summary: string;
  credentialId?: string;
};

/** The connected account an alert email shows, read when it is delivered. */
export interface AlertEmailAccount {
  /** Platform id, for example "twitter". */
  platform: string;
  name: string | null;
  /** "@handle". */
  handle: string | null;
  avatarUrl: string | null;
  /** In-app path where the account is reconnected; null without a brand. */
  reconnectPath: string | null;
}
