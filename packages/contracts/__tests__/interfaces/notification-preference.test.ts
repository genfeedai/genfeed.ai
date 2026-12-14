import { describe, expect, it } from 'vitest';
import {
  ALERT_ONLY_NOTIFICATION_TOPICS,
  ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
  DISCOVERY_NEWS_NOTIFICATION_TOPIC,
  GROWTH_DESK_NOTIFICATION_TOPICS,
  NOTIFICATION_TOPICS,
  type NotificationTopic,
  PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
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
});
