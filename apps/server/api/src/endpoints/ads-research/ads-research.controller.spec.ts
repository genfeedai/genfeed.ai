import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AdPerformanceService } from '@api/collections/ad-performance/services/ad-performance.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { AdsResearchController } from '@api/endpoints/ads-research/ads-research.controller';
import { AdsResearchService } from '@api/endpoints/ads-research/ads-research.service';
import { AdsResearchImportService } from '@api/endpoints/ads-research/ads-research-import.service';
import { TenantContextInterceptor } from '@api/helpers/interceptors/tenant-context/tenant-context.interceptor';
import { TENANT_READ_POLICY } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { PaidCreativeProviderRegistry } from '@api/services/paid-creative-research/providers/paid-creative-provider.registry';
import { PaidCreativeResearchIngestionService } from '@api/services/paid-creative-research/services/paid-creative-research-ingestion.service';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { testId } from '@helpers/testing/test-id.helper';
import { getTenantContext } from '@libs/prisma/tenant-context';
import type { ExecutionContext } from '@nestjs/common';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { defer, firstValueFrom } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdsDiscoveryService } from './ads-discovery.service';
import { AdsLiveSearchService } from './ads-live-search.service';

describe('AdsResearchController', () => {
  let controller: AdsResearchController;
  let discoveryService: { discover: ReturnType<typeof vi.fn> };
  let liveSearchService: { search: ReturnType<typeof vi.fn> };
  let providerRegistry: { getReadiness: ReturnType<typeof vi.fn> };
  let ingestionService: { pollWatchedAdvertiser: ReturnType<typeof vi.fn> };
  let adPerformanceService: { listIndustries: ReturnType<typeof vi.fn> };
  let importService: { importPublicAd: ReturnType<typeof vi.fn> };
  let service: {
    createRemixWorkflow: ReturnType<typeof vi.fn>;
    generateAdPack: ReturnType<typeof vi.fn>;
    getAdDetail: ReturnType<typeof vi.fn>;
    listAds: ReturnType<typeof vi.fn>;
    prepareCampaignForReview: ReturnType<typeof vi.fn>;
  };

  const organizationId = testId('org');
  const userId = testId('user');
  const brandId = testId('brand');
  const foreignBrandId = testId('foreignbrand');
  const otherOrganizationBrandId = testId('otherorgbrand');

  const mockUser = {
    brandId,
    organizationId,
    userId,
  } as unknown as User;

  it('keeps discovery preview-only when the request omits the session brand', async () => {
    await controller.discover(mockUser, undefined, 'coffee', AdsPlatform.META);

    expect(discoveryService.discover).toHaveBeenCalledWith(
      organizationId,
      expect.objectContaining({ brandId: undefined }),
    );
  });

  it('passes an explicitly authorized discovery brand', async () => {
    await controller.discover(mockUser, brandId, 'coffee', AdsPlatform.META);

    expect(discoveryService.discover).toHaveBeenCalledWith(
      organizationId,
      expect.objectContaining({ brandId }),
    );
  });

  it('authorizes the brand before public discovery', async () => {
    await expect(
      controller.discover(mockUser, foreignBrandId, 'coffee', AdsPlatform.META),
    ).rejects.toThrow(ForbiddenException);
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdsResearchController],
      providers: [
        {
          provide: AdsDiscoveryService,
          useValue: {
            discover: vi.fn().mockResolvedValue({
              id: 'search',
              status: 'empty',
              advertisers: [],
            }),
          },
        },
        {
          provide: AdsLiveSearchService,
          useValue: {
            search: vi.fn().mockResolvedValue({
              ads: [{ id: 'public-ad-1', source: 'public' }],
              countries: ['US'],
              mediaType: 'video',
              platform: 'meta',
              query: 'lip balm',
              resultCount: 1,
              status: 'ready',
            }),
          },
        },
        {
          provide: AdsResearchService,
          useValue: {
            createRemixWorkflow: vi
              .fn()
              .mockResolvedValue({ workflowId: 'wf-1' }),
            generateAdPack: vi
              .fn()
              .mockResolvedValue({ adPack: { headlines: [] } }),
            getAdDetail: vi
              .fn()
              .mockResolvedValue({ id: 'ad-1', title: 'Test Ad' }),
            listAds: vi.fn().mockResolvedValue({ ads: [] }),
            prepareCampaignForReview: vi
              .fn()
              .mockResolvedValue({ campaignId: 'camp-1' }),
          },
        },
        {
          provide: AdsResearchImportService,
          useValue: {
            importPublicAd: vi.fn().mockResolvedValue({
              adId: 'ad-1',
              ingredientIds: ['ing-1'],
              provenance: 'Meta ad by Acme (123)',
            }),
          },
        },
        {
          provide: AdPerformanceService,
          useValue: {
            listIndustries: vi.fn().mockResolvedValue(['Fitness', 'Legal']),
          },
        },
        {
          // A brand of another organization is refused, as the real service does.
          provide: BrandAccessService,
          useValue: {
            assert: vi
              .fn()
              .mockImplementation(async (_actor: unknown, id: string) => {
                if (id === otherOrganizationBrandId) {
                  throw new ForbiddenException('Brand access denied');
                }
              }),
          },
        },
        {
          provide: MembersService,
          useValue: { find: vi.fn().mockResolvedValue([]), findOne: vi.fn() },
        },
        {
          provide: PaidCreativeResearchIngestionService,
          useValue: {
            pollWatchedAdvertiser: vi.fn().mockResolvedValue({
              advertiserId: 'watched-1',
              recordCount: 3,
              status: 'success',
            }),
          },
        },
        {
          provide: PaidCreativeProviderRegistry,
          useValue: {
            getReadiness: vi.fn().mockReturnValue([
              {
                available: true,
                blockers: [],
                documentationUrl: 'https://www.facebook.com/ads/library/',
                platform: 'meta',
                provider: 'meta_ads_library',
                status: 'available',
              },
              {
                available: false,
                blockers: ['google_ads_transparency_contract_fixtures_missing'],
                documentationUrl: 'https://adstransparency.google.com/',
                platform: 'youtube',
                provider: 'google_ads_transparency_center',
                status: 'unavailable',
              },
            ]),
          },
        },
      ],
    }).compile();

    controller = module.get(AdsResearchController);
    discoveryService = module.get(AdsDiscoveryService);
    liveSearchService = module.get(AdsLiveSearchService);
    providerRegistry = module.get(PaidCreativeProviderRegistry);
    ingestionService = module.get(PaidCreativeResearchIngestionService);
    service = module.get(AdsResearchService);
    adPerformanceService = module.get(AdPerformanceService);
    importService = module.get(AdsResearchImportService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('pollWatchedAdvertiser', () => {
    it('polls the advertiser inside the caller organization and brand', async () => {
      const result = await controller.pollWatchedAdvertiser(
        mockUser,
        testId('watched'),
      );

      expect(ingestionService.pollWatchedAdvertiser).toHaveBeenCalledWith(
        organizationId,
        expect.any(String),
        {
          brandId,
          principal: expect.objectContaining({ organizationId, userId }),
        },
      );
      expect(result).toMatchObject({ recordCount: 3, status: 'success' });
    });

    it('rejects a malformed advertiser id before polling', async () => {
      await expect(
        controller.pollWatchedAdvertiser(mockUser, 'not an id!'),
      ).rejects.toThrow('id is invalid');

      expect(ingestionService.pollWatchedAdvertiser).not.toHaveBeenCalled();
    });
  });

  describe('searchAds', () => {
    it('authorizes the brand and delegates live keyword search to AdsLiveSearchService', async () => {
      const result = await controller.searchAds(mockUser, {
        brandId,
        countries: ['US'],
        keyword: 'lip balm',
        limit: 5,
        mediaType: 'video',
        platform: AdsPlatform.META,
      });

      expect(liveSearchService.search).toHaveBeenCalledWith(organizationId, {
        brandId,
        countries: ['US'],
        keyword: 'lip balm',
        limit: 5,
        mediaType: 'video',
        platform: AdsPlatform.META,
      });
      expect(result).toMatchObject({ resultCount: 1, status: 'ready' });
    });

    it('rejects a foreign brand before running a live search', async () => {
      await expect(
        controller.searchAds(mockUser, {
          brandId: foreignBrandId,
          keyword: 'lip balm',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(liveSearchService.search).not.toHaveBeenCalled();
    });

    it('rejects another organization brand before running a live search', async () => {
      await expect(
        controller.searchAds(mockUser, {
          brandId: otherOrganizationBrandId,
          keyword: 'lip balm',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(liveSearchService.search).not.toHaveBeenCalled();
    });
  });

  describe('listAds', () => {
    it('should list ads with organization scope', async () => {
      const result = await controller.listAds(
        mockUser,
        brandId,
        'Nike',
        'fashion',
      );

      expect(result).toEqual({ ads: [] });
      expect(service.listAds).toHaveBeenCalledWith(
        organizationId,
        expect.objectContaining({
          brandId,
          brandName: 'Nike',
          industry: 'fashion',
        }),
        mockUser,
      );
    });

    it('should convert limit string to number', async () => {
      await controller.listAds(
        mockUser,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        '25',
      );

      expect(service.listAds).toHaveBeenCalledWith(
        organizationId,
        expect.objectContaining({ limit: 25 }),
        mockUser,
      );
    });

    it('should pass undefined limit when not provided', async () => {
      const result = await controller.listAds(mockUser);

      expect(result).toEqual({ ads: [] });
      expect(service.listAds).toHaveBeenCalledWith(
        organizationId,
        expect.objectContaining({ limit: undefined }),
        mockUser,
      );
    });

    it('rejects a foreign requested brand before reading ads', async () => {
      await expect(
        controller.listAds(mockUser, foreignBrandId),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(service.listAds).not.toHaveBeenCalled();
    });
  });

  describe('listIndustries', () => {
    it('lists the niches for the caller organization and authorized brand', async () => {
      await expect(
        controller.listIndustries(mockUser, brandId),
      ).resolves.toEqual(['Fitness', 'Legal']);

      expect(adPerformanceService.listIndustries).toHaveBeenCalledWith({
        brandId,
        organizationId,
      });
    });

    it('rejects a foreign requested brand before reading niches', async () => {
      await expect(
        controller.listIndustries(mockUser, foreignBrandId),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(adPerformanceService.listIndustries).not.toHaveBeenCalled();
    });
  });

  describe('getAdDetail', () => {
    it('should fetch ad detail with organization scope', async () => {
      const result = await controller.getAdDetail(
        mockUser,
        'meta_ads' as never,
        'ad-1',
        'facebook' as never,
        'feed' as never,
      );

      expect(service.getAdDetail).toHaveBeenCalledWith(
        organizationId,
        expect.objectContaining({
          brandId,
          channel: 'feed',
          id: 'ad-1',
          platform: 'facebook',
          source: 'meta_ads',
        }),
        mockUser,
      );
      expect(result).toEqual({ id: 'ad-1', title: 'Test Ad' });
    });
  });

  describe('getAdDetail owner tenant boundary', () => {
    const actor: User = { ...mockUser, isSuperAdmin: true };
    function readDetail(query: Record<string, string>) {
      const request = {
        method: 'GET',
        query,
        user: actor,
        context: { ...actor },
      };
      const originalContext = { ...request.context };
      const context = {
        getClass: () => AdsResearchController,
        getHandler: () => AdsResearchController.prototype.getAdDetail,
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext;
      const handle = vi.fn(() =>
        defer(() => controller.getAdDetail(actor, 'public', 'ad-1')),
      );
      return { request, originalContext, handle, context };
    }

    it('marks ad detail owner-bound', () => {
      expect(
        Reflect.getMetadata(
          TENANT_READ_POLICY,
          AdsResearchController.prototype.getAdDetail,
        ),
      ).toBe('owner');
    });

    it('refuses foreign selection before public patterns, credentials or provider dispatch', () => {
      const { context, handle } = readDetail({
        organizationId: testId('org', 2),
      });
      expect(() =>
        new TenantContextInterceptor().intercept(context, { handle }),
      ).toThrow(ForbiddenException);
      expect(handle).not.toHaveBeenCalled();
      expect(service.getAdDetail).not.toHaveBeenCalled();
    });

    it.each<Record<string, string>>([{}, { organizationId }])(
      'preserves owner dispatch for %j',
      async (query) => {
        service.getAdDetail.mockImplementation(async (org: string) => {
          expect(getTenantContext()?.organizationId).toBe(org);
          return { id: 'ad-1', title: 'Test Ad' };
        });
        const { request, originalContext, context, handle } = readDetail(query);
        await expect(
          firstValueFrom(
            new TenantContextInterceptor().intercept(context, { handle }),
          ),
        ).resolves.toEqual({ id: 'ad-1', title: 'Test Ad' });
        expect(service.getAdDetail).toHaveBeenCalledWith(
          organizationId,
          {
            adAccountId: undefined,
            brandId,
            channel: undefined,
            credentialId: undefined,
            id: 'ad-1',
            loginCustomerId: undefined,
            platform: undefined,
            source: 'public',
          },
          actor,
        );
        expect(request.user).toBe(actor);
        expect(request.context).toEqual(originalContext);
      },
    );
  });

  describe('generateAdPack', () => {
    it('should generate ad pack with organization scope', async () => {
      const body = { adId: 'ad-1', source: 'meta_ads' as never };
      const result = await controller.generateAdPack(mockUser, body);

      expect(service.generateAdPack).toHaveBeenCalledWith(
        organizationId,
        expect.objectContaining({ adId: 'ad-1', brandId, source: 'meta_ads' }),
        mockUser,
      );
      expect(result).toEqual({ adPack: { headlines: [] } });
    });
  });

  describe('createRemixWorkflow', () => {
    it('should create remix workflow with org and user metadata', async () => {
      const body = { adId: 'ad-1', source: 'meta_ads' as never };
      const result = await controller.createRemixWorkflow(mockUser, body);

      expect(result).toEqual({ workflowId: 'wf-1' });
      expect(service.createRemixWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          adId: 'ad-1',
          brandId,
          organizationId,
          source: 'meta_ads',
          userId,
        }),
        mockUser,
      );
    });

    it('rejects a foreign-brand remix before calling the service', async () => {
      await expect(
        controller.createRemixWorkflow(mockUser, {
          adId: 'ad-1',
          brandId: foreignBrandId,
          source: 'public',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(service.createRemixWorkflow).not.toHaveBeenCalled();
    });
  });

  describe('importPublicAd', () => {
    it("imports into the caller's brand as the caller", async () => {
      const result = await controller.importPublicAd(mockUser, {
        adId: 'ad-1',
      });

      expect(importService.importPublicAd).toHaveBeenCalledWith(
        organizationId,
        { adId: 'ad-1', brandId, userId },
      );
      expect(result.ingredientIds).toEqual(['ing-1']);
    });

    it('refuses a foreign brand before copying anything', async () => {
      await expect(
        controller.importPublicAd(mockUser, {
          adId: 'ad-1',
          brandId: foreignBrandId,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(importService.importPublicAd).not.toHaveBeenCalled();
    });

    it('refuses a brand of another organization', async () => {
      await expect(
        controller.importPublicAd(mockUser, {
          adId: 'ad-1',
          brandId: otherOrganizationBrandId,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(importService.importPublicAd).not.toHaveBeenCalled();
    });

    it('needs a brand to import into', async () => {
      await expect(
        controller.importPublicAd(
          { organizationId, userId } as unknown as User,
          { adId: 'ad-1' },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(importService.importPublicAd).not.toHaveBeenCalled();
    });
  });

  describe('prepareCampaignForReview', () => {
    it('should prepare campaign with org and user metadata', async () => {
      const body = {
        adId: 'ad-1',
        campaignName: 'Spring Campaign',
        dailyBudget: 50,
        source: 'meta_ads' as never,
      };

      const result = await controller.prepareCampaignForReview(mockUser, body);

      expect(result).toEqual({ campaignId: 'camp-1' });
      expect(service.prepareCampaignForReview).toHaveBeenCalledWith(
        expect.objectContaining({
          adId: 'ad-1',
          brandId,
          campaignName: 'Spring Campaign',
          dailyBudget: 50,
          organizationId,
          source: 'meta_ads',
          userId,
        }),
        mockUser,
      );
    });
  });

  describe('a brand of another organization in the request body', () => {
    const adBody = {
      adId: 'ad-1',
      brandId: otherOrganizationBrandId,
      source: 'public' as const,
    };

    it('refuses an ad pack and generates nothing', async () => {
      await expect(
        controller.generateAdPack(mockUser, adBody),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(service.generateAdPack).not.toHaveBeenCalled();
    });

    it('refuses a remix workflow and stores no workflow', async () => {
      await expect(
        controller.createRemixWorkflow(mockUser, adBody),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(service.createRemixWorkflow).not.toHaveBeenCalled();
    });

    it('refuses launch prep and prepares nothing', async () => {
      await expect(
        controller.prepareCampaignForReview(mockUser, adBody),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(service.prepareCampaignForReview).not.toHaveBeenCalled();
    });
  });

  describe('listWatchlistReadiness', () => {
    it('reports every watched platform, including the blocked ones (#3537)', async () => {
      const result = await controller.listWatchlistReadiness({
        organizationId: 'org-1',
      } as User);

      expect(providerRegistry.getReadiness).toHaveBeenCalledWith('org-1');
      expect(result).toEqual([
        {
          available: true,
          blockers: [],
          documentationUrl: 'https://www.facebook.com/ads/library/',
          platform: 'meta',
          provider: 'meta_ads_library',
          status: 'available',
        },
        {
          available: false,
          blockers: ['google_ads_transparency_contract_fixtures_missing'],
          documentationUrl: 'https://adstransparency.google.com/',
          platform: 'youtube',
          provider: 'google_ads_transparency_center',
          status: 'unavailable',
        },
      ]);
    });
  });
});
