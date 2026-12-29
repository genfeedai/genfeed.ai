import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { PlatformSettingsController } from '@api/endpoints/admin/platform-settings/platform-settings.controller';
import { TenantContextInterceptor } from '@api/helpers/interceptors/tenant-context/tenant-context.interceptor';
import { testId } from '@helpers/testing/test-id.helper';
import { getTenantContext } from '@libs/prisma/tenant-context';
import type { ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { defer, firstValueFrom, of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = { originalUrl: '/admin/platform-settings' } as Request;
const operator = { organizationId: 'org-own' } as User;

function attributesOf(document: unknown): Record<string, unknown> {
  const data = Reflect.get(document as object, 'data') as {
    attributes: Record<string, unknown>;
  };
  return data.attributes;
}

describe('PlatformSettingsController', () => {
  const row = {
    id: 'platform-settings',
    isEmailVerificationRequired: true,
    key: 'platform',
  };
  let platformSettingsService: {
    getSingleton: ReturnType<typeof vi.fn>;
    updateSingleton: ReturnType<typeof vi.fn>;
  };
  let notificationsService: {
    isEmailDeliveryConfigured: ReturnType<typeof vi.fn>;
  };
  let brandVisionModels: { list: ReturnType<typeof vi.fn> };
  let xMentionAccounts: { list: ReturnType<typeof vi.fn> };
  let controller: PlatformSettingsController;

  beforeEach(() => {
    platformSettingsService = {
      getSingleton: vi.fn().mockResolvedValue(row),
      updateSingleton: vi.fn().mockResolvedValue(row),
    };
    notificationsService = { isEmailDeliveryConfigured: vi.fn() };
    brandVisionModels = { list: vi.fn() };
    xMentionAccounts = { list: vi.fn() };
    controller = new PlatformSettingsController(
      platformSettingsService as never,
      { error: vi.fn() } as never,
      notificationsService as never,
      brandVisionModels as never,
      xMentionAccounts as never,
    );
  });

  it('marks email delivery as configured when the notifications service has a mailer', async () => {
    notificationsService.isEmailDeliveryConfigured.mockResolvedValue(true);

    const attributes = attributesOf(await controller.get(request));

    expect(attributes.isEmailDeliveryConfigured).toBe(true);
    expect(attributes.isEmailVerificationRequired).toBe(true);
  });

  it('marks email delivery as unavailable without a mailer, keeping the stored switch', async () => {
    notificationsService.isEmailDeliveryConfigured.mockResolvedValue(false);

    const attributes = attributesOf(await controller.get(request));

    expect(attributes.isEmailDeliveryConfigured).toBe(false);
    expect(attributes.isEmailVerificationRequired).toBe(true);
  });

  it('reports the same fact after an update', async () => {
    notificationsService.isEmailDeliveryConfigured.mockResolvedValue(false);

    const attributes = attributesOf(
      await controller.update(
        request,
        { isEmailVerificationRequired: true },
        operator,
      ),
    );

    expect(attributes.isEmailDeliveryConfigured).toBe(false);
  });

  it('serves the catalog models an operator can pick, with their price', async () => {
    const option = {
      externalId: 'acme/florence:abc123',
      key: 'acme/florence',
      label: 'Florence',
      pricingType: 'per-second',
      providerCostUsd: 0.000975,
    };
    brandVisionModels.list.mockResolvedValue({
      detect: [],
      id: 'brand-vision-models',
      ocr: [option],
    });

    const attributes = attributesOf(
      await controller.getBrandVisionModels(request),
    );

    expect(attributes).toEqual({ detect: [], ocr: [option] });
  });

  it("serves the X accounts of the operator's own organization", async () => {
    const account = { credentialId: 'credential-x', label: '@acme' };
    xMentionAccounts.list.mockImplementation(
      async (organizationId: string) => ({
        accounts: organizationId === 'org-own' ? [account] : [],
        id: 'x-mention-accounts',
      }),
    );

    const attributes = attributesOf(
      await controller.getXMentionAccounts(request, operator),
    );

    expect(attributes).toEqual({ accounts: [account] });
  });

  describe('reading X accounts while naming an organization', () => {
    const ownOrganizationId = testId('org');

    const tenantOf = async (organizationId: string) =>
      firstValueFrom(
        new TenantContextInterceptor().intercept(
          {
            getHandler: () =>
              PlatformSettingsController.prototype.getXMentionAccounts,
            switchToHttp: () => ({
              getRequest: () => ({
                method: 'GET',
                query: { organizationId },
                user: { isSuperAdmin: true, organizationId: ownOrganizationId },
              }),
            }),
          } as unknown as ExecutionContext,
          { handle: () => defer(() => of(getTenantContext()?.organizationId)) },
        ),
      );

    it('serves the organization the operator is signed in to', async () => {
      await expect(tenantOf(ownOrganizationId)).resolves.toBe(
        ownOrganizationId,
      );
    });

    it('refuses another organization, even for a super admin', async () => {
      await expect(tenantOf(testId('org', 2))).rejects.toMatchObject({
        status: 403,
      });
    });
  });
});
