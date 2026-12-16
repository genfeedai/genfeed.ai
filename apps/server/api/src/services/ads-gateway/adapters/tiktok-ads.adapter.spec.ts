import { TikTokAdsAdapter } from '@api/services/ads-gateway/adapters/tiktok-ads.adapter';
import { TikTokAdsService } from '@api/services/integrations/tiktok-ads/services/tiktok-ads.service';
import type { AdsAdapterContext } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';

describe('TikTokAdsAdapter', () => {
  let adapter: TikTokAdsAdapter;
  let tiktokAdsService: {
    createAd: ReturnType<typeof vi.fn>;
    createAdGroup: ReturnType<typeof vi.fn>;
    createCampaign: ReturnType<typeof vi.fn>;
    pauseCampaign: ReturnType<typeof vi.fn>;
    updateCampaign: ReturnType<typeof vi.fn>;
  };
  let loggerService: {
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
  };

  const mockCtx: AdsAdapterContext = {
    accessToken: 'tk-token',
    adAccountId: 'acct-123',
    credentialId: 'credential-1',
    organizationId: 'org-1',
  };

  beforeEach(async () => {
    tiktokAdsService = {
      createAd: vi.fn(),
      createAdGroup: vi.fn(),
      createCampaign: vi.fn(),
      pauseCampaign: vi.fn(),
      updateCampaign: vi.fn(),
    };
    loggerService = { error: vi.fn(), log: vi.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TikTokAdsAdapter,
        { provide: TikTokAdsService, useValue: tiktokAdsService },
        { provide: LoggerService, useValue: loggerService },
      ],
    }).compile();

    adapter = module.get(TikTokAdsAdapter);
  });

  it('should be defined with platform=tiktok', () => {
    expect(adapter).toBeDefined();
    expect(adapter.platform).toBe('tiktok');
  });

  describe('createCampaign', () => {
    it('should create a campaign with TikTok’s paused status and return unified format', async () => {
      tiktokAdsService.createCampaign.mockResolvedValue('new-cmp-id');

      const result = await adapter.createCampaign(mockCtx, {
        dailyBudget: 50,
        name: 'New Campaign',
        objective: 'TRAFFIC',
        status: 'PAUSED',
      });

      expect(result.id).toBe('new-cmp-id');
      expect(result.name).toBe('New Campaign');
      expect(result.platform).toBe('tiktok');
      // TikTok's paused operation status is DISABLE, sent explicitly.
      expect(result.status).toBe('DISABLE');
      expect(tiktokAdsService.createCampaign).toHaveBeenCalledWith(
        'tk-token',
        'acct-123',
        expect.objectContaining({
          budget: 50,
          budgetMode: 'BUDGET_MODE_DAY',
          status: 'DISABLE',
        }),
      );
    });

    it('should send the paused status even when the caller omits one', async () => {
      tiktokAdsService.createCampaign.mockResolvedValue('new-cmp-id');

      await adapter.createCampaign(mockCtx, {
        name: 'New Campaign',
        objective: 'TRAFFIC',
      });

      expect(tiktokAdsService.createCampaign).toHaveBeenCalledWith(
        'tk-token',
        'acct-123',
        expect.objectContaining({ status: 'DISABLE' }),
      );
    });

    it.each(['ENABLE', 'ACTIVE', 'paused', 'DISABLE', ''])(
      'should reject creation with status "%s" without calling the provider',
      async (status) => {
        await expect(
          adapter.createCampaign(mockCtx, {
            name: 'Activating Campaign',
            objective: 'TRAFFIC',
            status,
          }),
        ).rejects.toBeInstanceOf(BadRequestException);

        expect(tiktokAdsService.createCampaign).not.toHaveBeenCalled();
      },
    );
  });

  describe('updateCampaign', () => {
    it('refuses a daily and a lifetime budget together', async () => {
      await expect(
        adapter.updateCampaign(mockCtx, 'cmp-1', {
          dailyBudget: 20,
          lifetimeBudget: 300,
        }),
      ).rejects.toThrow('either a daily or a lifetime budget');
      expect(tiktokAdsService.updateCampaign).not.toHaveBeenCalled();
    });

    it('should leave an omitted status omitted', async () => {
      tiktokAdsService.updateCampaign.mockResolvedValue(undefined);

      await adapter.updateCampaign(mockCtx, 'cmp-1', { name: 'Renamed' });

      expect(tiktokAdsService.updateCampaign).toHaveBeenCalledWith(
        'tk-token',
        'acct-123',
        'cmp-1',
        expect.objectContaining({ status: undefined }),
      );
    });

    it.each(['ENABLE', 'ACTIVE', 'paused'])(
      'should reject an update with status "%s" without calling the provider',
      async (status) => {
        await expect(
          adapter.updateCampaign(mockCtx, 'cmp-1', { status }),
        ).rejects.toBeInstanceOf(BadRequestException);

        expect(tiktokAdsService.updateCampaign).not.toHaveBeenCalled();
      },
    );
  });
});
