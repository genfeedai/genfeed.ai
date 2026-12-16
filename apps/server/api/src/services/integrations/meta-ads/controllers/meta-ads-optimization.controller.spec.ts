import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((val: string) => `decrypted:${val}`) },
}));

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AdOptimizationAuditLogsService } from '@api/collections/ad-optimization-audit-logs/services/ad-optimization-audit-logs.service';
import { AdOptimizationConfigsService } from '@api/collections/ad-optimization-configs/services/ad-optimization-configs.service';
import { AdOptimizationRecommendationsService } from '@api/collections/ad-optimization-recommendations/services/ad-optimization-recommendations.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { MetaAdsOptimizationController } from '@api/services/integrations/meta-ads/controllers/meta-ads-optimization.controller';
import { MetaAdsService } from '@api/services/integrations/meta-ads/services/meta-ads.service';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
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
