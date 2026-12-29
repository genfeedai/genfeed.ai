import { installFakeHttpRoutes } from '@services/__mocks__/http-routes.fake';
import { ActivitiesService } from '@services/social/activities.service';
import { describe, expect, it } from 'vitest';

const service = new ActivitiesService('activities-token');

describe('ActivitiesService unread count', () => {
  it('counts one brand, and reads a missing count as zero', async () => {
    installFakeHttpRoutes(service, {
      'GET /unread-count?brandId=brand-1': { unreadCount: 3 },
      'GET /unread-count?organizationId=org-1': {},
    });

    expect(await service.getUnreadCount({ brandId: 'brand-1' })).toBe(3);
    expect(await service.getUnreadCount({ organizationId: 'org-1' })).toBe(0);
  });
});
