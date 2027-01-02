import { GoogleAdsAdapter } from '@api/services/ads-gateway/adapters/google-ads.adapter';
import type { GoogleAdsCreateAdGroupInput } from '@api/services/integrations/google-ads/interfaces/google-ads.interface';
import { GoogleAdsService } from '@api/services/integrations/google-ads/services/google-ads.service';
import type { GoogleAdsAccountsService } from '@api/services/integrations/google-ads/services/google-ads-accounts.service';
import {
  type AdsAdapterContext,
  AdsPlatform,
} from '@genfeedai/contracts/interfaces';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import { BadRequestException } from '@nestjs/common';

describe('GoogleAdsAdapter', () => {
  let adapter: GoogleAdsAdapter;
  let googleAdsService: {
    createAdGroup: ReturnType<typeof vi.fn>;
    createResponsiveSearchAd: ReturnType<typeof vi.fn>;
    getAdGroupInsights: ReturnType<typeof vi.fn>;
    getAdInsights: ReturnType<typeof vi.fn>;
    getCampaign: ReturnType<typeof vi.fn>;
    getCampaignMetrics: ReturnType<typeof vi.fn>;
    listAdGroups: ReturnType<typeof vi.fn>;
    listAds: ReturnType<typeof vi.fn>;
    listCampaigns: ReturnType<typeof vi.fn>;
    pauseCampaign: ReturnType<typeof vi.fn>;
    updateCampaign: ReturnType<typeof vi.fn>;
  };
  let googleAdsAccountsService: {
    listSelectable: ReturnType<typeof vi.fn>;
  };
  let logger: MockLogger;

  const ctx: AdsAdapterContext = {
    accessToken: 'token',
    adAccountId: '1234567890',
    credentialId: 'credential-1',
    loginCustomerId: '1112223334',
    organizationId: 'org-1',
  };

  beforeEach(() => {
    googleAdsService = {
      createAdGroup: vi.fn(),
      createResponsiveSearchAd: vi.fn(),
      getAdGroupInsights: vi.fn(),
      getAdInsights: vi.fn(),
      getCampaign: vi.fn(),
      getCampaignMetrics: vi.fn(),
      listAdGroups: vi.fn(),
      listAds: vi.fn(),
      listCampaigns: vi.fn(),
      pauseCampaign: vi.fn(),
      updateCampaign: vi.fn(),
    };

    googleAdsAccountsService = {
      listSelectable: vi.fn().mockResolvedValue([]),
    };
    logger = createMockLogger();

    adapter = new GoogleAdsAdapter(
      googleAdsService as unknown as GoogleAdsService,
      googleAdsAccountsService as unknown as GoogleAdsAccountsService,
      logger,
    );
  });

  it('lists direct and manager-linked client accounts with loginCustomerId and timezone', async () => {
    googleAdsAccountsService.listSelectable.mockResolvedValue([
      {
        currencyCode: 'USD',
        id: '1111111111',
        name: 'Direct Shop',
        timeZone: 'America/New_York',
      },
      {
        currencyCode: 'EUR',
        id: '3333333333',
        managerId: '2222222222',
        managerName: 'Agency MCC',
        name: 'Client EU',
        timeZone: 'Europe/Paris',
      },
    ]);

    await expect(
      adapter.getAdAccounts({ ...ctx, adAccountId: '' }),
    ).resolves.toEqual([
      {
        currency: 'USD',
        id: '1111111111',
        name: 'Direct Shop',
        platform: AdsPlatform.GOOGLE,
        status: 'ACTIVE',
        timezone: 'America/New_York',
      },
      {
        currency: 'EUR',
        id: '3333333333',
        loginCustomerId: '2222222222',
        name: 'Client EU',
        platform: AdsPlatform.GOOGLE,
        status: 'ACTIVE',
        timezone: 'Europe/Paris',
      },
    ]);
  });

  it('throws descriptive error for createCampaign', async () => {
    await expect(
      adapter.createCampaign(ctx, {
        name: 'Brand Search',
        objective: 'SEARCH',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      adapter.createCampaign(ctx, {
        name: 'Brand Search',
        objective: 'SEARCH',
      }),
    ).rejects.toThrow('does not support this unified createCampaign operation');

    expect(logger.warn).toHaveBeenCalled();
  });

  it('updates campaign and returns mapped campaign', async () => {
    googleAdsService.getCampaign.mockResolvedValue({
      advertisingChannelType: 'SEARCH',
      budgetAmountMicros: '35000000',
      id: '987',
      name: 'Updated Campaign',
      status: 'ENABLED',
    });

    const result = await adapter.updateCampaign(ctx, '987', {
      dailyBudget: 35,
      name: 'Updated Campaign',
    });

    // An omitted status stays omitted, so a rename cannot flip serving state.
    expect(googleAdsService.updateCampaign).toHaveBeenCalledWith(
      'token',
      '1234567890',
      '987',
      {
        dailyBudget: 35,
        name: 'Updated Campaign',
        status: undefined,
      },
      '1112223334',
    );
    expect(result).toEqual(
      expect.objectContaining({
        dailyBudget: 35,
        id: '987',
        name: 'Updated Campaign',
        objective: 'SEARCH',
        platform: AdsPlatform.GOOGLE,
        status: 'ENABLED',
      }),
    );
  });

  it.each(['ENABLED', 'ACTIVE', 'active', 'paused', 'REMOVED', ''])(
    'rejects an update with status "%s" without calling the provider',
    async (status) => {
      await expect(
        adapter.updateCampaign(ctx, '987', { status }),
      ).rejects.toThrow(BadRequestException);

      expect(googleAdsService.updateCampaign).not.toHaveBeenCalled();
    },
  );

  it('passes an explicit PAUSED status through to the provider', async () => {
    googleAdsService.getCampaign.mockResolvedValue({
      advertisingChannelType: 'SEARCH',
      budgetAmountMicros: '35000000',
      id: '987',
      name: 'Paused Campaign',
      status: 'PAUSED',
    });

    await adapter.updateCampaign(ctx, '987', { status: 'PAUSED' });

    expect(googleAdsService.updateCampaign).toHaveBeenCalledWith(
      'token',
      '1234567890',
      '987',
      expect.objectContaining({ status: 'PAUSED' }),
      '1112223334',
    );
  });

  it('lists ad sets from ad groups', async () => {
    googleAdsService.listAdGroups.mockResolvedValue([
      {
        campaignId: '200',
        cpcBidMicros: '1200000',
        id: '100',
        name: 'Ad Group A',
        status: 'PAUSED',
      },
    ]);

    const result = await adapter.listAdSets(ctx, '200');

    expect(googleAdsService.listAdGroups).toHaveBeenCalledWith(
      'token',
      '1234567890',
      '200',
      '1112223334',
    );
    expect(result).toEqual([
      {
        campaignId: '200',
        id: '100',
        maxCpcBid: 1.2,
        name: 'Ad Group A',
        platform: AdsPlatform.GOOGLE,
        status: 'PAUSED',
      },
    ]);
  });

  describe('creating an ad group', () => {
    const input = {
      campaignId: '200',
      name: 'New Ad Group',
      targeting: { countries: ['US'] },
    };
    let createdAdGroups: GoogleAdsCreateAdGroupInput[];

    beforeEach(() => {
      createdAdGroups = [];
      googleAdsService.createAdGroup.mockImplementation(
        async (
          _accessToken: string,
          _customerId: string,
          adGroup: GoogleAdsCreateAdGroupInput,
        ) => {
          createdAdGroups.push(adGroup);
          return {
            campaignId: adGroup.campaignId,
            cpcBidMicros: adGroup.cpcBidMicros?.toString(),
            id: '301',
            name: adGroup.name,
            status: 'PAUSED',
          };
        },
      );
    });

    it('sends the bid as a bid and reads it back as one', async () => {
      const result = await adapter.createAdSet(ctx, {
        ...input,
        maxCpcBid: 2.5,
      });

      expect(createdAdGroups).toEqual([
        { campaignId: '200', cpcBidMicros: 2_500_000, name: 'New Ad Group' },
      ]);
      expect(result).toMatchObject({
        id: '301',
        maxCpcBid: 2.5,
        status: 'PAUSED',
      });
      expect(result.dailyBudget).toBeUndefined();
    });

    it('sets no bid and no budget when none is given', async () => {
      const result = await adapter.createAdSet(ctx, input);

      expect(createdAdGroups).toEqual([
        { campaignId: '200', cpcBidMicros: undefined, name: 'New Ad Group' },
      ]);
      expect(result.maxCpcBid).toBeUndefined();
      expect(result.dailyBudget).toBeUndefined();
    });

    it.each([{ dailyBudget: 50 }, { lifetimeBudget: 50 }, { dailyBudget: 0 }])(
      'refuses the budget %o and creates nothing',
      async (budget) => {
        await expect(
          adapter.createAdSet(ctx, { ...input, ...budget }),
        ).rejects.toThrow(
          'Google ad groups have no budget. Set the budget on the campaign.',
        );

        expect(createdAdGroups).toEqual([]);
      },
    );
  });

  it('lists ads from ad groups ads', async () => {
    googleAdsService.listAds.mockResolvedValue([
      {
        adGroupId: 'ag-1',
        descriptions: ['Desc 1'],
        finalUrls: ['https://example.com'],
        headlines: ['Headline 1'],
        id: 'ad-1',
        name: 'Ad One',
        status: 'PAUSED',
      },
    ]);

    const result = await adapter.listAds(ctx, 'ag-1');

    expect(googleAdsService.listAds).toHaveBeenCalledWith(
      'token',
      '1234567890',
      'ag-1',
      '1112223334',
    );
    expect(result).toEqual([
      {
        adSetId: 'ag-1',
        creative: {
          body: 'Desc 1',
          imageUrl: undefined,
          linkUrl: 'https://example.com',
          title: 'Headline 1',
          videoId: undefined,
        },
        id: 'ad-1',
        name: 'Ad One',
        platform: AdsPlatform.GOOGLE,
        status: 'PAUSED',
      },
    ]);
  });

  it('maps YouTube video ads to a thumbnail and video id', async () => {
    googleAdsService.listAds.mockResolvedValue([
      {
        adGroupId: 'ag-2',
        advertisingChannelType: 'VIDEO',
        headlines: ['Launch cut'],
        id: 'ad-yt',
        name: 'YouTube in-feed',
        status: 'ENABLED',
        youtubeVideoId: 'vid-1',
      },
    ]);

    const result = await adapter.listAds(ctx);

    expect(result[0]?.creative).toEqual({
      body: undefined,
      imageUrl: 'https://img.youtube.com/vi/vid-1/hqdefault.jpg',
      linkUrl: undefined,
      thumbnailUrl: 'https://img.youtube.com/vi/vid-1/hqdefault.jpg',
      title: 'Launch cut',
      videoId: 'vid-1',
    });
  });

  it('creates ad as responsive search ad', async () => {
    googleAdsService.createResponsiveSearchAd.mockResolvedValue({
      adGroupId: 'ag-1',
      descriptions: ['Body A'],
      finalUrls: ['https://example.com'],
      headlines: ['Headline A'],
      id: 'ad-2',
      name: 'Ad Two',
      status: 'PAUSED',
    });

    const result = await adapter.createAd(ctx, {
      adSetId: 'ag-1',
      creative: {
        body: 'Body A',
        linkUrl: 'https://example.com',
        title: 'Headline A',
      },
      name: 'Ad Two',
    });

    expect(googleAdsService.createResponsiveSearchAd).toHaveBeenCalledWith(
      'token',
      '1234567890',
      {
        adGroupId: 'ag-1',
        descriptions: ['Body A'],
        finalUrl: 'https://example.com',
        headlines: ['Headline A'],
        name: 'Ad Two',
      },
      '1112223334',
    );
    expect(result).toEqual({
      adSetId: 'ag-1',
      creative: {
        body: 'Body A',
        linkUrl: 'https://example.com',
        title: 'Headline A',
      },
      id: 'ad-2',
      name: 'Ad Two',
      platform: AdsPlatform.GOOGLE,
      status: 'PAUSED',
    });
  });

  it('maps ad group insights and derives cpm from spend over impressions', async () => {
    googleAdsService.getAdGroupInsights.mockResolvedValue([
      {
        adGroupId: '100',
        adGroupName: 'Ad Group A',
        averageCpc: 500000,
        campaignName: 'Campaign One',
        clicks: 20,
        conversions: 4,
        conversionsValue: 30,
        costMicros: 10000000,
        ctr: 0.02,
        impressions: 1000,
      },
    ]);

    const result = await adapter.getAdSetInsights(ctx, '100', {
      timeRange: { since: '2026-03-01', until: '2026-03-07' },
    });

    expect(googleAdsService.getAdGroupInsights).toHaveBeenCalledWith(
      'token',
      '1234567890',
      '100',
      { dateRange: { endDate: '2026-03-07', startDate: '2026-03-01' } },
      '1112223334',
    );
    expect(result).toEqual({
      clicks: 20,
      conversions: 4,
      cpa: 2.5,
      cpc: 0.5,
      // 10 spend over 1000 impressions × 1000 = 10.
      cpm: 10,
      ctr: 2,
      dateStart: '2026-03-01',
      dateStop: '2026-03-07',
      impressions: 1000,
      platform: AdsPlatform.GOOGLE,
      revenue: 30,
      roas: 3,
      spend: 10,
    });
  });

  it('maps ad insights and returns empty insights when the report has no rows', async () => {
    googleAdsService.getAdInsights.mockResolvedValue([
      {
        adGroupName: 'Ad Group A',
        adId: 'ad-1',
        adName: 'Ad One',
        averageCpc: 250000,
        campaignName: 'Campaign One',
        clicks: 8,
        conversions: 0,
        conversionsValue: 0,
        costMicros: 2000000,
        ctr: 0.016,
        impressions: 500,
      },
    ]);

    const result = await adapter.getAdInsights(ctx, 'ad-1');

    expect(googleAdsService.getAdInsights).toHaveBeenCalledWith(
      'token',
      '1234567890',
      'ad-1',
      undefined,
      '1112223334',
    );
    expect(result).toEqual(
      expect.objectContaining({
        clicks: 8,
        // No conversions means no meaningful cost-per-acquisition.
        cpa: undefined,
        cpc: 0.25,
        cpm: 4,
        dateStart: '',
        dateStop: '',
        impressions: 500,
        platform: AdsPlatform.GOOGLE,
        spend: 2,
      }),
    );

    googleAdsService.getAdInsights.mockResolvedValue([]);

    expect(await adapter.getAdInsights(ctx, 'ad-1')).toEqual(
      expect.objectContaining({ clicks: 0, impressions: 0, spend: 0 }),
    );
  });

  it('returns top performers sorted by metric and limit', async () => {
    googleAdsService.listCampaigns.mockResolvedValue([
      {
        advertisingChannelType: 'SEARCH',
        id: '1',
        name: 'Campaign One',
        status: 'ENABLED',
      },
      {
        advertisingChannelType: 'SEARCH',
        id: '2',
        name: 'Campaign Two',
        status: 'ENABLED',
      },
    ]);

    googleAdsService.getCampaignMetrics
      .mockResolvedValueOnce([
        {
          averageCpc: 1000000,
          averageCpm: 2000000,
          campaignId: '1',
          campaignName: 'Campaign One',
          clicks: 10,
          conversions: 2,
          conversionsValue: 50,
          costMicros: 5000000,
          ctr: 0.02,
          impressions: 500,
        },
      ])
      .mockResolvedValueOnce([
        {
          averageCpc: 900000,
          averageCpm: 1500000,
          campaignId: '2',
          campaignName: 'Campaign Two',
          clicks: 15,
          conversions: 3,
          conversionsValue: 75,
          costMicros: 4500000,
          ctr: 0.03,
          impressions: 600,
        },
      ]);

    const result = await adapter.getTopPerformers(ctx, {
      limit: 1,
      metric: 'ctr',
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual(
      expect.objectContaining({
        id: '2',
        metric: 'ctr',
        name: 'Campaign Two',
        status: 'ENABLED',
        value: 3,
      }),
    );
  });
});
