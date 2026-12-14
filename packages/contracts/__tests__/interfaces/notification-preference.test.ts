import { describe, expect, it } from 'vitest';
import {
  ALERT_ONLY_NOTIFICATION_TOPICS,
  ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
  DISCOVERY_NEWS_NOTIFICATION_TOPIC,
  defaultNotificationChannelPreference,
  GROWTH_DESK_NOTIFICATION_TOPICS,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_TOPICS,
  type NotificationTopic,
  PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
  USER_NOTIFICATION_CHANNELS,
} from '../../src/interfaces/notifications/notification-preference.interface';

describe('notification topics registry', () => {
  it('registers the growth desk topics in NOTIFICATION_TOPICS and ALERT_ONLY_NOTIFICATION_TOPICS', () => {
    const expected: readonly NotificationTopic[] = [
      PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
      DISCOVERY_NEWS_NOTIFICATION_TOPIC,
      ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
    ];

    expect(expected).toEqual([
      'publishing.drafts_ready',
      'discovery.news',
      'analytics.daily_brief',
    ]);
    expect(GROWTH_DESK_NOTIFICATION_TOPICS).toEqual(expected);
    for (const topic of expected) {
      expect(ALERT_ONLY_NOTIFICATION_TOPICS).toContain(topic);
      expect(NOTIFICATION_TOPICS).toContain(topic);
    }
  });

  it('provides per-topic channel defaults across in_app, desktop, push and email', () => {
    expect(USER_NOTIFICATION_CHANNELS).toEqual([
      'in_app',
      'desktop',
      'push',
      'email',
    ]);
    for (const channel of USER_NOTIFICATION_CHANNELS) {
      expect(NOTIFICATION_CHANNELS).toContain(channel);
    }
    expect(
      defaultNotificationChannelPreference(
        PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
        'in_app',
      ),
    ).toBe(true);
    expect(
      defaultNotificationChannelPreference(
        PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
        'email',
      ),
    ).toBe(false);
    expect(
      defaultNotificationChannelPreference(
        ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
        'email',
      ),
    ).toBe(true);
    expect(
      defaultNotificationChannelPreference('workflow.status', 'email'),
    ).toBe(false);
  });
});
