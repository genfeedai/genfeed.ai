import { BrandContentAgentsController } from '@api/collections/agent-strategies/controllers/brand-content-agents.controller';
import { BrandSettingsController } from '@api/collections/brands/controllers/brand-settings.controller';
import {
  buildGuard,
  keyWithScopes,
  routeContext,
} from '@api/helpers/guards/api-key/api-key-route-scope.fixture';
import { UnauthorizedException } from '@nestjs/common';

const ROUTES = [
  [
    'PATCH /brands/:id/settings',
    BrandSettingsController,
    BrandSettingsController.prototype.update,
  ],
  [
    'DELETE /brands/:id/settings',
    BrandSettingsController,
    BrandSettingsController.prototype.remove,
  ],
  [
    'GET /brands/:brandId/content-agents',
    BrandContentAgentsController,
    BrandContentAgentsController.prototype.list,
  ],
  [
    'PATCH /brands/:brandId/content-agents/:agentId/daily-video-plan',
    BrandContentAgentsController,
    BrandContentAgentsController.prototype.updateDailyVideoPlan,
  ],
  [
    'POST /brands/:brandId/content-agents/:agentId/pause',
    BrandContentAgentsController,
    BrandContentAgentsController.prototype.pause,
  ],
] as const;

describe.each(ROUTES)('%s API key scope', (route, controller, handler) => {
  const method = route.split(' ')[0];

  it.each([['brand-settings:write'], ['admin']])(
    'allows a key with %s',
    async (scope) => {
      await expect(
        buildGuard(keyWithScopes([scope])).canActivate(
          routeContext(controller, handler, method),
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
        routeContext(controller, handler, method),
      ),
    ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
  });
});

it.each([
  ['changes brand settings', ROUTES[0], true],
  ['never raises what a content agent spends', ROUTES[3], false],
] as const)('brands:write %s', async (_name, route, isAllowed) => {
  const [path, controller, handler] = route;
  const isAccepted = await buildGuard(keyWithScopes(['brands:write']))
    .canActivate(routeContext(controller, handler, path.split(' ')[0]))
    .catch(() => false);

  expect(isAccepted).toBe(isAllowed);
});
