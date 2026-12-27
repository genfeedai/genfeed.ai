import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ArticlesController } from '@api/collections/articles/controllers/articles.controller';
import type { Article } from '@api/collections/articles/schemas/article.schema';
import { ArticlesService } from '@api/collections/articles/services/articles.service';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { SubscriptionGuard } from '@api/helpers/guards/subscription/subscription.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { BrandCopyCheckService } from '@api/services/brand-copy-check/brand-copy-check.service';
import { ArticleCategory, AssetScope } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  isCrossOrgUnsafe,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import { BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

const { mockResolveBrandContext } = vi.hoisted(() => ({
  mockResolveBrandContext: vi.fn(),
}));

vi.mock('@api/collections/articles/utils/article-brand-context.util', () => ({
  resolveArticleBrandContext: mockResolveBrandContext,
}));

describe('ArticlesController', () => {
  let controller: ArticlesController;
  let service: ArticlesService;

  const mockPublicMetadata = {
    brand: testId('brand'),
    organization: testId('org'),
    user: testId('user'),
  };

  const mockUser = {
    brandId: mockPublicMetadata.brand,
    id: 'user_123',
    organizationId: mockPublicMetadata.organization,
    userId: mockPublicMetadata.user,
  } as unknown as User;

  const mockRequest = {
    originalUrl: '/api/articles',
    query: {},
  } as Request;

  const mockArticle = {
    brandId: mockPublicMetadata.brand,
    id: testId('article'),
    category: ArticleCategory.POST,
    content: 'This is the article content',
    createdAt: new Date(),
    isDeleted: false,
    label: 'Test Article',
    organizationId: mockPublicMetadata.organization,
    scope: AssetScope.USER,
    slug: 'test-article',
    status: 'draft',
    summary: 'A test article summary',
    tags: [],
    updatedAt: new Date(),
    userId: mockPublicMetadata.user,
  } as unknown as Article;

  const mockArticlesService = {
    create: vi.fn(),
    findAll: vi.fn(),
    findBySlug: vi.fn(),
    findOne: vi.fn(),
    getArticleVersions: vi.fn(),
    patch: vi.fn(),
    remove: vi.fn(),
    prisma: {},
    publicArticleScope: {
      resolveHandle: vi.fn(async (): Promise<string | null> => 'genfeedai'),
    },
    restoreArticleVersion: vi.fn(),
    update: vi.fn(),
  };

  // Preview-link minting reads both keys from config; each test sets whatever
  // it needs on top of this default.
  const mockConfigService = {
    get: vi.fn().mockReturnValue(undefined),
  };

  const brandCheck = {
    checkedRules: ['banned_wording', 'reader_copy'],
    receipt: { appliedPacks: [], brandOs: 'none' },
    ruleSetVersion: 'copy-check-1',
    status: 'needs_review',
    violations: [
      {
        detail: 'The article carries drafting notes.',
        offendingText: 'the placeholder [TODO]',
        rule: 'guardrail',
        ruleText: 'A published article contains reader copy and nothing else.',
      },
    ],
  };
  const mockBrandCheck = vi.fn(async () => brandCheck);

  const mockLoggerService = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockArticlesService.findAll.mockResolvedValue({ docs: [mockArticle] });
    mockConfigService.get.mockReturnValue(undefined);
    mockResolveBrandContext.mockImplementation(
      async (
        _prisma: unknown,
        _organizationId: string,
        activeBrandId: string,
      ) => activeBrandId,
    );

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ArticlesController],
      providers: [
        {
          provide: BrandAccessService,
          useValue: { assignedBrandLimit: vi.fn() },
        },
        {
          provide: ArticlesService,
          useValue: mockArticlesService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
        {
          provide: BrandCopyCheckService,
          useValue: { check: mockBrandCheck },
        },
      ],
    })
      .overrideGuard(BetterAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(SubscriptionGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(CreditsGuard)
      .useValue({ canActivate: () => true })
      .overrideInterceptor(CreditsInterceptor)
      .useValue({
        intercept: (_ctx: unknown, next: { handle: () => unknown }) =>
          next.handle(),
      })
      .compile();

    controller = module.get<ArticlesController>(ArticlesController);
    service = module.get<ArticlesService>(ArticlesService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findOne', () => {
    it('queries the canonical article id and enforces organization access', async () => {
      const articleId = mockArticle.id;

      await controller.findOne(mockRequest, mockUser, articleId);

      expect(service.findAll).toHaveBeenCalledWith(
        {
          where: {
            id: articleId,
            isDeleted: false,
            organizationId: mockPublicMetadata.organization,
            brandId: mockPublicMetadata.brand,
            OR: [
              { userId: mockPublicMetadata.user },
              { scope: 'ORGANIZATION' },
            ],
          },
        },
        { pagination: false },
      );
    });
  });

  describe('superadmin reads', () => {
    const superAdminRequest = {
      ...mockRequest,
      context: { isSuperAdmin: true },
    } as unknown as Request;

    it('reads another organization article outside the request tenant', async () => {
      let isCrossOrgDuringRead = false;
      mockArticlesService.findAll.mockImplementation(async () => {
        isCrossOrgDuringRead = isCrossOrgUnsafe();
        return { docs: [mockArticle] };
      });

      await runWithTenantContext(
        { organizationId: mockPublicMetadata.organization },
        () => controller.findOne(superAdminRequest, mockUser, mockArticle.id),
      );

      expect(isCrossOrgDuringRead).toBe(true);
    });

    it('does not look the named brand up in the superadmin organization', async () => {
      await controller.findOne(
        superAdminRequest,
        mockUser,
        mockArticle.id,
        testId('foreign-brand'),
      );

      expect(mockResolveBrandContext.mock.calls).toEqual([]);
    });

    it('keeps a regular member inside the request tenant', async () => {
      let isCrossOrgDuringRead = true;
      mockArticlesService.findAll.mockImplementation(async () => {
        isCrossOrgDuringRead = isCrossOrgUnsafe();
        return { docs: [mockArticle] };
      });

      await runWithTenantContext(
        { organizationId: mockPublicMetadata.organization },
        () => controller.findOne(mockRequest, mockUser, mockArticle.id),
      );

      expect(isCrossOrgDuringRead).toBe(false);
    });

    it('mints a preview link for any organization article as a superadmin', async () => {
      let isCrossOrgDuringRead = false;
      mockArticlesService.findOne.mockImplementation(async () => {
        isCrossOrgDuringRead = isCrossOrgUnsafe();
        return mockArticle;
      });
      mockConfigService.get.mockImplementation((key: string) =>
        key === 'GENFEEDAI_PUBLIC_URL'
          ? 'https://genfeed.ai/'
          : 'test-signing-key',
      );

      await runWithTenantContext(
        { organizationId: mockPublicMetadata.organization },
        () =>
          controller.createPreviewLink(
            superAdminRequest,
            mockUser,
            mockArticle.id,
          ),
      );

      expect(isCrossOrgDuringRead).toBe(true);
      expect(service.findOne).toHaveBeenCalledWith({
        id: mockArticle.id,
        isDeleted: false,
      });
    });
  });

  describe('getVersions', () => {
    it('should return article versions', async () => {
      const id = mockArticle.id;
      const versions = [
        { content: 'Version 1', createdAt: new Date(), promptId: '1' },
        { content: 'Version 2', createdAt: new Date(), promptId: '2' },
      ];

      mockArticlesService.getArticleVersions.mockResolvedValue(versions);

      const result = await controller.getVersions(id, mockUser);

      expect(service.getArticleVersions).toHaveBeenCalledWith(
        id,
        mockPublicMetadata.user,
        mockPublicMetadata.organization,
        mockPublicMetadata.brand,
      );
      expect(result).toEqual(versions);
    });
  });

  describe('patch (restore from version)', () => {
    it('should restore article version when restoreFromVersionId is set', async () => {
      const id = mockArticle.id;
      const promptId = 'prompt123';

      const restoredArticle = { ...mockArticle, content: 'Restored content' };
      mockArticlesService.restoreArticleVersion.mockResolvedValue(
        restoredArticle,
      );

      const result = await controller.patch(mockRequest, mockUser, id, {
        restoreFromVersionId: promptId,
      });

      expect(service.restoreArticleVersion).toHaveBeenCalledWith(
        id,
        promptId,
        mockPublicMetadata.user,
        mockPublicMetadata.organization,
        mockPublicMetadata.brand,
      );
      expect(service.update).not.toHaveBeenCalled();
      expect(result).toBeDefined();
    });
  });

  describe('brand check for agent-written articles', () => {
    const askedFor = {
      ...mockRequest,
      query: { brandCheck: 'true' },
    } as unknown as Request;

    it('returns the check in meta when the caller asks for it on create', async () => {
      mockArticlesService.create.mockResolvedValue(mockArticle);

      const result = await controller.create(askedFor, mockUser, {
        content: '<p>[TODO]</p>',
        label: 'New',
        slug: 'new',
        summary: 'Summary',
      });

      expect(result).toMatchObject({ meta: { brandCheck } });
    });

    it('returns the check in meta when the caller asks for it on update', async () => {
      mockArticlesService.update.mockResolvedValue(mockArticle);

      const result = await controller.patch(
        askedFor,
        mockUser,
        mockArticle.id,
        {
          content: '<p>[TODO]</p>',
        },
      );

      expect(result).toMatchObject({ meta: { brandCheck } });
    });

    it('adds nothing for the app, which does not ask', async () => {
      mockArticlesService.update.mockResolvedValue(mockArticle);

      const result = await controller.patch(
        mockRequest,
        mockUser,
        mockArticle.id,
        {
          content: '<p>[TODO]</p>',
        },
      );

      expect(result).not.toHaveProperty('meta.brandCheck');
    });

    it('adds nothing when the update leaves the text alone', async () => {
      mockArticlesService.update.mockResolvedValue(mockArticle);

      const result = await controller.patch(
        askedFor,
        mockUser,
        mockArticle.id,
        {
          label: 'Renamed',
        },
      );

      expect(result).not.toHaveProperty('meta.brandCheck');
    });
  });

  describe('brand context', () => {
    const otherBrand = testId('other-brand');

    beforeEach(() => {
      mockResolveBrandContext.mockImplementation(
        async (
          _prisma: unknown,
          _organizationId: string,
          activeBrandId: string,
          requestedBrandId?: string,
        ) => requestedBrandId ?? activeBrandId,
      );
    });

    it('finds an article in the brand the call names', async () => {
      let brandSearched: unknown;
      mockArticlesService.findAll.mockImplementation(
        async (pipeline: { where: { brandId?: string } }) => {
          brandSearched = pipeline.where.brandId;
          return { docs: [mockArticle] };
        },
      );

      await controller.findOne(
        mockRequest,
        mockUser,
        mockArticle.id,
        otherBrand,
      );

      expect(brandSearched).toBe(otherBrand);
    });

    it('updates an article in the brand the call names', async () => {
      let brandUpdated: unknown;
      mockArticlesService.update.mockImplementation(
        async (
          _id: string,
          _dto: unknown,
          _userId: string,
          _organizationId: string,
          brandId: string,
        ) => {
          brandUpdated = brandId;
          return mockArticle;
        },
      );

      await controller.patch(mockRequest, mockUser, mockArticle.id, {
        brandId: otherBrand,
        label: 'Renamed',
      });

      expect(brandUpdated).toBe(otherBrand);
    });

    it('creates an article in the brand the call names', async () => {
      let created: Record<string, unknown> = {};
      mockArticlesService.create.mockImplementation(
        async (dto: Record<string, unknown>) => {
          created = dto;
          return mockArticle;
        },
      );

      await controller.create(mockRequest, mockUser, {
        brandId: otherBrand,
        label: 'New',
        slug: 'new',
        summary: 'Summary',
      });

      expect({
        brandId: created.brandId,
        organizationId: created.organizationId,
      }).toEqual({
        brandId: otherBrand,
        organizationId: mockPublicMetadata.organization,
      });
    });

    it('stops when the brand is not usable', async () => {
      let isUpdated = false;
      mockArticlesService.update.mockImplementation(async () => {
        isUpdated = true;
        return mockArticle;
      });
      mockResolveBrandContext.mockRejectedValue(new Error('Brand not found'));

      await expect(
        controller.patch(mockRequest, mockUser, mockArticle.id, {
          brandId: otherBrand,
        }),
      ).rejects.toThrow('Brand not found');
      expect(isUpdated).toBe(false);
    });
  });

  describe('createPreviewLink', () => {
    const id = mockArticle.id;

    it('should mint a signed preview URL when a slug, public URL, and signing key exist', async () => {
      mockArticlesService.findOne.mockResolvedValue(mockArticle);
      mockConfigService.get.mockImplementation((key: string) =>
        key === 'GENFEEDAI_PUBLIC_URL'
          ? 'https://genfeed.ai/'
          : 'test-signing-key',
      );

      const result = await controller.createPreviewLink(
        mockRequest,
        mockUser,
        id,
      );

      expect(service.findOne).toHaveBeenCalledWith({
        id,
        isDeleted: false,
        organizationId: mockPublicMetadata.organization,
        brandId: mockPublicMetadata.brand,
        OR: [{ userId: mockPublicMetadata.user }, { scope: 'ORGANIZATION' }],
      });
      expect(result.expiresInSeconds).toBeGreaterThan(0);
      expect(result.url).toContain(
        'https://genfeed.ai/@genfeedai/articles/test-article/preview?previewToken=',
      );
    });

    it('rejects a preview when the scoped read finds no accessible article', async () => {
      mockArticlesService.findOne.mockResolvedValue(null);
      await expect(
        controller.createPreviewLink(mockRequest, mockUser, id),
      ).rejects.toThrow();
      expect(mockConfigService.get).not.toHaveBeenCalled();
    });

    it('rejects a preview for an article without a public brand', async () => {
      mockArticlesService.findOne.mockResolvedValue(mockArticle);
      mockArticlesService.publicArticleScope.resolveHandle.mockResolvedValueOnce(
        null,
      );

      await expect(
        controller.createPreviewLink(mockRequest, mockUser, id),
      ).rejects.toThrow(BadRequestException);
      expect(mockConfigService.get).not.toHaveBeenCalled();
    });

    it('should reject minting when no signing key is configured', async () => {
      mockArticlesService.findOne.mockResolvedValue(mockArticle);
      mockConfigService.get.mockImplementation((key: string) =>
        key === 'GENFEEDAI_PUBLIC_URL' ? 'https://genfeed.ai' : undefined,
      );

      await expect(
        controller.createPreviewLink(mockRequest, mockUser, id),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
