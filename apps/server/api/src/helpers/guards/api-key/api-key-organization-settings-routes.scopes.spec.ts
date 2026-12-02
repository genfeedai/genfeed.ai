import { OrganizationsSettingsController } from '@api/collections/organizations/controllers/organizations-settings.controller';
import {
  buildGuard,
  keyWithScopes,
  routeContext,
} from '@api/helpers/guards/api-key/api-key-route-scope.fixture';
import { UnauthorizedException } from '@nestjs/common';

const patchSettings = () =>
  routeContext(
    OrganizationsSettingsController,
    OrganizationsSettingsController.prototype.updateSettings,
    'PATCH',
  );

const saveByokKey = () =>
  routeContext(
    OrganizationsSettingsController,
    OrganizationsSettingsController.prototype.saveByokProviderKey,
    'PUT',
  );

describe('PATCH /organizations/:organizationId/settings API key scope', () => {
  it.each([[['organization-settings:write']], [['admin']]])(
    'allows a key with %j',
    async (scopes) => {
      await expect(
        buildGuard(keyWithScopes(scopes)).canActivate(patchSettings()),
      ).resolves.toBe(true);
    },
  );

  it.each([
    [['brand-settings:write', 'brand-kit:write', 'brands:write']],
    [['posts:draft', 'posts:schedule', 'analytics:read']],
    [['organization-settings:read']],
  ])('refuses a key with only %j', async (scopes) => {
    await expect(
      buildGuard(keyWithScopes(scopes)).canActivate(patchSettings()),
    ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
  });
});

describe('PUT /organizations/:organizationId/settings/byok/:provider API key scope', () => {
  it('stays closed to the organization settings scope: provider keys are never changed over MCP', async () => {
    await expect(
      buildGuard(keyWithScopes(['organization-settings:write'])).canActivate(
        saveByokKey(),
      ),
    ).rejects.toThrow(new UnauthorizedException('Insufficient permissions'));
  });
});
