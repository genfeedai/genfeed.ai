import { readIsNeverPaid } from '@api/collections/credits/services/never-paid-state.util';
import { PublishingQuotaTierService } from '@api/collections/organization-settings/services/publishing-quota-tier.service';
import { OrganizationPaidAccessService } from '@api/common/subscriptions/organization-paid-access.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { hasOrganizationBilling } from '@genfeedai/config';
import type { LoggerService } from '@libs/logger/logger.service';
import type { ModuleRef } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@api/collections/credits/services/never-paid-state.util', () => ({
  readIsNeverPaid: vi.fn(),
}));

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  hasOrganizationBilling: vi.fn(),
}));

describe('PublishingQuotaTierService', () => {
  const isGated = { value: false, fails: false };
  const logger = { warn: vi.fn() } as unknown as LoggerService;
  const moduleRef = {
    get: (token: unknown) => {
      if (token === PrismaService) return {};
      if (token === OrganizationPaidAccessService) {
        return {
          isSubscriptionGatedFresh: async () => {
            if (isGated.fails) throw new Error('read failed');
            return isGated.value;
          },
        };
      }
      throw new Error('unknown provider');
    },
  } as unknown as ModuleRef;
  let service: PublishingQuotaTierService;

  beforeEach(() => {
    vi.mocked(hasOrganizationBilling).mockReturnValue(true);
    vi.mocked(readIsNeverPaid).mockResolvedValue(false);
    isGated.value = false;
    isGated.fails = false;
    service = new PublishingQuotaTierService(moduleRef, logger);
  });

  it('is unmetered without organization billing', async () => {
    vi.mocked(hasOrganizationBilling).mockReturnValue(false);
    expect(await service.resolve('org-1')).toBe('unmetered');
  });

  it('is trial for an organization that never paid', async () => {
    vi.mocked(readIsNeverPaid).mockResolvedValue(true);
    expect(await service.resolve('org-1')).toBe('trial');
  });

  it('is credits for an organization that paid or was comped but has no plan', async () => {
    isGated.value = true;
    expect(await service.resolve('org-1')).toBe('credits');
  });

  it('is plan for an organization on a paid plan', async () => {
    expect(await service.resolve('org-1')).toBe('plan');
  });

  it('answers credits, not unmetered, when a read fails', async () => {
    isGated.fails = true;
    expect(await service.resolve('org-1')).toBe('credits');
  });
});
