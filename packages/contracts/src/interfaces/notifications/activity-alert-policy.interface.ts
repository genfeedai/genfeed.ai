import { ActionOrigin } from '../../enums/action-origin.enum';
import { ActivityKey } from '../../enums/activity.enum';
import {
  BREAKOUT_REMIX_NOTIFICATION_TOPIC,
  type NotificationTopic,
  PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
  PUBLISHING_PUBLISHED_NOTIFICATION_TOPIC,
  SOCIAL_REPLY_NOTIFICATION_TOPIC,
} from './notification-preference.interface';

/**
 * A notification is an activity that needs someone's attention (#5197).
 *
 * Every user-facing event is recorded once, as an Activity. This map is the
 * only place that decides which activity keys also raise an alert, who
 * receives it and on which channels. A key that is absent here is history
 * only: it appears on the activities pages and never in the bell.
 */

/**
 * Channels an alert can be delivered on. `in_app` is the topbar bell; `agent`
 * wakes the member's own agent and goes out only when they connected one.
 */
export const ALERT_CHANNELS = [
  'in_app',
  'push',
  'email',
  'discord',
  'telegram',
  'slack',
  'agent',
] as const;
export type AlertChannel = (typeof ALERT_CHANNELS)[number];

/**
 * - `actor`: the activity's user (the person the event happened for).
 * - `organization-owner`: the organization's owner.
 * - `operator`: the deployment operator's channel (for example the operator
 *   Discord server). Never a tenant user.
 * - `explicit`: destinations the producer names at record time (for example
 *   the review-gate email address or Slack channel a workflow configured).
 */
export type AlertRecipient =
  | 'actor'
  | 'organization-owner'
  | 'operator'
  | 'explicit';

export type AlertSeverity = 'info' | 'success' | 'warning' | 'critical';

export interface ActivityAlertRoute {
  recipient: AlertRecipient;
  /** Default channels for this recipient. A producer may only narrow them. */
  channels: readonly AlertChannel[];
}

export interface ActivityAlertPolicy {
  topic: NotificationTopic;
  severity: AlertSeverity;
  recipients: readonly ActivityAlertRoute[];
  /**
   * Raise the alert only for activities that came from one of these origins.
   * Absent means every origin. Used where the person already sees the event
   * happen on screen (a generation they started in the app) and an alert would
   * only repeat it.
   */
  origins?: readonly ActionOrigin[];
}

/**
 * A teammate's action that needs this member's attention (#9947). The member
 * the event is for is the activity's user; the person who caused it is the
 * alert's actor. Email follows the member's own "Reviews and mentions" choice.
 */
const COLLABORATION_ALERT: ActivityAlertPolicy = {
  recipients: [{ channels: ['in_app', 'email'], recipient: 'actor' }],
  severity: 'info',
  topic: 'collaboration.activity',
};

const GENERATION_FAILED: ActivityAlertPolicy = {
  recipients: [{ channels: ['in_app'], recipient: 'actor' }],
  severity: 'warning',
  topic: 'generation.status',
};

/**
 * A generation that finished off screen: the person asked for it over MCP, the
 * API, the CLI or an agent, so the bell tells them it is ready. One they start
 * in the app shows its result in place and raises no alert.
 */
const GENERATION_COMPLETED: ActivityAlertPolicy = {
  origins: [
    ActionOrigin.AGENT,
    ActionOrigin.API,
    ActionOrigin.CLI,
    ActionOrigin.MCP,
  ],
  recipients: [{ channels: ['in_app'], recipient: 'actor' }],
  severity: 'success',
  topic: 'generation.status',
};

export const ACTIVITY_ALERT_POLICIES = {
  [ActivityKey.IMAGE_GENERATED]: GENERATION_COMPLETED,
  [ActivityKey.VIDEO_GENERATED]: GENERATION_COMPLETED,
  [ActivityKey.ARTICLE_FAILED]: GENERATION_FAILED,
  [ActivityKey.IMAGE_FAILED]: GENERATION_FAILED,
  [ActivityKey.IMAGE_REFRAME_FAILED]: GENERATION_FAILED,
  [ActivityKey.IMAGE_UPSCALE_FAILED]: GENERATION_FAILED,
  [ActivityKey.MODELS_TRAINING_FAILED]: GENERATION_FAILED,
  [ActivityKey.MUSIC_FAILED]: GENERATION_FAILED,
  [ActivityKey.VIDEO_FAILED]: GENERATION_FAILED,
  [ActivityKey.VIDEO_REFRAME_FAILED]: GENERATION_FAILED,
  [ActivityKey.VIDEO_UPSCALE_FAILED]: GENERATION_FAILED,
  [ActivityKey.VOICE_FAILED]: GENERATION_FAILED,
  // A digital twin trains for minutes to hours, and consent is given on the
  // provider's page: tell the person who recorded it once it settles.
  [ActivityKey.AVATAR_TWIN_TRAINING_COMPLETED]: {
    recipients: [{ channels: ['in_app'], recipient: 'actor' }],
    severity: 'success',
    topic: 'generation.status',
  },
  [ActivityKey.AVATAR_TWIN_TRAINING_FAILED]: {
    recipients: [{ channels: ['in_app'], recipient: 'actor' }],
    severity: 'warning',
    topic: 'generation.status',
  },
  // A post went live. Its own topic, so a busy calendar can be muted without
  // losing the failures below.
  [ActivityKey.POST_PUBLISHED]: {
    recipients: [{ channels: ['in_app', 'push'], recipient: 'actor' }],
    severity: 'success',
    topic: PUBLISHING_PUBLISHED_NOTIFICATION_TOPIC,
  },
  // A scheduled post that ended FAILED reaches the owner off screen. Producers
  // that record POST_FAILED for a failed generation narrow this to the bell.
  [ActivityKey.POST_FAILED]: {
    recipients: [
      { channels: ['in_app', 'push', 'email', 'agent'], recipient: 'actor' },
    ],
    severity: 'critical',
    topic: 'publishing.status',
  },
  // X would not take a quote post through the API: the person posts it by hand
  // and is reminded until they do. Email as well, so it reaches them off screen.
  [ActivityKey.POST_MANUAL_POST_NEEDED]: {
    recipients: [{ channels: ['in_app', 'push', 'email'], recipient: 'actor' }],
    severity: 'warning',
    topic: 'publishing.status',
  },
  // The platform never confirmed a publish: the post may be live or not, and
  // only the owner can check the account. Email as well, so it reaches them.
  [ActivityKey.POST_PUBLISH_UNVERIFIED]: {
    recipients: [{ channels: ['in_app', 'push', 'email'], recipient: 'actor' }],
    severity: 'warning',
    topic: 'publishing.status',
  },
  // The free check found something in a post that has not gone out yet. The
  // post still goes out, so this is the bell only.
  [ActivityKey.POST_CHECK_FOUND]: {
    recipients: [{ channels: ['in_app'], recipient: 'actor' }],
    severity: 'warning',
    topic: 'publishing.status',
  },
  // A channel that lost its connection stops every post scheduled on it, so
  // the owner is told off screen as well.
  [ActivityKey.SOCIAL_INTEGRATION_DISCONNECTED]: {
    recipients: [{ channels: ['in_app', 'email'], recipient: 'actor' }],
    severity: 'warning',
    topic: 'integration.status',
  },
  [ActivityKey.SOCIAL_INTEGRATION_FAILED]: {
    recipients: [{ channels: ['in_app'], recipient: 'actor' }],
    severity: 'warning',
    topic: 'integration.status',
  },
  [ActivityKey.SOCIAL_HISTORY_IMPORT_FAILED]: {
    recipients: [{ channels: ['in_app'], recipient: 'actor' }],
    severity: 'warning',
    topic: 'integration.status',
  },
  [ActivityKey.SOCIAL_REPLIES_RECEIVED]: {
    recipients: [{ channels: ['in_app'], recipient: 'actor' }],
    severity: 'info',
    topic: SOCIAL_REPLY_NOTIFICATION_TOPIC,
  },
  // A brand changed organization: its schedules were paused and its actors
  // dropped. Recorded once in each organization, so the brand owner (the
  // actor) and that organization's owner are told where they belong.
  [ActivityKey.BRAND_RELOCATED]: {
    recipients: [
      { channels: ['in_app'], recipient: 'actor' },
      { channels: ['in_app'], recipient: 'organization-owner' },
    ],
    severity: 'info',
    topic: 'workflow.status',
  },
  [ActivityKey.WORKFLOW_EXECUTION_COMPLETED]: {
    recipients: [{ channels: ['in_app', 'email'], recipient: 'actor' }],
    severity: 'success',
    topic: 'workflow.status',
  },
  [ActivityKey.WORKFLOW_EXECUTION_FAILED]: {
    recipients: [{ channels: ['in_app', 'email'], recipient: 'actor' }],
    severity: 'critical',
    topic: 'workflow.status',
  },
  [ActivityKey.AGENT_RUN_COMPLETED]: {
    recipients: [
      {
        channels: ['in_app', 'email', 'telegram', 'discord'],
        recipient: 'actor',
      },
    ],
    severity: 'success',
    topic: 'agent.status',
  },
  [ActivityKey.AGENT_RUN_FAILED]: {
    recipients: [
      {
        channels: ['in_app', 'email', 'telegram', 'discord'],
        recipient: 'actor',
      },
    ],
    severity: 'critical',
    topic: 'agent.status',
  },
  // The run is paused until someone answers, so this is the bell only: the
  // question itself waits in the review inbox. Honours the `agent.status`
  // preference like the other agent alerts.
  [ActivityKey.AGENT_INPUT_REQUESTED]: {
    recipients: [{ channels: ['in_app'], recipient: 'actor' }],
    severity: 'warning',
    topic: 'agent.status',
  },
  [ActivityKey.AGENT_REVIEW_CHANGED]: {
    recipients: [{ channels: ['in_app', 'email'], recipient: 'actor' }],
    severity: 'info',
    topic: 'agent.status',
  },
  [ActivityKey.AGENT_REVIEW_EXPIRED]: {
    recipients: [{ channels: ['in_app', 'email'], recipient: 'actor' }],
    severity: 'warning',
    topic: 'agent.status',
  },
  [ActivityKey.AGENT_PAUSED_LOW_CREDITS]: {
    recipients: [{ channels: ['in_app'], recipient: 'organization-owner' }],
    severity: 'warning',
    topic: 'billing.credits',
  },
  [ActivityKey.CREDITS_LOW]: {
    recipients: [
      { channels: ['in_app'], recipient: 'organization-owner' },
      { channels: ['discord'], recipient: 'operator' },
    ],
    severity: 'warning',
    topic: 'billing.credits',
  },
  [ActivityKey.WORKFLOW_REVIEW_REQUESTED]: {
    recipients: [
      { channels: ['in_app', 'agent'], recipient: 'actor' },
      { channels: ['email', 'slack'], recipient: 'explicit' },
    ],
    severity: 'warning',
    topic: 'approval.requests',
  },
  [ActivityKey.ASSET_REVIEW_REQUESTED]: {
    ...COLLABORATION_ALERT,
    severity: 'warning',
  },
  [ActivityKey.ASSET_REVIEW_APPROVED]: {
    ...COLLABORATION_ALERT,
    severity: 'success',
  },
  [ActivityKey.ASSET_REVIEW_CHANGES_REQUESTED]: {
    ...COLLABORATION_ALERT,
    severity: 'warning',
  },
  [ActivityKey.MENTIONED]: COLLABORATION_ALERT,
  [ActivityKey.AGENT_HANDOFF_RECEIVED]: {
    ...COLLABORATION_ALERT,
    severity: 'warning',
  },
  [ActivityKey.MCP_APPROVAL_REQUESTED]: {
    recipients: [{ channels: ['in_app', 'agent'], recipient: 'actor' }],
    severity: 'warning',
    topic: 'approval.requests',
  },
  [ActivityKey.WORKFLOW_REPORT_DELIVERED]: {
    recipients: [{ channels: ['in_app'], recipient: 'actor' }],
    severity: 'info',
    topic: 'workflow.status',
  },
  [ActivityKey.TREND_SUMMARY_READY]: {
    recipients: [{ channels: ['in_app', 'push'], recipient: 'actor' }],
    severity: 'info',
    topic: 'trends.summary',
  },
  // A post broke out of its account's baseline. The offer costs nothing, so it
  // does not depend on the organization's breakout-response opt-in.
  [ActivityKey.BREAKOUT_REMIX_OFFERED]: {
    recipients: [
      { channels: ['in_app'], recipient: 'actor' },
      { channels: ['in_app'], recipient: 'organization-owner' },
    ],
    severity: 'info',
    topic: BREAKOUT_REMIX_NOTIFICATION_TOPIC,
  },
  // Passive drafts waiting in Publishing > Approvals, debounced per brand.
  [ActivityKey.DRAFTS_READY_FOR_REVIEW]: {
    recipients: [
      { channels: ['in_app', 'push', 'agent'], recipient: 'actor' },
      { channels: ['in_app', 'push'], recipient: 'organization-owner' },
    ],
    severity: 'info',
    topic: PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
  },
} as const satisfies Readonly<
  Partial<Record<ActivityKey, ActivityAlertPolicy>>
>;

const ACTIVITY_ALERT_POLICY_LOOKUP: Readonly<
  Partial<Record<string, ActivityAlertPolicy>>
> = ACTIVITY_ALERT_POLICIES;

/** The alert policy for an activity key, or `null` when it is history only. */
export function getActivityAlertPolicy(
  key: string | null | undefined,
): ActivityAlertPolicy | null {
  return key ? (ACTIVITY_ALERT_POLICY_LOOKUP[key] ?? null) : null;
}
