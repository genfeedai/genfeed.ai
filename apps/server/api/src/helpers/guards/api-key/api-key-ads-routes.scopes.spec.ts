import { API_KEY_ROLE_GRANT_KEY } from '@api/helpers/decorators/roles/roles.decorator';
import {
  buildGuard,
  type ControllerClass,
  type Handler,
  keyWithScopes,
  routeContext,
} from '@api/helpers/guards/api-key/api-key-route-scope.fixture';
import { AdsGatewayController } from '@api/services/ads-gateway/ads-gateway.controller';
import { AdsGatewayWriteController } from '@api/services/ads-gateway/ads-gateway-write.controller';
import { GoogleAdsController } from '@api/services/integrations/google-ads/controllers/google-ads.controller';
import { MetaAdsController } from '@api/services/integrations/meta-ads/controllers/meta-ads.controller';
import { UnauthorizedException } from '@nestjs/common';

type Route = [string, ControllerClass, Handler];

function routes(
  name: string,
  controller: ControllerClass,
  handlers: string[],
): Route[] {
  const prototype = controller.prototype as Record<string, Handler>;
  return handlers.map((handler) => [
    `${name}.${handler}`,
    controller,
    prototype[handler],
  ]);
}

const READ_ROUTES: Route[] = [
  ...routes('MetaAds', MetaAdsController, [
    'getAdAccounts',
    'listCampaigns',
    'compareCampaigns',
    'getCampaignInsights',
    'getAdSetInsights',
    'getAdInsights',
    'getAdCreatives',
    'getTopPerformers',
  ]),
  ...routes('GoogleAds', GoogleAdsController, [
    'listCustomers',
    'listCampaigns',
    'getCampaignMetrics',
    'getAdGroupInsights',
    'getKeywordPerformance',
    'getSearchTerms',
  ]),
  ...routes(
    'AdsGateway',
    AdsGatewayController,
    Object.getOwnPropertyNames(AdsGatewayController.prototype).filter(
      (name) =>
        name !== 'constructor' &&
        Reflect.hasMetadata(
          'path',
          (AdsGatewayController.prototype as unknown as Record<string, object>)[
            name
          ],
        ),
    ),
  ),
];

const WRITE_ROUTES: Route[] = [
  ...routes('MetaAds', MetaAdsController, [
    'createCampaign',
    'updateCampaign',
    'createAdSet',
    'updateAdSet',
    'createAd',
    'pauseAd',
    'deleteAd',
  ]),
  ...routes('AdsGateway', AdsGatewayWriteController, ['createCampaign']),
];

describe.each(READ_ROUTES)('%s API key scope', (_name, controller, handler) => {
  it.each([['ads:read'], ['analytics:read'], ['admin']])(
    'opens to a key with %s',
    async (scope) => {
      await expect(
        buildGuard(keyWithScopes([scope])).canActivate(
          routeContext(controller, handler, 'GET'),
        ),
      ).resolves.toBe(true);
    },
  );

  it('refuses a key without one of them', async () => {
    await expect(
      buildGuard(keyWithScopes(['posts:read', 'brands:read'])).canActivate(
        routeContext(controller, handler, 'GET'),
      ),
    ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
  });

  it('lets only ads:read lift the key role cap', () => {
    expect(Reflect.getMetadata(API_KEY_ROLE_GRANT_KEY, handler)).toBe(
      'ads:read',
    );
  });
});

describe.each(WRITE_ROUTES)(
  '%s stays closed to ads:read',
  (_name, ...route) => {
    const [controller, handler] = route;

    it('refuses the key and declares no role grant', async () => {
      await expect(
        buildGuard(keyWithScopes(['ads:read'])).canActivate(
          routeContext(controller, handler, 'POST'),
        ),
      ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
      expect(
        Reflect.getMetadata(API_KEY_ROLE_GRANT_KEY, handler),
      ).toBeUndefined();
    });
  },
);
