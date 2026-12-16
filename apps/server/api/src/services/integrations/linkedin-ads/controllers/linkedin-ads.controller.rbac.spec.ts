import { API_KEY_SCOPES_KEY } from '@api/helpers/guards/api-key/api-key.guard';
import { LinkedInAdsController } from '@api/services/integrations/linkedin-ads/controllers/linkedin-ads.controller';
import { ApiKeyScope } from '@genfeedai/contracts';

describe('LinkedInAdsController RBAC', () => {
  it.each(['connect', 'verify'] as const)(
    'limits %s to owners, admins and admin keys',
    (method) => {
      const handler = LinkedInAdsController.prototype[method];

      expect(Reflect.getMetadata('roles', handler)).toEqual(['owner', 'admin']);
      expect(Reflect.getMetadata(API_KEY_SCOPES_KEY, handler)).toEqual([
        ApiKeyScope.ADMIN,
      ]);
    },
  );
});
