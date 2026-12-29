import type { IBaseEntity } from '../core/base.interface';

export const PRODUCT_EMAIL_TOPICS = [
  'lifecycle.onboarding',
  'content.weekly',
  'content.daily',
  'content.digest',
  'publishing.connection',
  'billing.credits',
  'generation.status',
  'collaboration.activity',
] as const;
export type ProductEmailTopic = (typeof PRODUCT_EMAIL_TOPICS)[number];
export const SOCIAL_REPLY_NOTIFICATION_TOPIC = 'social.reply' as const;
export const BREAKOUT_REMIX_NOTIFICATION_TOPIC = 'breakout.remix' as const;
export const PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC =
  'publishing.drafts_ready' as const;
/** A scheduled post went live; separate from `publishing.status` problems. */
export const PUBLISHING_PUBLISHED_NOTIFICATION_TOPIC =
  'publishing.published' as const;
export const DISCOVERY_NEWS_NOTIFICATION_TOPIC = 'discovery.news' as const;
export const ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC =
  'analytics.daily_brief' as const;
export const GROWTH_DESK_NOTIFICATION_TOPICS = [
  PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
  DISCOVERY_NEWS_NOTIFICATION_TOPIC,
  ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
] as const;
export type GrowthDeskNotificationTopic =
  (typeof GROWTH_DESK_NOTIFICATION_TOPICS)[number];
/** In-app alert topics raised by the activity alert policy (#5197). */
export const ALERT_ONLY_NOTIFICATION_TOPICS = [
  'publishing.status',
  PUBLISHING_PUBLISHED_NOTIFICATION_TOPIC,
  'integration.status',
  'approval.requests',
  'trends.summary',
  BREAKOUT_REMIX_NOTIFICATION_TOPIC,
  ...GROWTH_DESK_NOTIFICATION_TOPICS,
  'operator.alerts',
] as const;
export const NOTIFICATION_TOPICS = [
  'workflow.status',
  'agent.status',
  SOCIAL_REPLY_NOTIFICATION_TOPIC,
  ...ALERT_ONLY_NOTIFICATION_TOPICS,
  ...PRODUCT_EMAIL_TOPICS,
] as const;
export const PRODUCT_EMAIL_PREFERENCES = [
  {
    topic: 'lifecycle.onboarding',
    label: 'Getting started',
    description: 'Help with setup, creating content and completing a purchase.',
    isDefaultEnabled: true,
  },
  {
    topic: 'content.weekly',
    label: 'Weekly recap',
    description:
      'A recap when you create at least five pieces in the previous week (Monday–Sunday, UTC).',
    isDefaultEnabled: true,
  },
  {
    topic: 'content.daily',
    label: 'Daily recap',
    description: 'A summary of your completed content on active days (UTC).',
    isDefaultEnabled: false,
  },
  {
    topic: 'content.digest',
    label: 'Brand performance digest',
    description:
      'The publishing performance report for a brand, sent when someone requests it.',
    isDefaultEnabled: true,
  },
  {
    topic: 'publishing.connection',
    label: 'Publishing reminders',
    description:
      'Reminders when your content is ready but needs a connected account.',
    isDefaultEnabled: true,
  },
  {
    topic: 'billing.credits',
    label: 'Credit balance alerts',
    description: 'An alert when your available credits are low or exhausted.',
    isDefaultEnabled: true,
  },
  {
    topic: 'generation.status',
    label: 'Generation updates',
    description:
      'Email when a generation taking at least two minutes completes or fails. You can leave the studio while it runs.',
    isDefaultEnabled: false,
  },
  {
    topic: 'collaboration.activity',
    label: 'Reviews and mentions',
    description:
      'Email when a teammate asks you to review an asset, decides a review you asked for, or mentions you.',
    isDefaultEnabled: true,
  },
] as const;

export function defaultProductEmailPreference(topic: string): boolean {
  return (
    PRODUCT_EMAIL_PREFERENCES.find((entry) => entry.topic === topic)
      ?.isDefaultEnabled ?? false
  );
}
export type NotificationTopic = (typeof NOTIFICATION_TOPICS)[number];

/**
 * In-app (notification inbox) topics with a user-facing toggle. No stored
 * preference row means the default below applies; an explicit disabled row
 * opts the user out. Every other alert topic is on by default.
 */
export const IN_APP_NOTIFICATION_PREFERENCES = [
  {
    topic: SOCIAL_REPLY_NOTIFICATION_TOPIC,
    label: 'Replies to your posts',
    description:
      'An in-app notification when people reply to X posts you published in the last 24 hours.',
    isDefaultEnabled: true,
  },
] as const;

export function defaultInAppNotificationPreference(topic: string): boolean {
  return (
    IN_APP_NOTIFICATION_PREFERENCES.find((entry) => entry.topic === topic)
      ?.isDefaultEnabled ?? true
  );
}

/**
 * The push categories the mobile app lists. Every topic here is one an alert
 * policy sends to a phone. Without a stored row the default below applies.
 */
export const PUSH_NOTIFICATION_PREFERENCES = [
  {
    topic: PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
    label: 'Drafts ready for review',
    description: 'New drafts are waiting for your approval.',
    isDefaultEnabled: true,
  },
  {
    topic: PUBLISHING_PUBLISHED_NOTIFICATION_TOPIC,
    label: 'Posts published',
    description: 'A post went live.',
    isDefaultEnabled: true,
  },
  {
    topic: 'publishing.status',
    label: 'Publishing problems',
    description: 'A post failed or needs your attention.',
    isDefaultEnabled: true,
  },
  {
    topic: 'trends.summary',
    label: 'Trends',
    description:
      'Topics are rising for your brand. Uses your in-app trend alerts.',
    isDefaultEnabled: false,
  },
] as const satisfies ReadonlyArray<{
  description: string;
  isDefaultEnabled: boolean;
  label: string;
  topic: NotificationTopic;
}>;

/**
 * Push applies once a user has registered a device. An explicit row wins;
 * topics without a category of their own are on.
 */
export function defaultPushNotificationPreference(topic: string): boolean {
  return (
    PUSH_NOTIFICATION_PREFERENCES.find((entry) => entry.topic === topic)
      ?.isDefaultEnabled ?? true
  );
}

export const NOTIFICATION_CHANNELS = [
  'email',
  'in_app',
  'desktop',
  'push',
] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/** Display order of user-configurable notification delivery channels. */
export const USER_NOTIFICATION_CHANNELS: readonly NotificationChannel[] = [
  'in_app',
  'desktop',
  'push',
  'email',
];

export const GROWTH_DESK_CHANNEL_PREFERENCES = [
  {
    defaults: {
      desktop: true,
      email: false,
      in_app: true,
      push: true,
    },
    topic: PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
  },
  {
    defaults: {
      desktop: true,
      email: false,
      in_app: true,
      push: true,
    },
    topic: DISCOVERY_NEWS_NOTIFICATION_TOPIC,
  },
  {
    defaults: {
      desktop: true,
      email: true,
      in_app: true,
      push: true,
    },
    topic: ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
  },
] as const satisfies ReadonlyArray<{
  defaults: Readonly<Record<NotificationChannel, boolean>>;
  topic: GrowthDeskNotificationTopic;
}>;

export function defaultNotificationChannelPreference(
  topic: string,
  channel: NotificationChannel,
): boolean {
  const growthDesk = GROWTH_DESK_CHANNEL_PREFERENCES.find(
    (entry) => entry.topic === topic,
  );
  if (growthDesk) {
    return growthDesk.defaults[channel];
  }
  if (channel === 'in_app') {
    return defaultInAppNotificationPreference(topic);
  }
  if (channel === 'push') {
    return defaultPushNotificationPreference(topic);
  }
  if (channel === 'desktop') {
    return true;
  }
  return defaultProductEmailPreference(topic);
}

export interface INotificationPreference extends IBaseEntity {
  userId: string;
  topic: NotificationTopic;
  channel: NotificationChannel;
  isEnabled: boolean;
}
