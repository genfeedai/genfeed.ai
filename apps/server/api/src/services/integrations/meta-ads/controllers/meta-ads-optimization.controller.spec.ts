import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((val: string) => `decrypted:${val}`) },
}));

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AdOptimizationAuditLogsService } from '@api/collections/ad-optimization-audit-logs/services/ad-optimization-audit-logs.service';
import { AdOptimizationConfigsService } from '@api/collections/ad-optimization-configs/services/ad-optimization-configs.service';
import { AdOptimizationRecommendationsService } from '@api/collections/ad-optimization-recommendations/services/ad-optimization-recommendations.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { MetaAdsOptimizationController } from '@api/services/integrations/meta-ads/controllers/meta-ads-optimization.controller';
import { MetaAdsService } from '@api/services/integrations/meta-ads/services/meta-ads.service';
import { MemberRole } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { Test } from '@nestjs/testing';

describe('MetaAdsOptimizationController executeRecommendation', () => {
  const connectedBrandId = testId('brand');
  const otherBrandId = testId('brand', 2);
  const recommendationId = testId('recommendation');
  const user = { organizationId: testId('org'), userId: testId('user') };

  let controller: MetaAdsOptimizationController;
  // What Meta and the database hold; the stand-ins below read and change these.
  let campaigns: Record<string, string>;
  let recommendation: Record<string, string>;
  const metaAdsService = {
    pauseCampaign: async (accessToken: string, campaignId: string) => {
      if (accessToken !== 'decrypted:encrypted_fb_token') {
        throw new Error('Meta refused the access token');
      }
      campaigns[campaignId] = 'PAUSED';
    },
  };
  const recommendationsService = {
    findById: async () => recommendation,
    markExecuted: async () => {
      recommendation.status = 'executed';
    },
  };

  beforeEach(async () => {
    campaigns = { campaign_1: 'ACTIVE', campaign_2: 'ACTIVE' };
    recommendation = {
      entityId: 'campaign_1',
      entityType: 'campaign',
      recommendationType: 'pause',
      status: 'approved',
    };

    const module = await Test.createTestingModule({
      providers: [
        MetaAdsOptimizationController,
        { provide: AdOptimizationAuditLogsService, useValue: {} },
        { provide: AdOptimizationConfigsService, useValue: {} },
        {
          provide: AdOptimizationRecommendationsService,
          useValue: recommendationsService,
        },
        {
          provide: CredentialsService,
          useValue: {
            // The only Facebook connection belongs to `connectedBrandId`.
            findOne: vi.fn(async (where: { brandId?: { in: string[] } }) =>
              where.brandId && !where.brandId.in.includes(connectedBrandId)
                ? null
                : { accessToken: 'encrypted_fb_token' },
            ),
            findOneSelect: delegateFindOneSelect(),
          },
        },
        { provide: LoggerService, useValue: { error: vi.fn(), log: vi.fn() } },
        { provide: MetaAdsService, useValue: metaAdsService },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(MetaAdsOptimizationController);
  });

  it.each([
    ['without a brand limit', undefined],
    ['limited to the connected brand', [connectedBrandId]],
  ])('pauses the campaign for a caller %s', async (_label, allowedBrandIds) => {
    await expect(
      controller.executeRecommendation(
        { ...user, allowedBrandIds } as unknown as User,
        recommendationId,
      ),
    ).resolves.toEqual({ success: true });

    expect(campaigns).toEqual({ campaign_1: 'PAUSED', campaign_2: 'ACTIVE' });
    expect(recommendation.status).toBe('executed');
  });

  it('changes nothing for a caller limited to another brand', async () => {
    await expect(
      controller.executeRecommendation(
        { ...user, allowedBrandIds: [otherBrandId] } as unknown as User,
        recommendationId,
      ),
    ).rejects.toThrow(NotFoundException);

    expect(campaigns).toEqual({ campaign_1: 'ACTIVE', campaign_2: 'ACTIVE' });
    expect(recommendation.status).toBe('approved');
  });
});

describe('MetaAdsOptimizationController reads', () => {
  const organizationId = testId('org');
  const saved = {
    findByOrganization: async (id: string) => ({ savedFor: id }),
  };

  /** Answers a read the way the route does: the real guard, then the handler. */
  async function read(
    method: 'getConfig' | 'listAuditLogs' | 'listRecommendations',
    member: { brands: { id: string }[]; role: MemberRole },
    key?: { allowedBrandIds: string[] },
  ) {
    const prisma = asPrismaService({
      member: {
        findFirst: vi.fn().mockResolvedValue({
          brands: member.brands,
          role: { key: member.role },
        }),
      },
    });
    const request = {
      params: {},
      user: { organizationId, userId: testId('user'), ...key },
    };
    const controller = new MetaAdsOptimizationController(
      createMockLogger(),
      saved as unknown as AdOptimizationRecommendationsService,
      saved as unknown as AdOptimizationConfigsService,
      saved as unknown as AdOptimizationAuditLogsService,
      {} as MetaAdsService,
      {} as CredentialsService,
    );
    await new AssignedBrandsGuard(
      new Reflector(),
      new BrandAccessService(prisma),
      prisma,
    ).canActivate(
      new ExecutionContextHost(
        [request, {}],
        MetaAdsOptimizationController,
        controller[method],
      ),
    );
    return await controller[method](request.user as unknown as User);
  }

  const brands = [{ id: testId('brand') }];

  it.each(['listRecommendations', 'getConfig', 'listAuditLogs'] as const)(
    '%s answers an owner or admin and refuses anybody limited to some brands',
    async (method) => {
      for (const role of [MemberRole.OWNER, MemberRole.ADMIN]) {
        await expect(read(method, { brands: [], role })).resolves.toEqual({
          savedFor: organizationId,
        });
      }

      const limited = 'Ad optimization covers the whole organization';
      await expect(
        read(method, { brands, role: MemberRole.ANALYTICS }),
      ).rejects.toThrow(limited);
      await expect(
        read(
          method,
          { brands: [], role: MemberRole.OWNER },
          { allowedBrandIds: [brands[0].id] },
        ),
      ).rejects.toThrow(limited);
      await expect(
        read(method, { brands: [], role: MemberRole.ANALYTICS }),
      ).rejects.toThrow('No brand is assigned to you');
    },
  );
});
