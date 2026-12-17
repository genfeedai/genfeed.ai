import { API_KEY_SCOPES_KEY } from '@api/helpers/guards/api-key/api-key.guard';
import { TikTokAdsController } from '@api/services/integrations/tiktok-ads/controllers/tiktok-ads.controller';
import { ApiKeyScope } from '@genfeedai/contracts';

describe('TikTokAdsController RBAC', () => {
  it.each(['connect', 'verify'] as const)(
    'limits %s to owners, admins and admin keys',
    (method) => {
      const handler = TikTokAdsController.prototype[method];

      expect(Reflect.getMetadata('roles', handler)).toEqual(['owner', 'admin']);
      expect(Reflect.getMetadata(API_KEY_SCOPES_KEY, handler)).toEqual([
        ApiKeyScope.ADMIN,
      ]);
    },
  );
});
