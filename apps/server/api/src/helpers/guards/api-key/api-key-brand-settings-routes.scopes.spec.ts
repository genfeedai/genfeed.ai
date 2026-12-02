import { BrandSettingsController } from '@api/collections/brands/controllers/brand-settings.controller';
import {
  buildGuard,
  keyWithScopes,
  routeContext,
} from '@api/helpers/guards/api-key/api-key-route-scope.fixture';
import { UnauthorizedException } from '@nestjs/common';

const ROUTES = [
  ['PATCH /brands/:id/settings', BrandSettingsController.prototype.update],
  ['DELETE /brands/:id/settings', BrandSettingsController.prototype.remove],
] as const;

describe.each(ROUTES)('%s API key scope', (route, handler) => {
  const method = route.split(' ')[0];

  it.each([['brand-settings:write'], ['brands:write'], ['admin']])(
    'allows a key with %s',
    async (scope) => {
      await expect(
        buildGuard(keyWithScopes([scope])).canActivate(
          routeContext(BrandSettingsController, handler, method),
        ),
      ).resolves.toBe(true);
    },
  );

  it.each([
    [['brand-kit:write', 'organization-settings:write']],
    [['posts:draft', 'images:create', 'brands:read']],
  ])('refuses a key with only %j', async (scopes) => {
    await expect(
      buildGuard(keyWithScopes(scopes)).canActivate(
        routeContext(BrandSettingsController, handler, method),
      ),
    ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
  });
});
