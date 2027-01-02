import type { AdPerformanceDocument } from '@api/collections/ad-performance/schemas/ad-performance.schema';
import { AdsResearchService } from '@api/endpoints/ads-research/ads-research.service';
import { TikTokAdsAuthorizationError } from '@api/services/integrations/tiktok-ads/utils/tiktok-ads-authorization.error';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { AdsChannel, AdsPlatform } from '@genfeedai/contracts/interfaces';
import { testId } from '@helpers/testing/test-id.helper';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: {
    decrypt: vi.fn((value: string) => `decrypted:${value}`),
  },
}));

const buildPublicAd = (
  overrides: Partial<AdPerformanceDocument> = {},
): AdPerformanceDocument =>
  ({
    adPlatform: 'meta',
    bodyText: 'Primary text',
    brandId: null,
    campaignName: 'Public campaign',
    conversionRate: 0.07,
    cpa: 11,
    cpc: 1.1,
    createdAt: new Date('2026-06-01T00:00:00.000Z'),
    credentialId: null,
    ctr: 0.04,
    ctaPatternCategories: [],
    ctaText: 'Shop now',
    data: {},
    dataConfidence: 0.9,
    headlinePatternCategories: [],
    headlineText: 'Save today',
    id: 'public-ad',
    industry: 'fitness',
    isDeleted: false,
    organizationId: 'org-public',
    performanceScore: 91,
    roas: 3.4,
    scope: 'public',
    spend: 120,
    spendBucket: '$50-200/day',
    updatedAt: new Date('2026-06-02T00:00:00.000Z'),
    ...overrides,
  }) as AdPerformanceDocument;

describe('AdsResearchService', () => {
  const adPerformanceService = {
    findById: vi.fn(),
    findPublicById: vi.fn(),
    findTopPerformers: vi.fn(),
  };
  const creativePatternsService = {
    findRanked: vi.fn(),
  };
  const credentialsService = {
    findConnectedAccounts: vi.fn(),
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
    patch: vi.fn(),
  };
  const adsGatewayService = {
    getAdapter: vi.fn(),
  };
  const workflowsService = {
    createWorkflow: vi.fn(),
  };
  const harnessGenerationService = {
    formatBrief: vi.fn(),
    resolveTextBrief: vi.fn(),
  };

  let service: AdsResearchService;

  beforeEach(() => {
    vi.clearAllMocks();
    adPerformanceService.findTopPerformers.mockResolvedValue([]);
    creativePatternsService.findRanked.mockResolvedValue([]);
    credentialsService.findConnectedAccounts.mockResolvedValue([]);

    service = new AdsResearchService(
      adPerformanceService as never,
      creativePatternsService as never,
      credentialsService as never,
      adsGatewayService as never,
      workflowsService as never,
      harnessGenerationService as never,
    );
  });

  it('prepares current Meta campaign objectives separately from ad-set optimization goals', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(buildPublicAd());
    const prepared = await service.prepareCampaignForReview({
      organizationId: 'org-1',
      userId: 'user-1',
      adId: 'public-ad',
      source: 'public',
      platform: AdsPlatform.META,
    });
    expect(prepared.campaign.objective).toBe('OUTCOME_SALES');
    expect(prepared.adSet.optimizationGoal).toBe('OFFSITE_CONVERSIONS');
    expect(prepared.campaign.status).toBe('PAUSED');
  });

  it('normalizes public top-performer filters before querying ad performance', async () => {
    await service.listAds('org-1', {
      industry: 'fitness',
      limit: 999,
      metric: 'spendEfficiency',
      platform: AdsPlatform.META,
      source: 'public',
    });

    expect(adPerformanceService.findTopPerformers).toHaveBeenCalledWith({
      adPlatform: 'meta',
      brandId: undefined,
      industry: 'fitness',
      limit: 24,
      metric: 'performanceScore',
      organizationId: 'org-1',
      scope: 'public',
    });
    expect(adsGatewayService.getAdapter).not.toHaveBeenCalled();
  });

  it('uses a public-scoped lookup for public ad detail', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(buildPublicAd());

    const result = await service.getAdDetail('org-1', {
      id: 'public-ad',
      source: 'public',
    });

    expect(adPerformanceService.findPublicById).toHaveBeenCalledWith(
      'public-ad',
      'org-1',
      undefined,
    );
    expect(adPerformanceService.findById).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      id: 'public-ad',
      platform: AdsPlatform.META,
      source: 'public',
      title: 'Public campaign',
    });
  });

  it('normalizes stored tiktok_ads rows onto the tiktok research platform', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(
      buildPublicAd({ adPlatform: 'tiktok_ads', id: 'public-tiktok-ad' }),
    );

    const result = await service.getAdDetail('org-1', {
      id: 'public-tiktok-ad',
      source: 'public',
    });

    expect(result).toMatchObject({
      platform: AdsPlatform.TIKTOK,
      source: 'public',
    });
    // Creative patterns are keyed by the storage platform name, which is
    // `tiktok` for TikTok (unlike meta → facebook, google → google_ads).
    expect(creativePatternsService.findRanked).toHaveBeenCalledWith({
      organizationId: 'org-1',
      platform: AdsPlatform.TIKTOK,
      scope: 'public',
    });
  });

  it.each(['x_ads', 'x', 'twitter'])(
    'normalizes stored %s rows onto the x research platform',
    async (storedPlatform) => {
      adPerformanceService.findPublicById.mockResolvedValue(
        buildPublicAd({ adPlatform: storedPlatform, id: 'public-x-ad' }),
      );

      const result = await service.getAdDetail('org-1', {
        id: 'public-x-ad',
        source: 'public',
      });

      expect(result).toMatchObject({
        platform: AdsPlatform.X,
        source: 'public',
      });
      // Creative patterns are keyed by the storage platform name, which is
      // `x_ads` for X (unlike meta → facebook, google → google_ads).
      expect(creativePatternsService.findRanked).toHaveBeenCalledWith({
        organizationId: 'org-1',
        platform: 'x_ads',
        scope: 'public',
      });
    },
  );

  it('normalizes public x top-performer filters before querying ad performance', async () => {
    await service.listAds('org-1', {
      industry: 'fitness',
      limit: 999,
      metric: 'spendEfficiency',
      platform: AdsPlatform.X,
      source: 'public',
    });

    expect(adPerformanceService.findTopPerformers).toHaveBeenCalledWith({
      adPlatform: 'x',
      brandId: undefined,
      industry: 'fitness',
      limit: 24,
      metric: 'performanceScore',
      organizationId: 'org-1',
      scope: 'public',
    });
    expect(adsGatewayService.getAdapter).not.toHaveBeenCalled();
  });

  it('returns a disclosure-only presentation without repository creative copy', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(
      buildPublicAd({
        adPlatform: 'x',
        advertiserHandle: 'example_ads',
        advertiserName: 'Example advertiser',
        bodyText: 'X ad body',
        ctaText: 'Follow now',
        estimatedReach: 150,
        headlineText: 'X hook',
        id: 'public-x-ad-detail',
        imageUrls: ['https://media.example/raw.jpg'],
        landingPageUrl: 'https://example.com/x-landing',
        researchSource: 'x_ads_repository',
        videoUrls: ['https://media.example/raw.mp4'],
      }),
    );

    const result = await service.getAdDetail('org-1', {
      id: 'public-x-ad-detail',
      source: 'public',
    });

    expect(adPerformanceService.findPublicById).toHaveBeenCalledWith(
      'public-x-ad-detail',
      'org-1',
      undefined,
    );
    expect(result).toMatchObject({
      creative: {
        imageUrls: [],
        videoUrls: [],
      },
      imageUrls: [],
      metricLabel: 'Estimated reach',
      metricValue: 150,
      platform: AdsPlatform.X,
      source: 'public',
      sourceLabel: 'X Ads Repository disclosure',
      usagePolicy: 'disclosure_only',
      videoUrls: [],
    });
    expect(JSON.stringify(result)).not.toContain('X ad body');
    expect(JSON.stringify(result)).not.toContain('X hook');
    expect(JSON.stringify(result)).not.toContain('raw.jpg');
    expect(JSON.stringify(result)).not.toContain('raw.mp4');
  });

  it('presents a Meta Ad Library snapshot as remixable creative, not a niche winner (#3537)', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(
      buildPublicAd({
        adPlatform: 'meta',
        advertiserName: 'Nike',
        bodyText: 'Run further this winter',
        campaignName: undefined,
        ctaText: 'Shop now',
        estimatedReach: 4200,
        headlineText: 'Winter running kit',
        id: 'meta-research-ad',
        imageUrls: ['https://media.example/meta.jpg'],
        landingPageUrl: 'https://nike.example/winter',
        researchSource: 'meta_ads_library',
        scope: 'organization',
        videoUrls: ['https://media.example/meta.mp4'],
      }),
    );

    const result = await service.getAdDetail('org-1', {
      id: 'meta-research-ad',
      source: 'public',
    });

    expect(result).toMatchObject({
      body: 'Run further this winter',
      cta: 'Shop now',
      headline: 'Winter running kit',
      imageUrls: ['https://media.example/meta.jpg'],
      landingPageUrl: 'https://nike.example/winter',
      platform: AdsPlatform.META,
      previewUrl: 'https://media.example/meta.jpg',
      sourceLabel: 'Meta Ad Library',
      usagePolicy: 'remix_allowed',
      videoUrls: ['https://media.example/meta.mp4'],
    });
    // The archive publishes creative, never spend or delivery. Reporting the
    // fixture's performance numbers here would invent competitor metrics.
    expect(result.metrics).toEqual({});
    expect(result.metricLabel).toBe('Estimated reach');
    expect(result.metricValue).toBe(4200);
    expect(result.sourceLabel).not.toBe('Public ad');
  });

  it('scores how long an archive creative ran up to researchObservedAt and exposes observedAt and versionCount (#3537, #12361)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-01T12:00:00.000Z'));
    adPerformanceService.findPublicById.mockResolvedValue(
      buildPublicAd({
        adPlatform: 'meta',
        advertiserName: 'Nike',
        id: 'meta-longevity-ad',
        presentationStartDate: '2026-05-27T12:00:00.000Z',
        researchObservedAt: new Date('2026-08-25T12:00:00.000Z'),
        researchSource: 'meta_ads_library',
        scope: 'organization',
        versionCount: 4,
      }),
    );

    const result = await service.getAdDetail('org-1', {
      id: 'meta-longevity-ad',
      source: 'public',
    });

    vi.useRealTimers();

    expect(result.longevity).toEqual({
      daysLive: 90,
      isStillRunning: true,
      score: 100,
    });
    expect(result.observedAt).toBe('2026-08-25T12:00:00.000Z');
    expect(result.versionCount).toBe(4);
    // Longevity is a run-duration fact, not a delivery metric: it must never
    // put an invented number into `metrics`.
    expect(result.metrics).toEqual({});
    expect(result.explanation).toContain('running for 90 days');
    expect(result.explanation).toContain('still live');
  });

  it('leaves an archive creative unscored when no run dates were published (#3537)', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(
      buildPublicAd({
        adPlatform: 'meta',
        id: 'meta-undated-ad',
        researchSource: 'meta_ads_library',
        scope: 'organization',
      }),
    );

    const result = await service.getAdDetail('org-1', {
      id: 'meta-undated-ad',
      source: 'public',
    });

    // Absent, never zero — an ad nobody dated is not a short-lived ad.
    expect(result.longevity).toBeUndefined();
    expect(result.explanation).not.toContain('running for');
  });

  it('maps a Google Transparency Center snapshot onto the google research platform (#3537)', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(
      buildPublicAd({
        // YouTube ads are Google Ads video creatives, so both watched
        // platforms land on the same archive and the same stored ad platform.
        adPlatform: 'google-ads',
        advertiserName: 'Example Corp',
        campaignName: undefined,
        headlineText: undefined,
        id: 'google-research-ad',
        researchSource: 'google_ads_transparency_center',
        scope: 'organization',
      }),
    );

    const result = await service.getAdDetail('org-1', {
      id: 'google-research-ad',
      source: 'public',
    });

    expect(result).toMatchObject({
      platform: AdsPlatform.GOOGLE,
      sourceLabel: 'Google Ads Transparency Center',
      title: 'Example Corp ad',
      usagePolicy: 'remix_allowed',
    });
  });

  it('labels a TikTok Creative Center snapshot with its own archive (#3537)', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(
      buildPublicAd({
        adPlatform: 'tiktok_ads',
        advertiserHandle: 'gymshark',
        campaignName: undefined,
        headlineText: undefined,
        id: 'tiktok-research-ad',
        researchSource: 'tiktok_creative_center',
        scope: 'organization',
      }),
    );

    const result = await service.getAdDetail('org-1', {
      id: 'tiktok-research-ad',
      source: 'public',
    });

    expect(result).toMatchObject({
      platform: AdsPlatform.TIKTOK,
      sourceLabel: 'TikTok Creative Center',
      title: 'gymshark ad',
      usagePolicy: 'remix_allowed',
    });
    // Undisclosed reach stays absent rather than becoming a confident zero.
    expect(result.metricValue).toBeUndefined();
  });

  it('keeps the global public pool on its performance presentation', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(buildPublicAd());

    const result = await service.getAdDetail('org-1', {
      id: 'public-ad',
      source: 'public',
    });

    expect(result).toMatchObject({
      metricLabel: 'Performance score',
      metricValue: 91,
      sourceLabel: 'Public ad',
      usagePolicy: 'remix_allowed',
    });
    expect(result.metrics).toMatchObject({ ctr: 0.04, roas: 3.4 });
  });

  it('allows remixing a Meta Ad Library reference the archive publishes for inspiration (#3537)', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(
      buildPublicAd({
        adPlatform: 'meta',
        brandId: 'brand-1',
        id: 'meta-research-ad',
        researchSource: 'meta_ads_library',
        scope: 'organization',
      }),
    );
    harnessGenerationService.resolveTextBrief.mockResolvedValue({});
    harnessGenerationService.formatBrief.mockReturnValue('');
    workflowsService.createWorkflow.mockResolvedValue({ id: 'workflow-1' });

    await service.createRemixWorkflow({
      adId: 'meta-research-ad',
      brandId: 'brand-1',
      organizationId: 'org-1',
      source: 'public',
      userId: 'user-1',
    });

    expect(workflowsService.createWorkflow).toHaveBeenCalled();
  });

  it('marks the remixed pack when the brand rules fell back to the default packs', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(
      buildPublicAd({
        adPlatform: 'meta',
        brandId: 'brand-1',
        id: 'meta-research-ad',
        researchSource: 'meta_ads_library',
        scope: 'organization',
      }),
    );
    harnessGenerationService.resolveTextBrief.mockResolvedValue({
      receipts: { brandOs: 'none', fallback: 'default_packs' },
    });
    harnessGenerationService.formatBrief.mockReturnValue('Default style');
    workflowsService.createWorkflow.mockResolvedValue({ id: 'workflow-1' });

    const result = await service.createRemixWorkflow({
      adId: 'meta-research-ad',
      brandId: 'brand-1',
      organizationId: 'org-1',
      source: 'public',
      userId: 'user-1',
    });

    expect(result.adPack.notice).toContain("Genfeed's default style");
    expect(result.adPack.primaryText).toContain('Default style');
  });

  it('carries the active brand through list and detail repository reads', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(buildPublicAd());

    await service.listAds('org-1', {
      brandId: 'brand-1',
      platform: AdsPlatform.X,
      source: 'public',
    });
    await service.getAdDetail('org-1', {
      brandId: 'brand-1',
      id: 'repository-ad',
      source: 'public',
    });

    expect(adPerformanceService.findTopPerformers).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-1', organizationId: 'org-1' }),
    );
    expect(adPerformanceService.findPublicById).toHaveBeenCalledWith(
      'repository-ad',
      'org-1',
      'brand-1',
    );
  });

  it('returns zero foreign-brand detail and performs no remix work', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(null);

    await expect(
      service.createRemixWorkflow({
        adId: 'brand-2-repository-ad',
        brandId: 'brand-1',
        organizationId: 'org-1',
        source: 'public',
        userId: 'user-1',
      }),
    ).rejects.toThrow('was not found');

    expect(adPerformanceService.findPublicById).toHaveBeenCalledWith(
      'brand-2-repository-ad',
      'org-1',
      'brand-1',
    );
    expect(harnessGenerationService.resolveTextBrief).not.toHaveBeenCalled();
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
  });

  it('blocks repository remix before harness or workflow generation', async () => {
    adPerformanceService.findPublicById.mockResolvedValue(
      buildPublicAd({
        adPlatform: 'x',
        brandId: 'brand-1',
        researchSource: 'x_ads_repository',
        scope: 'organization',
      }),
    );

    await expect(
      service.createRemixWorkflow({
        adId: 'repository-ad',
        brandId: 'brand-1',
        organizationId: 'org-1',
        source: 'public',
        userId: 'user-1',
      }),
    ).rejects.toThrow('disclosure-only');

    expect(harnessGenerationService.resolveTextBrief).not.toHaveBeenCalled();
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
  });

  it('refuses the credential of another organization and dispatches nothing', async () => {
    const credentialId = testId('credential');
    credentialsService.findOne.mockImplementation(
      async (where: { id: string; organizationId: string }) =>
        where.id === credentialId && where.organizationId === 'org-owner'
          ? { accessToken: 'sealed-token' }
          : null,
    );

    await expect(
      service.generateAdPack('org-other', {
        adAccountId: 'advertiser-1',
        adId: 'ad-1',
        credentialId,
        platform: AdsPlatform.TIKTOK,
        source: 'my_accounts',
        userId: 'user-1',
      }),
    ).rejects.toThrow('was not found or is disconnected');

    expect(adsGatewayService.getAdapter).not.toHaveBeenCalled();
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
  });

  describe.each([AdsPlatform.GOOGLE, AdsPlatform.TIKTOK] as const)(
    'a campaign listed for %s',
    (platform) => {
      const credentialId = testId('credential');
      const scope = {
        adAccountId: 'account-1',
        credentialId,
        platform,
        source: 'my_accounts' as const,
      };
      const insights = {
        clicks: 40,
        cpc: 1,
        cpm: 33,
        ctr: 3.33,
        dateStart: '2026-12-01',
        dateStop: '2026-12-31',
        impressions: 1200,
        platform,
        spend: 40,
      };
      const buildAd = (id: string, adSetId: string, title: string) => ({
        adSetId,
        creative: { body: `${title} body`, title },
        id,
        name: title,
        platform,
        status: 'ENABLED',
      });
      const adapter = {
        getCampaignInsights: vi.fn(),
        getTopPerformers: vi.fn(),
        listAds: vi.fn(),
        listAdSets: vi.fn(),
        listCampaigns: vi.fn(),
      };

      beforeEach(() => {
        credentialsService.findOne.mockResolvedValue({
          accessToken: 'sealed-token',
        });
        adapter.listCampaigns.mockResolvedValue([
          { id: 'campaign-1', name: 'Spring', platform, status: 'PAUSED' },
        ]);
        adapter.listAdSets.mockResolvedValue([
          { campaignId: 'campaign-1', id: 'set-1', name: 'Set', platform },
        ]);
        adapter.listAds.mockResolvedValue([
          buildAd('ad-9', 'set-9', 'Other campaign'),
          buildAd('ad-1', 'set-1', 'Spring offer'),
        ]);
        adapter.getTopPerformers.mockResolvedValue([
          {
            id: 'campaign-1',
            insights,
            metric: 'ctr',
            name: 'Spring',
            value: 3.33,
          },
        ]);
        adapter.getCampaignInsights.mockResolvedValue(insights);
        adsGatewayService.getAdapter.mockReturnValue(adapter);
      });

      it('opens from the list with its own status, results and creative', async () => {
        const list = await service.listAds('org-1', scope);
        const detail = await service.getAdDetail('org-1', {
          ...scope,
          id: list.connectedAds[0].sourceId,
        });

        expect(detail).toMatchObject({
          campaignId: 'campaign-1',
          campaignName: 'Spring',
          creative: { body: 'Spring offer body', headline: 'Spring offer' },
          metrics: { clicks: 40, impressions: 1200 },
          sourceId: 'campaign-1',
          status: 'PAUSED',
          title: 'Spring',
        });
        expect(detail.explanation).toContain('This campaign is paused');
      });

      it('builds an ad pack from the creative of the campaign', async () => {
        const pack = await service.generateAdPack('org-1', {
          ...scope,
          adId: 'campaign-1',
          userId: 'user-1',
        });

        expect(pack.headlines[0]).toBe('your brand: Spring offer');
      });

      it('reads the results of a campaign outside the ranking', async () => {
        adapter.getTopPerformers.mockResolvedValue([]);

        const detail = await service.getAdDetail('org-1', {
          ...scope,
          id: 'campaign-1',
        });

        expect(detail.metrics).toMatchObject({ clicks: 40, impressions: 1200 });
      });

      it('prefers a running ad over a paused one for the creative', async () => {
        adapter.listAds.mockResolvedValue([
          { ...buildAd('ad-2', 'set-1', 'Old offer'), status: 'PAUSED' },
          buildAd('ad-1', 'set-1', 'Spring offer'),
        ]);

        const detail = await service.getAdDetail('org-1', {
          ...scope,
          id: 'campaign-1',
        });

        expect(detail.creative.headline).toBe('Spring offer');
      });

      it('opens a campaign that has no ads yet', async () => {
        adapter.listAdSets.mockResolvedValue([]);

        const detail = await service.getAdDetail('org-1', {
          ...scope,
          id: 'campaign-1',
        });

        expect(detail.title).toBe('Spring');
        expect(detail.creative.headline).toBeUndefined();
      });

      it('still refuses an id the ad account does not have', async () => {
        await expect(
          service.getAdDetail('org-1', { ...scope, id: 'campaign-2' }),
        ).rejects.toThrow('Connected ad campaign-2 was not found');
        expect(adapter.listAdSets).not.toHaveBeenCalled();
        expect(adapter.getCampaignInsights).not.toHaveBeenCalled();
      });
    },
  );

  describe('a caller limited to some brands', () => {
    const credentialId = testId('credential');
    const connectedAd = {
      adAccountId: 'advertiser-1',
      credentialId,
      platform: AdsPlatform.TIKTOK as const,
      source: 'my_accounts' as const,
    };
    const readers = {
      'ad list': (caller?: { allowedBrandIds?: string[] }) =>
        service.listAds('org-1', connectedAd, caller),
      'ad detail': (caller?: { allowedBrandIds?: string[] }) =>
        service.getAdDetail('org-1', { ...connectedAd, id: 'ad-1' }, caller),
      'ad pack': (caller?: { allowedBrandIds?: string[] }) =>
        service.generateAdPack(
          'org-1',
          { ...connectedAd, adId: 'ad-1', userId: 'user-1' },
          caller,
        ),
      'remix workflow': (caller?: { allowedBrandIds?: string[] }) =>
        service.createRemixWorkflow(
          {
            ...connectedAd,
            adId: 'ad-1',
            organizationId: 'org-1',
            userId: 'user-1',
          },
          caller,
        ),
      'launch review': (caller?: { allowedBrandIds?: string[] }) =>
        service.prepareCampaignForReview(
          {
            ...connectedAd,
            adId: 'ad-1',
            organizationId: 'org-1',
            userId: 'user-1',
          },
          caller,
        ),
    };

    beforeEach(() => {
      credentialsService.findOne.mockImplementation(
        async (where: { id: string; brandId?: { in: string[] } }) =>
          where.id === credentialId &&
          (!where.brandId || where.brandId.in.includes('brand-a'))
            ? { accessToken: 'sealed-token' }
            : null,
      );
      adsGatewayService.getAdapter.mockReturnValue({
        getTopPerformers: vi.fn().mockResolvedValue([]),
        listAds: vi.fn().mockResolvedValue([
          {
            creative: { body: 'Body', title: 'Hook A' },
            id: 'ad-1',
            name: 'Hook A',
          },
        ]),
      });
    });

    it.each(Object.entries(readers))(
      "refuses another brand's ad account for the %s",
      async (_name, read) => {
        await expect(read({ allowedBrandIds: ['brand-b'] })).rejects.toThrow(
          'was not found or is disconnected',
        );
        expect(adsGatewayService.getAdapter).not.toHaveBeenCalled();
      },
    );

    it('still reads an allowed brand and does not return the limit', async () => {
      const result = await readers['ad list']({
        allowedBrandIds: ['brand-a'],
      });

      expect(result.connectedAds).toHaveLength(1);
      expect(JSON.stringify(result)).not.toContain('brand-a');
    });
  });

  it('serves connected TikTok ads through the platform-generic gateway adapter', async () => {
    const credentialId = testId('credential');
    credentialsService.findOne.mockResolvedValue({
      accessToken: 'sealed-token',
    });
    const adapter = {
      getTopPerformers: vi.fn().mockResolvedValue([
        {
          id: 'ad-1',
          insights: {
            clicks: 40,
            ctr: 0.05,
            dateStart: '2026-08-01',
            dateStop: '2026-08-30',
            spend: 90,
          },
          metric: 'ctr',
          name: 'Hook A',
          value: 0.05,
        },
      ]),
      listAds: vi.fn().mockResolvedValue([
        {
          creative: { body: 'Body', title: 'Hook A', videoId: 'video-1' },
          id: 'ad-1',
        },
      ]),
    };
    adsGatewayService.getAdapter.mockReturnValue(adapter);

    const result = await service.listAds('org-1', {
      adAccountId: 'advertiser-1',
      credentialId,
      platform: AdsPlatform.TIKTOK,
      source: 'my_accounts',
    });

    expect(adsGatewayService.getAdapter).toHaveBeenCalledWith('tiktok');
    expect(credentialsService.findOne).toHaveBeenCalledWith({
      id: credentialId,
      isConnected: true,
      isDeleted: false,
      organizationId: 'org-1',
      platform: 'TIKTOK_ADS',
    });
    expect(result.summary.selectedPlatform).toBe('tiktok');
    expect(result.connectedAds).toHaveLength(1);
    expect(result.connectedAds[0]).toMatchObject({
      accountName: 'Connected TikTok Ads account',
      channel: AdsChannel.ALL,
      id: 'connected:tiktok:ad-1',
    });
    expect(result.connectedAds[0]).not.toHaveProperty('firstSeenAt');
    expect(result.connectedAds[0]).not.toHaveProperty('lastSeenAt');
    expect(result.connectedAds[0]?.previewUrl).toBeUndefined();
    expect(result.connectedAds[0]?.videoUrls).toEqual([]);
    expect(result.connectedAds[0].explanation).toContain('TikTok Ads');
  });

  it('loads connected Google Ads for the brand without a filter pick', async () => {
    credentialsService.findConnectedAccounts.mockImplementation(
      (_organizationId: string, _brandId: string, platform: string) =>
        Promise.resolve(
          String(platform).toLowerCase().includes('google')
            ? [{ id: testId('credential'), externalId: '123' }]
            : [],
        ),
    );
    credentialsService.findOne.mockResolvedValue({
      accessToken: 'sealed-token',
    });
    const adapter = {
      getAdAccounts: vi.fn().mockResolvedValue([
        { id: 'mgr-1', status: 'MANAGER' },
        { id: 'cust-1', status: 'ACTIVE' },
      ]),
      getTopPerformers: vi.fn().mockResolvedValue([]),
      listAds: vi.fn().mockResolvedValue([
        {
          creative: {
            imageUrl: 'https://img.youtube.com/vi/vid-1/hqdefault.jpg',
            title: 'Ship launch',
            videoId: 'vid-1',
          },
          id: 'ad-yt',
          name: 'YouTube in-feed',
        },
      ]),
    };
    adsGatewayService.getAdapter.mockReturnValue(adapter);

    const result = await service.listAds('org-1', {
      brandId: 'brand-1',
      source: 'my_accounts',
    });

    expect(credentialsService.findConnectedAccounts).toHaveBeenCalled();
    expect(adapter.getAdAccounts).toHaveBeenCalled();
    expect(result.connectedAds).toHaveLength(1);
    expect(result.connectedAds[0]).toMatchObject({
      channel: AdsChannel.YOUTUBE,
      id: 'connected:google:ad-yt',
      previewUrl: 'https://img.youtube.com/vi/vid-1/hqdefault.jpg',
      videoUrls: ['https://www.youtube.com/watch?v=vid-1'],
    });
  });

  it('keeps other accounts and flags a revoked TikTok Ads credential for reconnect', async () => {
    const googleCredentialId = testId('credential');
    const tiktokCredentialId = testId('credential');
    credentialsService.findConnectedAccounts.mockImplementation(
      (_organizationId: string, _brandId: string, platform: string) => {
        const name = String(platform).toLowerCase();
        if (name.includes('google')) {
          return Promise.resolve([
            { externalId: '123', id: googleCredentialId },
          ]);
        }
        if (name.includes('tiktok')) {
          return Promise.resolve([
            { externalId: '456', id: tiktokCredentialId },
          ]);
        }
        return Promise.resolve([]);
      },
    );
    credentialsService.findOne.mockResolvedValue({
      accessToken: 'sealed-token',
    });
    credentialsService.patch.mockResolvedValue({});
    const googleAdapter = {
      getAdAccounts: vi
        .fn()
        .mockResolvedValue([{ id: 'cust-1', status: 'ACTIVE' }]),
      getTopPerformers: vi.fn().mockResolvedValue([]),
      listAds: vi
        .fn()
        .mockResolvedValue([{ id: 'ad-google', name: 'Google ad' }]),
    };
    const tiktokAdapter = {
      getAdAccounts: vi
        .fn()
        .mockRejectedValue(
          new TikTokAdsAuthorizationError(
            40105,
            'Access token is incorrect or has been revoked.',
            'req-1',
          ),
        ),
    };
    adsGatewayService.getAdapter.mockImplementation((platform: string) =>
      platform === AdsPlatform.TIKTOK ? tiktokAdapter : googleAdapter,
    );

    const result = await service.listAds('org-1', {
      brandId: 'brand-1',
      source: 'my_accounts',
    });

    expect(result.connectedAds.map((ad) => ad.id)).toEqual([
      'connected:google:ad-google',
    ]);
    expect(credentialsService.patch).toHaveBeenCalledTimes(1);
    expect(credentialsService.patch).toHaveBeenCalledWith(tiktokCredentialId, {
      isConnected: false,
    });
  });

  it('forwards both OAuth 1.0a credentials to the X Ads gateway adapter', async () => {
    const credentialId = testId('credential');
    credentialsService.findOne.mockResolvedValue({
      accessToken: 'sealed-token',
      accessTokenSecret: 'sealed-token-secret',
    });
    const adapter = {
      getTopPerformers: vi.fn().mockResolvedValue([]),
      listAds: vi.fn().mockResolvedValue([]),
    };
    adsGatewayService.getAdapter.mockReturnValue(adapter);

    await service.listAds('org-1', {
      adAccountId: 'x-account-1',
      credentialId,
      platform: AdsPlatform.X,
      source: 'my_accounts',
    });

    expect(adapter.listAds).toHaveBeenCalledWith(
      expect.objectContaining({
        accessToken: 'decrypted:sealed-token',
        accessTokenSecret: 'decrypted:sealed-token-secret',
      }),
    );
    expect(adapter.getTopPerformers).toHaveBeenCalledWith(
      expect.objectContaining({
        accessToken: 'decrypted:sealed-token',
        accessTokenSecret: 'decrypted:sealed-token-secret',
      }),
      expect.any(Object),
    );
  });
});
