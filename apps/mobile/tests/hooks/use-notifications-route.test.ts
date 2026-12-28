import { describe, expect, it } from 'vitest';
import { getNotificationRoute } from '@/hooks/get-notification-route';

describe('getNotificationRoute', () => {
  it('opens the web approvals queue for drafts, which the phone cannot list', () => {
    expect(getNotificationRoute('publishing.drafts_ready')).toEqual({
      url: 'https://app.genfeed.ai/publishing/approvals',
    });
  });

  it('opens the calendar for published and failed posts', () => {
    expect(getNotificationRoute('publishing.published')).toEqual({
      path: '/schedule',
    });
    expect(getNotificationRoute('publishing.status')).toEqual({
      path: '/schedule',
    });
  });

  it('opens web trends for a trend alert', () => {
    expect(getNotificationRoute('trends.summary')).toEqual({
      url: 'https://app.genfeed.ai/discovery/trends?source=trends',
    });
  });

  it('has no destination of its own for anything else', () => {
    expect(getNotificationRoute('billing.credits')).toBeNull();
    expect(getNotificationRoute(undefined)).toBeNull();
  });
});
