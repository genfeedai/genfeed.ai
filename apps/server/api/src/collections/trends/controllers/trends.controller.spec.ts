import { TenantContextInterceptor } from '@api/helpers/interceptors/tenant-context/tenant-context.interceptor';
import { TENANT_READ_POLICY } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { getTenantContext } from '@libs/prisma/tenant-context';
import type { ExecutionContext } from '@nestjs/common';
import { defer, firstValueFrom } from 'rxjs';

vi.mock('@api/helpers/utils/response/response.util', () => ({
  returnBadRequest: vi.fn((response) => {
    throw { response, status: 400 };
  }),
  returnNotFound: vi.fn((type, id) => ({
    errors: [
      { detail: `${type} ${id} not found`, status: '404', title: 'Not Found' },
    ],
  })),
  serializeCollection: vi.fn((_req, _serializer, data) => ({
    data: data.docs || data,
  })),
  serializeSingle: vi.fn((_req, _serializer, data) => ({ data })),
}));

import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { TrendsController } from '@api/collections/trends/controllers/trends.controller';
import { TrendsDiscoveryController } from '@api/collections/trends/controllers/trends-discovery.controller';
import {
  GenerateTrendIdeasDto,
  Platform,
} from '@api/collections/trends/dto/trend-ideas.dto';
import { TrendsService } from '@api/collections/trends/services/trends.service';
import { testId } from '@helpers/testing/test-id.helper';
import type { Request } from 'express';

describe('TrendsController', () => {
  let controller: TrendsController;
  let discoveryController: TrendsDiscoveryController;
  let trendsService: TrendsService;
  let creditsUtilsService: {
    checkOrganizationCreditsAvailable: ReturnType<typeof vi.fn>;
    getOrganizationCreditsBalance: ReturnType<typeof vi.fn>;
  };
  let modelsService: {
    findOne: ReturnType<typeof vi.fn>;
    findOneSelect: ReturnType<typeof vi.fn>;
  };
  let brandsService: {
    findOne: ReturnType<typeof vi.fn>;
    findOneSelect: ReturnType<typeof vi.fn>;
  };
  let membersService: {
    findOne: ReturnType<typeof vi.fn>;
    findOneSelect: ReturnType<typeof vi.fn>;
  };
  let apiKeysService: {
    findOne: ReturnType<typeof vi.fn>;
    findOneSelect: ReturnType<typeof vi.fn>;
  };

  const mockTrend = {
    growthRate: 150,
    lastUpdated: new Date(),
    mentions: 12500,
    platform: Platform.TWITTER,
    topic: 'AI Development',
    viralityScore: 85,
  };

  const mockUser = {
    id: 'user_123',
    brandId: testId('brand'),
    organizationId: testId('org'),
    userId: testId('user'),
  } as unknown as User;

  const mockReq = {} as Request;
  const runScan = vi.fn();

  const mockTrendsService = {
    fetchAndCacheHashtags: vi.fn(),
    fetchAndCacheSounds: vi.fn(),
    fetchAndCacheViralVideos: vi.fn(),
    generateContentIdeas: vi.fn(),
    getCorpusFreshnessHealth: vi.fn(),
    getPromptReferencePacks: vi.fn(),
    getReferenceCorpus: vi.fn(),
    getTopReferenceAccounts: vi.fn(),
    getTrendContent: vi.fn(),
    noteBrandRead: vi.fn(),
    getTrendingHashtags: vi.fn(),
    getTrendingSounds: vi.fn(),
    getTrendSourceItems: vi.fn(),
    getTrendById: vi.fn(),
    getTrends: vi.fn(),
    getTrendsDiscovery: vi.fn(),
    getTrendsWithAccessControl: vi.fn(),
    getViralLeaderboard: vi.fn(),
    getViralVideos: vi.fn(),
    refreshTrends: vi.fn(),
    analyzeTrendPatterns: vi.fn(),
    getRelatedTrends: vi.fn(),
  };

  const mockTrendPreferencesService = {
    getPreferences: vi.fn(),
    savePreferences: vi.fn(),
  };

  beforeEach(async () => {
    creditsUtilsService = {
      checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true),
      getOrganizationCreditsBalance: vi.fn(),
    };
    modelsService = {
      findOne: vi.fn().mockResolvedValue({
        pricing: { input: 1, output: 1 },
      }),
      findOneSelect: delegateFindOneSelect(),
    };
    brandsService = {
      findOne: vi.fn().mockResolvedValue({
        id: mockUser.brandId,
        label: 'Mock Brand',
      }),
      findOneSelect: delegateFindOneSelect(),
    };
    membersService = {
      findOne: vi.fn().mockResolvedValue(null),
      findOneSelect: delegateFindOneSelect(),
    };
    apiKeysService = {
      findOne: vi.fn(),
      findOneSelect: delegateFindOneSelect(),
    };
    runScan.mockImplementation((_input: unknown, run: () => Promise<unknown>) =>
      run(),
    );
    controller = new TrendsController(
      mockTrendsService as never,
      mockTrendPreferencesService as never,
      creditsUtilsService as never,
      modelsService as never,
      brandsService as never,
      membersService as never,
      apiKeysService as never,
      { runScan } as never,
    );
    discoveryController = new TrendsDiscoveryController(
      mockTrendsService as never,
    );
    trendsService = mockTrendsService as never;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('getPreferences tenant selection', () => {
    const selectedOrg = testId('org', 2);
    const selectedBrand = testId('brand', 2);
    const actor: User = {
      id: testId('user'),
      userId: testId('user'),
      organizationId: testId('org'),
      brandId: testId('brand'),
      isSuperAdmin: true,
    };

    function readPreferences(query: Record<string, string>, user = actor) {
      const request = {
        method: 'GET',
        query,
        user,
        context: { ...user },
      };
      const originalContext = { ...request.context };
      const context = {
        getClass: () => TrendsController,
        getHandler: () => TrendsController.prototype.getPreferences,
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext;
      const handle = vi.fn(() => defer(() => controller.getPreferences(user)));
      const result = firstValueFrom(
        new TenantContextInterceptor().intercept(context, { handle }),
      );
      return { result, handle, request, originalContext };
    }

    it('marks the actual wrapped preferences handler selected', () => {
      expect(
        Reflect.getMetadata(
          TENANT_READ_POLICY,
          TrendsController.prototype.getPreferences,
        ),
      ).toBe('selected');
    });

    it.each<{
      query: Record<string, string>;
      org: string | undefined;
      brand: string | undefined;
    }>([
      { query: {}, org: actor.organizationId, brand: actor.brandId },
      {
        query: { organizationId: testId('org') },
        org: actor.organizationId,
        brand: actor.brandId,
      },
      {
        query: { organizationId: selectedOrg },
        org: selectedOrg,
        brand: undefined,
      },
      {
        query: { organizationId: selectedOrg, brandId: selectedBrand },
        org: selectedOrg,
        brand: selectedBrand,
      },
      {
        query: { brandId: selectedBrand },
        org: actor.organizationId,
        brand: selectedBrand,
      },
    ])(
      'matches selected data and Prisma scope for $query',
      async ({ query, org, brand }) => {
        mockTrendPreferencesService.getPreferences.mockImplementation(
          async (organizationId: string, brandId: string | undefined) => {
            expect(getTenantContext()?.organizationId).toBe(organizationId);
            expect(organizationId).toBe(org);
            expect(brandId).toBe(brand);
            return { categories: ['news'], autoRequeueWinners: false };
          },
        );
        const { result, request, originalContext } = readPreferences(query);
        await expect(result).resolves.toEqual({
          preferences: {
            autoRequeueWinners: false,
            categories: ['news'],
            hashtags: [],
            keywords: [],
            platforms: [],
          },
        });
        expect(mockTrendPreferencesService.getPreferences).toHaveBeenCalledWith(
          org,
          brand,
        );
        expect(request.user).toBe(actor);
        expect(request.context).toEqual(originalContext);
      },
    );

    it('preserves missing organization without calling preferences', async () => {
      const user: User = {
        id: actor.id,
        userId: actor.userId,
        organizationId: '',
        brandId: '',
      };
      await expect(readPreferences({}, user).result).resolves.toEqual({
        preferences: null,
      });
      expect(mockTrendPreferencesService.getPreferences).not.toHaveBeenCalled();
    });

    it('preserves the organization-level null fallback', async () => {
      mockTrendPreferencesService.getPreferences.mockResolvedValue(null);
      await expect(
        readPreferences({ organizationId: selectedOrg }).result,
      ).resolves.toEqual({ preferences: null });
      expect(mockTrendPreferencesService.getPreferences).toHaveBeenCalledWith(
        selectedOrg,
        undefined,
      );
    });

    it('refuses a foreign preference selection for a member before downstream reads', () => {
      const member: User = { ...actor, isSuperAdmin: false };
      expect(() =>
        readPreferences({ organizationId: selectedOrg }, member),
      ).toThrow('Tenant selection is not allowed');
      expect(mockTrendPreferencesService.getPreferences).not.toHaveBeenCalled();
    });

    it('isolates concurrent preferences without changing original identity', async () => {
      const scopes: Array<[string, string | undefined]> = [];
      mockTrendPreferencesService.getPreferences.mockImplementation(
        async (organizationId: string, brandId: string | undefined) => {
          await Promise.resolve();
          expect(getTenantContext()?.organizationId).toBe(organizationId);
          scopes.push([organizationId, brandId]);
          return null;
        },
      );
      await Promise.all([
        readPreferences({ organizationId: selectedOrg, brandId: selectedBrand })
          .result,
        readPreferences({}).result,
      ]);
      expect(scopes).toEqual(
        expect.arrayContaining([
          [selectedOrg, selectedBrand],
          [actor.organizationId, actor.brandId],
        ]),
      );
      expect(actor.organizationId).toBe(testId('org'));
      expect(actor.brandId).toBe(testId('brand'));
    });
  });

  describe('getTrends', () => {
    it('should return trends with access control', async () => {
      const mockResult = {
        connectedPlatforms: ['twitter'],
        lockedPlatforms: ['instagram', 'tiktok'],
        trends: [mockTrend],
      };

      mockTrendsService.getTrendsWithAccessControl.mockResolvedValue(
        mockResult,
      );

      const result = await controller.getTrends(
        mockReq,
        mockUser,
        'twitter',
        'false',
      );

      expect(trendsService.noteBrandRead).toHaveBeenCalledWith(
        mockUser.organizationId,
        mockUser.brandId,
      );
      expect(trendsService.getTrendsWithAccessControl).toHaveBeenCalledWith(
        mockUser.organizationId,
        mockUser.brandId,
        'twitter',
      );
      expect(result).toBeDefined();
      expect(result).toHaveProperty('data');
      expect(result.data).toEqual(mockResult.trends);
    });

    describe('POST /trends/refresh as one trends scan (#11623)', () => {
      it('refreshes inside a scan for the caller brand', async () => {
        mockTrendsService.refreshTrends.mockResolvedValue([mockTrend]);

        const result = await controller.refreshTrends(mockUser);

        expect(runScan).toHaveBeenCalledWith(
          {
            library: 'trends',
            organizationId: mockUser.organizationId,
            subjectKey: mockUser.brandId,
          },
          expect.any(Function),
        );
        expect(result).toEqual({
          count: 1,
          message: 'Trends refreshed successfully',
          success: true,
        });
      });

      it('leaves the current trends alone when the scan is refused', async () => {
        const refusal = new Error('Scan limit reached');
        runScan.mockRejectedValue(refusal);

        await expect(controller.refreshTrends(mockUser)).rejects.toBe(refusal);

        expect(mockTrendsService.refreshTrends).not.toHaveBeenCalled();
      });
    });

    it('rejects refresh on trend reads without starting ingestion', async () => {
      const mockResult = {
        connectedPlatforms: ['twitter'],
        lockedPlatforms: [],
        trends: [mockTrend],
      };

      mockTrendsService.refreshTrends.mockResolvedValue([mockTrend]);
      mockTrendsService.getTrendsWithAccessControl.mockResolvedValue(
        mockResult,
      );

      await expect(
        controller.getTrends(mockReq, mockUser, 'twitter', 'true'),
      ).rejects.toThrow('Use POST /trends/refresh');
      expect(trendsService.refreshTrends).not.toHaveBeenCalled();
    });
  });

  describe('getTrendsDiscovery', () => {
    it('should return plain discovery payload with summary and trends', async () => {
      const mockResult = {
        connectedPlatforms: ['twitter'],
        lockedPlatforms: ['instagram', 'tiktok'],
        trends: [mockTrend],
      };

      mockTrendsService.getTrendsDiscovery.mockResolvedValue(mockResult);

      const result = await discoveryController.getTrendsDiscovery(
        mockUser,
        'twitter',
        undefined,
      );

      expect(trendsService.getTrendsDiscovery).toHaveBeenCalledWith(
        mockUser.organizationId,
        mockUser.brandId,
        'twitter',
        undefined,
        undefined,
      );
      expect(result).toEqual({
        summary: {
          connectedPlatforms: ['twitter'],
          lockedPlatforms: ['instagram', 'tiktok'],
          totalTrends: 1,
        },
        trends: [mockTrend],
      });
    });

    it('rejects refresh on discovery reads without starting ingestion', async () => {
      const mockResult = {
        connectedPlatforms: ['twitter'],
        lockedPlatforms: [],
        trends: [mockTrend],
      };

      mockTrendsService.refreshTrends.mockResolvedValue([mockTrend]);
      mockTrendsService.getTrendsDiscovery.mockResolvedValue(mockResult);

      await expect(
        discoveryController.getTrendsDiscovery(mockUser, undefined, 'true'),
      ).rejects.toThrow('Use POST /trends/refresh');
      expect(trendsService.refreshTrends).not.toHaveBeenCalled();
    });
  });

  describe('getTrendContent', () => {
    it('should return a plain content payload with summary and items', async () => {
      const mockResult = {
        connectedPlatforms: ['twitter'],
        items: [
          {
            contentRank: 100,
            contentType: 'tweet',
            id: 'content-1',
            matchedTrends: ['#AIAgents'],
            platform: Platform.TWITTER,
            requiresAuth: false,
            sourcePreviewState: 'live',
            sourceUrl: 'https://x.com/builder/status/1',
            text: 'Actual tweet content',
            trendId: 'trend-1',
            trendMentions: 20000,
            trendTopic: '#AIAgents',
            trendViralityScore: 90,
          },
        ],
        lockedPlatforms: ['instagram'],
      };

      mockTrendsService.getTrendContent.mockResolvedValue(mockResult);

      const result = await discoveryController.getTrendContent(
        mockUser,
        'twitter',
        '12',
        undefined,
      );

      expect(trendsService.getTrendContent).toHaveBeenCalledWith(
        mockUser.organizationId,
        mockUser.brandId,
        {
          limit: 12,
          platform: Platform.TWITTER,
          refresh: false,
        },
      );
      expect(result).toEqual({
        items: mockResult.items,
        summary: {
          connectedPlatforms: ['twitter'],
          lockedPlatforms: ['instagram'],
          totalItems: 1,
          totalTrends: 1,
        },
      });
    });

    it('rejects refresh on content reads without starting preview fetches', async () => {
      await expect(
        discoveryController.getTrendContent(
          mockUser,
          undefined,
          undefined,
          'true',
        ),
      ).rejects.toThrow('Use POST /trends/refresh');
      expect(trendsService.getTrendContent).not.toHaveBeenCalled();
      expect(trendsService.refreshTrends).not.toHaveBeenCalled();
    });
  });

  describe('getReferenceCorpus', () => {
    it('should return the historical reference corpus payload', async () => {
      mockTrendsService.getReferenceCorpus.mockResolvedValue({
        items: [
          {
            authorHandle: 'builder',
            canonicalUrl: 'https://x.com/builder/status/1',
            contentType: 'tweet',
            currentEngagementTotal: 1200,
            firstSeenAt: '2026-03-25T00:00:00.000Z',
            id: 'ref-1',
            lastSeenAt: '2026-03-25T00:00:00.000Z',
            latestTrendMentions: 12000,
            latestTrendViralityScore: 80,
            matchedTrendTopics: ['#AIAgents'],
            platform: Platform.TWITTER,
            remixCount: 2,
            sourceClassification: {
              capturedAt: '2026-03-25T00:00:00.000Z',
              confidence: 'medium',
              freshnessWindowDays: 2,
              intendedUse: 'organic_trend_discovery',
              sourceKind: 'public_platform_reference',
              sourceLabel: 'X / Twitter',
              sourceTopic: '#AIAgents',
            },
            sourcePreviewState: 'live',
          },
        ],
        totalReferences: 1,
      });

      const result = await discoveryController.getReferenceCorpus(
        mockUser,
        'twitter',
        'trend-1',
        'builder',
        undefined,
        undefined,
        undefined,
        '15',
      );

      expect(trendsService.getReferenceCorpus).toHaveBeenCalledWith(
        mockUser.organizationId,
        mockUser.brandId,
        {
          authorHandle: 'builder',
          includePaidCreative: undefined,
          intendedUse: undefined,
          limit: 15,
          platform: Platform.TWITTER,
          sourceKind: undefined,
          trendId: 'trend-1',
        },
      );
      expect(result).toEqual({
        items: [
          expect.objectContaining({
            id: 'ref-1',
            sourceClassification: expect.objectContaining({
              sourceKind: 'public_platform_reference',
            }),
          }),
        ],
        summary: {
          totalReferences: 1,
        },
      });
    });

    it('passes explicit paid creative filters to the reference corpus service', async () => {
      mockTrendsService.getReferenceCorpus.mockResolvedValue({
        items: [],
        totalReferences: 0,
      });

      await discoveryController.getReferenceCorpus(
        mockUser,
        undefined,
        undefined,
        undefined,
        'paid_creative_reference',
        'paid_creative_analysis',
        'true',
        '10',
      );

      expect(trendsService.getReferenceCorpus).toHaveBeenCalledWith(
        mockUser.organizationId,
        mockUser.brandId,
        {
          authorHandle: undefined,
          includePaidCreative: true,
          intendedUse: 'paid_creative_analysis',
          limit: 10,
          platform: undefined,
          sourceKind: 'paid_creative_reference',
          trendId: undefined,
        },
      );
    });

    it('rejects unknown source classification filters', async () => {
      await expect(
        discoveryController.getReferenceCorpus(
          mockUser,
          undefined,
          undefined,
          undefined,
          'unknown_kind',
          undefined,
          undefined,
          '10',
        ),
      ).rejects.toThrow('Unknown trend source kind: unknown_kind');
    });
  });

  describe('getPromptReferencePacks', () => {
    it('should return prompt-ready packs scoped by platform, intent, and type', async () => {
      mockTrendsService.getPromptReferencePacks.mockResolvedValue({
        packs: [
          {
            confidence: 'medium',
            constraints: [],
            contentIntent: 'organic_trend_discovery',
            examples: ['Hook angle: AI tools clip'],
            freshness: {
              expiredSourceIds: [],
              freshnessWindowDays: 2,
              regenerateAfter: '2026-06-14T00:00:00.000Z',
              staleSourceIds: [],
              status: 'fresh',
            },
            id: 'prompt-pack:hooks:tiktok:abc123',
            instructions: [],
            metadata: {
              contentTypes: ['video'],
              generatedAt: '2026-06-13T00:00:00.000Z',
              matchedTopics: ['ai tools'],
              sourceCount: 1,
              sourceKinds: ['public_platform_reference'],
            },
            regeneration: {
              cacheKey: 'abc123',
              sourceFingerprint: 'ref_tiktok',
              trigger: 'cache_key_changed',
            },
            sourceReferenceIds: ['ref_tiktok'],
            sources: [],
            summary: 'Reusable hook patterns from 1 reference.',
            targetPlatform: 'tiktok',
            title: 'Hooks pack from tiktok',
            type: 'hooks',
          },
        ],
        summary: {
          availableTypes: ['hooks'],
          contentIntent: 'organic_trend_discovery',
          generatedAt: '2026-06-13T00:00:00.000Z',
          skippedSources: 0,
          targetPlatform: 'tiktok',
          totalPacks: 1,
          totalSources: 1,
        },
      });

      const result = await discoveryController.getPromptReferencePacks(
        mockUser,
        'tiktok',
        'organic_trend_discovery',
        'hooks,unsupported',
        '8',
      );

      expect(trendsService.getPromptReferencePacks).toHaveBeenCalledWith(
        mockUser.organizationId,
        mockUser.brandId,
        {
          intent: 'organic_trend_discovery',
          limit: 8,
          platform: 'tiktok',
          types: ['hooks'],
        },
      );
      expect(result).toEqual(
        expect.objectContaining({
          packs: [
            expect.objectContaining({
              id: 'prompt-pack:hooks:tiktok:abc123',
              type: 'hooks',
            }),
          ],
          summary: expect.objectContaining({
            totalPacks: 1,
          }),
        }),
      );
    });
  });

  describe('getTopReferenceAccounts', () => {
    it('should return ranked accounts for remix research', async () => {
      mockTrendsService.getTopReferenceAccounts.mockResolvedValue({
        accounts: [
          {
            authorHandle: 'builder',
            avgTrendViralityScore: 77,
            brandRemixCount: 4,
            platform: Platform.TWITTER,
            referenceCount: 6,
            totalEngagement: 8000,
          },
        ],
        totalAccounts: 1,
      });

      const result = await discoveryController.getTopReferenceAccounts(
        mockUser,
        'twitter',
        '8',
      );

      expect(trendsService.getTopReferenceAccounts).toHaveBeenCalledWith(
        mockUser.organizationId,
        mockUser.brandId,
        {
          limit: 8,
          platform: Platform.TWITTER,
        },
      );
      expect(result).toEqual({
        accounts: [
          expect.objectContaining({
            authorHandle: 'builder',
          }),
        ],
        summary: {
          totalAccounts: 1,
        },
      });
    });
  });

  describe('getCorpusFreshnessHealth', () => {
    it('should return corpus freshness health with platform filters', async () => {
      const health = {
        generatedAt: '2026-06-30T08:00:00.000Z',
        providerFailures: [],
        segments: [],
        status: 'healthy',
        summary: {
          activeTrends: 4,
          failingProviders: 0,
          freshSegments: 2,
          platforms: ['tiktok'],
          referenceRecords: 12,
          staleSegments: 0,
          totalSegments: 2,
        },
        thresholds: {
          defaultFreshnessWindowDaysBySourceKind: {
            manual_curated_reference: 30,
            owned_brand_reference: 30,
            paid_creative_reference: 14,
            public_platform_reference: 7,
          },
          recordLimits: {
            referenceRecords: 5000,
            trends: 2000,
          },
          sourcePreviewStaleAfterDays: 3,
        },
      };
      mockTrendsService.getCorpusFreshnessHealth.mockResolvedValue(health);

      const result = await discoveryController.getCorpusFreshnessHealth(
        mockUser,
        'tiktok',
      );

      expect(trendsService.getCorpusFreshnessHealth).toHaveBeenCalledWith({
        isPlatformAdmin: false,
        organizationId: mockUser.organizationId,
        platform: 'tiktok',
      });
      expect(result).toEqual(health);
    });

    it('requests the global cross-org view for platform admins', async () => {
      mockTrendsService.getCorpusFreshnessHealth.mockResolvedValue({
        generatedAt: '2026-06-30T08:00:00.000Z',
        providerFailures: [],
        segments: [],
        status: 'healthy',
        summary: {},
      });
      const adminUser = {
        id: 'admin_1',
        isSuperAdmin: true,
        organizationId: testId('org'),
      } as unknown as User;

      await discoveryController.getCorpusFreshnessHealth(adminUser, undefined);

      expect(trendsService.getCorpusFreshnessHealth).toHaveBeenCalledWith({
        isPlatformAdmin: true,
        organizationId: adminUser.organizationId,
        platform: undefined,
      });
    });
  });

  describe('getTrendIdeas', () => {
    /** A request whose text charge is settled once the model has answered. */
    const deferredRequest = () =>
      ({ creditsConfig: { amount: 0, deferred: true } }) as unknown as Request;
    const openCharge = { creditsConfig: { amount: 0, deferred: true } };

    it.each(OUTSIDE_CALLERS)(
      'refuses ideas from YouTube trends for %s',
      async (_name, caller) => {
        const request = deferredRequest();
        mockTrendsService.getTrends.mockResolvedValue([mockTrend]);
        await expect(
          runWithActionOrigin(caller, () =>
            controller.getTrendIdeas(request, mockUser, {
              limit: 1,
              platform: Platform.YOUTUBE,
            }),
          ),
        ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
        expect(request).toEqual(openCharge);
      },
    );

    it.each([[2], [2, 3]])(
      'charges the sum a successful generation reported: %j',
      async (...amounts: number[]) => {
        const request = deferredRequest();
        mockTrendsService.getTrends.mockResolvedValue([mockTrend]);
        mockTrendsService.generateContentIdeas.mockImplementationOnce(
          async (_trends, _limit, onBilling) => {
            for (const amount of amounts) onBilling(amount);
            return new Map([['twitter', []]]);
          },
        );
        await controller.getTrendIdeas(request, mockUser, { limit: 1 });
        expect(request).toMatchObject({
          creditsConfig: {
            amount: amounts.reduce((sum, amount) => sum + amount, 0),
            deferred: false,
          },
        });
      },
    );
    it('propagates rejected generation and leaves the charge open', async () => {
      const error = new Error('invalid structured output');
      const request = deferredRequest();
      mockTrendsService.getTrends.mockResolvedValue([mockTrend]);
      mockTrendsService.generateContentIdeas.mockImplementationOnce(
        async (_trends, _limit, onBilling) => {
          onBilling(2);
          onBilling(3);
          throw error;
        },
      );
      await expect(
        controller.getTrendIdeas(request, mockUser, { limit: 1 }),
      ).rejects.toBe(error);
      expect(request).toEqual(openCharge);
    });

    it('should generate content ideas from trends', async () => {
      const query: GenerateTrendIdeasDto = {
        limit: 10,
        platform: Platform.TWITTER,
      };

      const mockIdeasMap = new Map([
        [
          'twitter',
          [
            {
              description: 'Content idea based on trending topic',
              title: 'AI Development in 2025',
            },
          ],
        ],
      ]);

      mockTrendsService.getTrends.mockResolvedValue([mockTrend]);
      mockTrendsService.generateContentIdeas.mockResolvedValue(mockIdeasMap);

      const result = await controller.getTrendIdeas(mockReq, mockUser, query);

      expect(trendsService.getTrends).toHaveBeenCalledWith(
        mockUser.organizationId,
        mockUser.brandId,
        query.platform,
        {
          allowFetchIfMissing: false,
        },
      );
      expect(trendsService.generateContentIdeas).toHaveBeenCalledWith(
        [mockTrend],
        query.limit,
        expect.any(Function),
        { description: undefined, label: 'Mock Brand', text: undefined },
        undefined,
      );
      expect(result.success).toBe(true);
      expect(result.ideas).toBeDefined();
    });

    // #5375: BYOK — when the guard already granted a bypass, the platform
    // credits floor check is skipped and the resolved key reaches dispatch.
    it('skips the credits preflight and forwards the resolved BYOK key when the guard bypassed', async () => {
      const query: GenerateTrendIdeasDto = {
        limit: 10,
        platform: Platform.TWITTER,
      };
      const byokReq = {
        creditsConfig: {
          byokApiKeyOverride: 'org-openrouter-key',
          isByokBypass: true,
        },
      } as unknown as Request;

      mockTrendsService.getTrends.mockResolvedValue([mockTrend]);
      mockTrendsService.generateContentIdeas.mockResolvedValue(new Map());

      await controller.getTrendIdeas(byokReq, mockUser, query);

      // getDefaultTextMinimumCredits(modelsService) backs the preflight; the
      // whole preflight block — including this lookup — is skipped when the
      // guard already granted a BYOK bypass.
      expect(modelsService.findOne).not.toHaveBeenCalled();
      expect(trendsService.generateContentIdeas).toHaveBeenCalledWith(
        [mockTrend],
        query.limit,
        expect.any(Function),
        expect.any(Object),
        'org-openrouter-key',
      );
    });

    it('still runs the credits preflight when the guard did not bypass', async () => {
      const query: GenerateTrendIdeasDto = {
        limit: 10,
        platform: Platform.TWITTER,
      };

      mockTrendsService.getTrends.mockResolvedValue([mockTrend]);
      mockTrendsService.generateContentIdeas.mockResolvedValue(new Map());

      await controller.getTrendIdeas(mockReq, mockUser, query);

      expect(modelsService.findOne).toHaveBeenCalled();
    });

    describe('brand resolution (#5292 — no "any brand in this org" fallback for API keys)', () => {
      beforeEach(() => {
        mockTrendsService.getTrends.mockResolvedValue([mockTrend]);
        mockTrendsService.generateContentIdeas.mockResolvedValue(
          new Map([['twitter', []]]),
        );
      });

      function stubValidBrands(validBrandIds: readonly string[]): void {
        brandsService.findOne.mockImplementation(
          async (query: { id?: unknown; organizationId?: unknown }) => {
            if (
              typeof query.id === 'string' &&
              validBrandIds.includes(query.id) &&
              query.organizationId === mockUser.organizationId
            ) {
              return { id: query.id, label: 'Mock Brand' };
            }
            return null;
          },
        );
      }

      it('resolves an API-key caller\'s brand from the key\'s validated defaultBrandId, never the ambient "any org brand" convenience', async () => {
        stubValidBrands(['key-default-brand']);
        const apiKeyUser = {
          ...mockUser,
          apiKeyId: 'apikey-1',
          isApiKey: true,
          brandId: 'any-org-brand-ambient-fallback',
        } as unknown as User;
        apiKeysService.findOne.mockResolvedValue({
          defaultBrandId: 'key-default-brand',
        });

        await controller.getTrendIdeas(mockReq, apiKeyUser, {
          limit: 10,
          platform: Platform.TWITTER,
        });

        expect(apiKeysService.findOne).toHaveBeenCalledWith({
          id: 'apikey-1',
        });
        expect(trendsService.getTrends).toHaveBeenCalledWith(
          mockUser.organizationId,
          'key-default-brand',
          'twitter',
          { allowFetchIfMissing: false },
        );
      });

      it("falls back to the key owner's member currentBrandId when the key has no valid default brand", async () => {
        stubValidBrands(['owner-current-brand']);
        const apiKeyUser = {
          ...mockUser,
          apiKeyId: 'apikey-1',
          isApiKey: true,
          brandId: 'any-org-brand-ambient-fallback',
        } as unknown as User;
        apiKeysService.findOne.mockResolvedValue({ defaultBrandId: null });
        membersService.findOne.mockResolvedValue({
          currentBrandId: 'owner-current-brand',
        });

        await controller.getTrendIdeas(mockReq, apiKeyUser, {
          limit: 10,
          platform: Platform.TWITTER,
        });

        expect(membersService.findOne).toHaveBeenCalledWith({
          organizationId: mockUser.organizationId,
          userId: mockUser.userId,
        });
        expect(trendsService.getTrends).toHaveBeenCalledWith(
          mockUser.organizationId,
          'owner-current-brand',
          'twitter',
          { allowFetchIfMissing: false },
        );
      });

      it('rejects an API-key caller whose key has no valid default brand and whose owner has no current brand — never widens to "any brand in the org"', async () => {
        stubValidBrands([]);
        const apiKeyUser = {
          ...mockUser,
          apiKeyId: 'apikey-1',
          isApiKey: true,
          brandId: 'any-org-brand-ambient-fallback',
        } as unknown as User;
        apiKeysService.findOne.mockResolvedValue({ defaultBrandId: null });
        membersService.findOne.mockResolvedValue(null);

        await expect(
          controller.getTrendIdeas(mockReq, apiKeyUser, {
            limit: 10,
            platform: Platform.TWITTER,
          }),
        ).rejects.toThrow(
          'brandId is required to generate trend ideas. Configure a default brand for this API key, or pass brandId explicitly.',
        );
        expect(trendsService.getTrends).not.toHaveBeenCalled();
      });
    });
  });

  describe('refreshTrends', () => {
    it('should refresh trends successfully', async () => {
      mockTrendsService.refreshTrends.mockResolvedValue([mockTrend]);

      const result = await controller.refreshTrends(mockUser);

      expect(trendsService.refreshTrends).toHaveBeenCalledWith(
        mockUser.organizationId,
        mockUser.brandId,
      );
      expect(result).toEqual({
        count: 1,
        message: 'Trends refreshed successfully',
        success: true,
      });
    });

    it('should handle errors when refreshing trends', async () => {
      mockTrendsService.refreshTrends.mockRejectedValue(new Error('API error'));

      await expect(controller.refreshTrends(mockUser)).rejects.toThrow(
        'API error',
      );
    });
  });

  describe('getTrendSources', () => {
    it('should return source items for a trend', async () => {
      mockTrendsService.getTrendSourceItems.mockResolvedValue([
        {
          contentType: 'video',
          id: 'source-1',
          platform: 'instagram',
          sourceUrl: 'https://instagram.com/p/test',
        },
      ]);

      const result = await controller.getTrendSources(mockUser, 'trend-1', '3');

      expect(trendsService.getTrendSourceItems).toHaveBeenCalledWith(
        'trend-1',
        mockUser.organizationId,
        3,
      );
      expect(result).toEqual({
        items: [
          {
            contentType: 'video',
            id: 'source-1',
            platform: 'instagram',
            sourceUrl: 'https://instagram.com/p/test',
          },
        ],
      });
    });
  });

  describe('getTrendById', () => {
    it('returns the trend, related trends, and analysis as JSON:API documents', async () => {
      mockTrendsService.getTrendById.mockResolvedValue(mockTrend);
      mockTrendsService.getRelatedTrends.mockResolvedValue([mockTrend]);
      mockTrendsService.analyzeTrendPatterns.mockResolvedValue({
        averageMentions: 100,
        averageViralityScore: 80,
        growthRate: 12,
        platform: mockTrend.platform,
        topic: mockTrend.topic,
        trendDirection: 'rising',
      });

      const result = await controller.getTrendById(
        mockReq,
        mockUser,
        'trend-1',
      );

      expect(trendsService.getTrendById).toHaveBeenCalledWith(
        'trend-1',
        mockUser.organizationId,
      );
      expect(trendsService.getRelatedTrends).toHaveBeenCalledWith(
        mockTrend.topic,
        mockTrend.platform,
        mockUser.organizationId,
        10,
      );
      expect(trendsService.analyzeTrendPatterns).toHaveBeenCalledWith(
        mockTrend.topic,
        mockTrend.platform,
        14,
      );
      // Both `trend` and `relatedTrends` are serialized -- they must come
      // back as JSON:API documents (a `data` envelope), not bare objects
      // or arrays. This is the contract the frontend service deserializes
      // with `deserializeResource`/`deserializeCollection`.
      expect(result.trend).toEqual({ data: mockTrend });
      expect(result.relatedTrends).toEqual({ data: [mockTrend] });
      expect(result.analysis).toEqual(
        expect.objectContaining({ trendDirection: 'rising' }),
      );
    });

    it('throws NotFoundException when the trend does not exist', async () => {
      mockTrendsService.getTrendById.mockResolvedValue(null);

      await expect(
        controller.getTrendById(mockReq, mockUser, 'missing-trend'),
      ).rejects.toThrow('Trend not found');
    });
  });
});
