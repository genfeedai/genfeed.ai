import { describe, expect, it } from 'vitest';
import { getNotificationRoute } from '@/hooks/get-notification-route';

describe('getNotificationRoute', () => {
  it('routes content-ready notifications to the ingredient when an id is present', () => {
    expect(
      getNotificationRoute({ contentId: 'ing_1', type: 'content_ready' }),
    ).toEqual({ path: '/ingredient/ing_1' });
    expect(getNotificationRoute({ type: 'content_ready' })).toBeNull();
  });

  it('opens analytics updates on the web and sends approvals to the review screen', () => {
    expect(getNotificationRoute({ type: 'analytics_update' })).toEqual({
      url: 'https://app.genfeed.ai/analytics',
    });
    expect(
      getNotificationRoute({ approvalId: 'appr_1', type: 'approval_request' }),
    ).toEqual({ path: '/review' });
    expect(getNotificationRoute({ type: 'approval_reminder' })).toEqual({
      path: '/review',
    });
    expect(getNotificationRoute({ type: 'approval_decision' })).toEqual({
      path: '/review',
    });
  });

  it('routes growth desk topics by type or topic field', () => {
    expect(
      getNotificationRoute({ id: 'run_1', topic: 'publishing.drafts_ready' }),
    ).toEqual({ path: '/content' });
    expect(getNotificationRoute({ type: 'discovery.news' })).toEqual({
      path: '/content',
    });
    expect(getNotificationRoute({ topic: 'analytics.daily_brief' })).toEqual({
      url: 'https://app.genfeed.ai/analytics',
    });
    expect(getNotificationRoute({ topic: 'publishing.status' })).toEqual({
      path: '/schedule',
    });
    expect(getNotificationRoute({ topic: 'trends.summary' })).toEqual({
      url: 'https://app.genfeed.ai/analytics',
    });
  });

  it('ignores unknown notification types', () => {
    expect(getNotificationRoute({ type: 'unknown' })).toBeNull();
    expect(getNotificationRoute({})).toBeNull();
  });
});
