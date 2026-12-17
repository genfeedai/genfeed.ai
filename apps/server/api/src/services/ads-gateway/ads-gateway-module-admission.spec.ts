import { OrganizationModuleGuard } from '@api/common/organization-modules/organization-module.guard';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AdsGatewayController } from '@api/services/ads-gateway/ads-gateway.controller';
import { AdsGatewayWriteController } from '@api/services/ads-gateway/ads-gateway-write.controller';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  hasOrganizationBilling: () => true,
}));

/** A cloud organization without a subscription. */
function createGuard(flags: Record<string, boolean>): OrganizationModuleGuard {
  const access = new OrganizationModuleAccessService(
    {
      organization: {
        findFirst: async () => ({
          id: 'org-1',
          settings: { id: 'settings-1' },
        }),
      },
    } as never,
    { isSubscriptionGatedFresh: async () => true } as never,
    {
      getFeatureSettingsState: async () => ({
        isResolved: true,
        settings: { flags },
      }),
    } as never,
  );
  return new OrganizationModuleGuard(new Reflector(), access);
}

function createContext(
  controller: object,
  handler: object,
  method: string,
  requestOrganizationId = 'org-1',
): ExecutionContext {
  return {
    getClass: () => controller,
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => ({
        method,
        user: { id: 'user-1', organizationId: 'org-1' },
        context: { organizationId: requestOrganizationId },
      }),
    }),
  } as unknown as ExecutionContext;
}

const ROUTES = [
  {
    controller: AdsGatewayController,
    handler: AdsGatewayController.prototype.listCampaigns,
    method: 'GET',
    name: 'reading campaigns',
  },
  {
    controller: AdsGatewayWriteController,
    handler: AdsGatewayWriteController.prototype.updateCampaign,
    method: 'PUT',
    name: 'editing a campaign',
  },
] as const;

describe('Ads Gateway module admission', () => {
  it.each(ROUTES)(
    'allows $name without a subscription while Discovery is switched off',
    async ({ controller, handler, method }) => {
      const guard = createGuard({ ads: true, discovery: false });

      await expect(
        guard.canActivate(createContext(controller, handler, method)),
      ).resolves.toBe(true);
    },
  );

  it.each(ROUTES)(
    'answers $name with 404 while Ads is switched off',
    async ({ controller, handler, method }) => {
      const guard = createGuard({ ads: false, discovery: true });

      await expect(
        guard.canActivate(createContext(controller, handler, method)),
      ).rejects.toBeInstanceOf(NotFoundException);
    },
  );

  it.each(ROUTES)(
    'still refuses $name from another organization context',
    async ({ controller, handler, method }) => {
      const guard = createGuard({ ads: true });

      await expect(
        guard.canActivate(createContext(controller, handler, method, 'org-2')),
      ).rejects.toMatchObject({ status: 403 });
    },
  );
});
