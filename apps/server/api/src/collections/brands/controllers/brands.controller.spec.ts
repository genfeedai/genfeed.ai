import type { BrandEntity } from '@api/collections/brands/entities/brand.entity';
import { BrandRelocationJobsService } from '@api/collections/brands/services/brand-relocation-jobs.service';
import { DefaultModelFieldsService } from '@api/collections/models/services/default-model-fields.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import 'reflect-metadata';

import type {
  AuthenticatedUser,
  AuthenticatedUser as User,
} from '@api/auth/interfaces/authenticated-user.interface';
import { ArticlesService } from '@api/collections/articles/services/articles.service';
import { BrandsController } from '@api/collections/brands/controllers/brands.controller';
import { BrandsAgentConfigController } from '@api/collections/brands/controllers/brands-agent-config.controller';
import { BrandsQueryDto } from '@api/collections/brands/dto/brands-query.dto';
import type { BrandDocument } from '@api/collections/brands/schemas/brand.schema';
import { BrandSetupService } from '@api/collections/brands/services/brand-setup.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { ImagesService } from '@api/collections/images/services/images.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { LinksService } from '@api/collections/links/services/links.service';
import { MusicsService } from '@api/collections/musics/services/musics.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { AnalyticsAggregationService } from '@api/collections/posts/services/analytics-aggregation.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { SkillsService } from '@api/collections/skills/services/skills.service';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { CREDITS_KEY } from '@api/helpers/decorators/credits/credits.decorator';
import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { echoSerialize } from '@api-test/helpers/json-api-resource';
import { tenantReadQuery } from '@api-test/helpers/tenant-read.fixture';
import type { IBrandOsDraftHandoff } from '@genfeedai/contracts/interfaces';
import {
  BrandKitApplySerializer,
  BrandKitAssetImportSerializer,
  BrandKitSerializer,
  BrandOsDraftHandoffSerializer,
  BrandSerializer,
} from '@genfeedai/serializers';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import {
  getTenantContext,
  isCrossOrgUnsafe,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

// Mock utility functions
vi.mock('@genfeedai/helpers', async () => ({
  ...(await vi.importActual('@genfeedai/helpers')),
  getDeserializer: vi.fn((dto) => Promise.resolve(dto)),
}));

vi.mock('@api/helpers/utils/response/response.util', () => ({
  returnNotFound: vi.fn((type, id) => ({
    errors: [
      { detail: `${type} ${id} not found`, status: '404', title: 'Not Found' },
    ],
  })),
  serializeCollection: vi.fn((_req, _serializer, data) => ({
    data: data.docs || data,
  })),
  serializeSingle: vi.fn((_req, _serializer, data) => ({ data })),
  setTopLinks: vi.fn((_req, opts) => opts),
}));

describe('BrandsController', () => {
  let agentConfigController: BrandsAgentConfigController;
  let controller: BrandsController;
  let brandSetupService: vi.Mocked<BrandSetupService>;
  let brandsService: vi.Mocked<BrandsService>;
  let credentialsService: vi.Mocked<CredentialsService>;
  let linksService: vi.Mocked<LinksService>;
  let _loggerService: vi.Mocked<LoggerService>;

  const mockUser = {
    id: 'user-123',
    brandId: 'cmbrand000000000000000001',
    isSuperAdmin: false,
    organizationId: 'cmorganization000000000000001',
    userId: 'cmuser0000000000000000001',
  } as unknown as User;

  const mockBrand = {
    description: 'A test brand',
    id: 'cmbrand000000000000000001',
    isDeleted: false,
    name: 'Test Brand',
    organizationId: 'cmorganization000000000000001',
    slug: 'test-brand',
    userId: 'cmuser0000000000000000001',
  };

  const mockRequest = {
    originalUrl: '/api/brands',
    query: {},
  } as Request;

  const relocationJobs = { enqueue: vi.fn(), get: vi.fn() };

  beforeEach(async () => {
    relocationJobs.enqueue.mockResolvedValue({
      id: 'move-1',
      brandId: mockBrand.id,
      status: 'processing',
    });
    const module: TestingModule = await Test.createTestingModule({
      controllers: [BrandsAgentConfigController, BrandsController],
      providers: [
        { provide: BrandRelocationJobsService, useValue: relocationJobs },
        {
          provide: DefaultModelFieldsService,
          useValue: new DefaultModelFieldsService({
            findAvailableModels: async () => [
              { category: 'image', key: 'provider/image' },
              { category: 'text', key: 'provider/text' },
            ],
          } as never),
        },
        {
          provide: REQUEST,
          useValue: mockRequest,
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
        {
          provide: BrandsService,
          useValue: {
            applyBrandKitDraft: vi.fn(),
            // `decorateForResponse` runs on every single-brand response and
            // destructures the first element, so the stub has to hand the rows
            // straight back rather than default to undefined.
            attachBrandKitAssetRelations: vi.fn((brands: unknown[]) =>
              Promise.resolve(brands),
            ),
            attachBrandListRelations: vi.fn((brands: unknown[]) =>
              Promise.resolve(brands),
            ),
            brandAccessService: brandAccessFixture(),
            buildManualBrandKitDraft: vi.fn(),
            claimBrandOsPreview: vi.fn(),
            crawlWebsiteBrandKitDraft: vi.fn(),
            create: vi.fn(),
            findAll: vi.fn(),
            findOne: vi.fn(),
            findOneBySlug: vi.fn(),
            generateBrandVoice: vi.fn(),
            importBrandKitAssets: vi.fn(),
            isSlugAvailable: vi.fn(),
            patch: vi.fn(),
            readClaimedBrandOsPreview: vi.fn(),
            previewRelocation: vi.fn(),
            relocateToOrganization: vi.fn(),
            remove: vi.fn(),
            removeInOrganization: vi.fn(),
          },
        },
        {
          provide: ActivityRecorderService,
          useValue: {
            findAll: vi.fn(),
            findOne: vi.fn(),
            record: vi.fn(),
            recordMany: vi.fn(),
          },
        },
        {
          provide: VideosService,
          useValue: { findAll: vi.fn(), findOne: vi.fn() },
        },
        {
          provide: ImagesService,
          useValue: { findAll: vi.fn(), findOne: vi.fn() },
        },
        {
          provide: ArticlesService,
          useValue: { findAll: vi.fn(), findOne: vi.fn() },
        },
        {
          provide: MusicsService,
          useValue: { findAll: vi.fn(), findOne: vi.fn() },
        },
        {
          provide: CredentialsService,
          useValue: {
            // `decorateForResponse` resolves the brand's connected accounts,
            // so `find` has to resolve to a list rather than undefined.
            find: vi.fn(() => Promise.resolve([])),
            findAll: vi.fn(),
            findOne: vi.fn(),
          },
        },
        {
          provide: IngredientsService,
          useValue: { findAll: vi.fn(), findOne: vi.fn() },
        },
        {
          provide: LinksService,
          useValue: {
            find: vi.fn().mockResolvedValue([]),
            findAll: vi.fn(),
            findOne: vi.fn(),
          },
        },
        {
          provide: OrganizationSettingsService,
          useValue: { findAll: vi.fn(), findOne: vi.fn() },
        },
        {
          provide: SkillsService,
          useValue: { assertAccessibleSkillSlugs: vi.fn() },
        },
        {
          provide: PostsService,
          useValue: { findAll: vi.fn(), findOne: vi.fn() },
        },
        {
          provide: AnalyticsAggregationService,
          useValue: { findAll: vi.fn(), findOne: vi.fn() },
        },
        {
          provide: BrandSetupService,
          useValue: {
            addReferenceImages: vi.fn(),
            setupBrand: vi.fn(),
            updateBrandNameById: vi.fn(),
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(CreditsGuard)
      .useValue({ canActivate: () => true })
      .overrideInterceptor(CreditsInterceptor)
      .useValue({
        intercept: (_context: unknown, next: { handle: () => unknown }) =>
          next.handle(),
      })
      .compile();

    agentConfigController = module.get<BrandsAgentConfigController>(
      BrandsAgentConfigController,
    );
    controller = module.get<BrandsController>(BrandsController);
    brandSetupService = module.get(BrandSetupService);
    brandsService = module.get(BrandsService);
    credentialsService = module.get(CredentialsService);
    linksService = module.get(LinksService);
    _loggerService = module.get(LoggerService);

    vi.spyOn(BrandSerializer, 'serialize').mockImplementation(echoSerialize);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('charges one credit for direct AI brand profile generation', () => {
    expect(
      Reflect.getMetadata(
        CREDITS_KEY,
        agentConfigController.generateBrandVoice,
      ),
    ).toMatchObject({
      amount: 1,
      description: 'AI brand profile generation',
    });
  });

  it('passes onboarding profile fields through the sync rename path', async () => {
    brandsService.findOne
      .mockResolvedValueOnce(mockBrand as never)
      .mockResolvedValueOnce({ ...mockBrand, label: 'Moonrise' } as never);

    const result = await controller.patch(mockRequest, mockUser, 'brand_1', {
      agentConfig: { voice: { audience: 'Founders', tone: 'Bold' } },
      description: 'Brand: Moonrise.',
      label: 'Moonrise',
      organizationLabel: 'Acme Studio',
      syncOrganizationName: true,
      text: 'Tone: Bold.',
    } as never);

    expect(brandSetupService.updateBrandNameById).toHaveBeenCalledWith(
      'brand_1',
      'Moonrise',
      mockUser,
      {
        agentConfig: { voice: { audience: 'Founders', tone: 'Bold' } },
        description: 'Brand: Moonrise.',
        organizationName: 'Acme Studio',
        text: 'Tone: Bold.',
      },
    );
    expect(result).toEqual({
      data: { ...mockBrand, credentials: [], label: 'Moonrise', links: [] },
    });
  });

  it('does not forward client-supplied ownership fields on a normal patch', async () => {
    const brandId = 'cmbrand000000000000000001';
    brandsService.findOne.mockResolvedValue(mockBrand as never);
    brandsService.patch.mockResolvedValue({
      ...mockBrand,
      label: 'Renamed Brand',
    } as never);

    const result = await controller.patch(mockRequest, mockUser, brandId, {
      brand: testId('brand'),
      brandId: testId('brand'),
      label: 'Renamed Brand',
      organization: testId('brand'),
      user: testId('brand'),
      userId: testId('brand'),
    } as never);

    expect(brandsService.patch).toHaveBeenCalledWith(
      brandId,
      { label: 'Renamed Brand' },
      [],
    );
    // `decorateForResponse` resolves the declared `credentials` relation on every
    // single-brand response, patches included — empty here because this brand has
    // no connected accounts. `links` is resolved the same way.
    expect(result).toEqual({
      data: {
        ...mockBrand,
        credentials: [],
        label: 'Renamed Brand',
        links: [],
      },
    });
  });

  it('rejects agentConfig through the generic brand patch', async () => {
    await expect(
      controller.patch(mockRequest, mockUser, mockBrand.id, {
        agentConfig: { persona: 'Replacement' },
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(brandsService.patch).not.toHaveBeenCalled();
    expect(brandSetupService.updateBrandNameById).not.toHaveBeenCalled();
  });

  describe('brand handle', () => {
    it('saves a free handle through the default patch', async () => {
      brandsService.findOne.mockResolvedValue(mockBrand as never);
      brandsService.isSlugAvailable.mockResolvedValue(true);
      brandsService.patch.mockResolvedValue({
        ...mockBrand,
        slug: 'vincent-on-ai',
      } as never);

      await controller.patch(mockRequest, mockUser, mockBrand.id, {
        slug: 'vincent-on-ai',
      });

      expect(brandsService.isSlugAvailable).toHaveBeenCalledWith(
        'vincent-on-ai',
        mockBrand.id,
      );
      expect(brandsService.patch).toHaveBeenCalledWith(
        mockBrand.id,
        { slug: 'vincent-on-ai' },
        [],
      );
    });

    it('rejects a taken handle with a conflict before patching', async () => {
      brandsService.findOne.mockResolvedValue(mockBrand as never);
      brandsService.isSlugAvailable.mockResolvedValue(false);

      await expect(
        controller.patch(mockRequest, mockUser, mockBrand.id, {
          slug: 'taken',
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(brandsService.patch).not.toHaveBeenCalled();
    });

    it('does not reveal handle availability through a brand the caller cannot access', async () => {
      brandsService.findOne.mockResolvedValue(null);

      await expect(
        controller.patch(mockRequest, mockUser, mockBrand.id, {
          slug: 'taken',
        }),
      ).rejects.toMatchObject({ status: 404 });

      expect(brandsService.isSlugAvailable).not.toHaveBeenCalled();
    });

    it("lets a superadmin save a handle on another organization's brand", async () => {
      const superAdmin = { ...mockUser, isSuperAdmin: true } as User;
      const foreignBrand = {
        ...mockBrand,
        organizationId: 'cmorganization000000000000002',
      };
      // Membership-scoped lookups miss; the plain lookup finds the brand.
      brandsService.findOne.mockImplementation(async (params) =>
        'organizationId' in (params as Record<string, unknown>)
          ? null
          : (foreignBrand as never),
      );
      brandsService.isSlugAvailable.mockResolvedValue(true);
      brandsService.patch.mockResolvedValue(foreignBrand as never);

      await controller.patch(mockRequest, superAdmin, mockBrand.id, {
        slug: 'test-brand',
      });

      expect(brandsService.isSlugAvailable).toHaveBeenCalledWith(
        'test-brand',
        mockBrand.id,
      );
      expect(brandsService.patch).toHaveBeenCalled();
    });

    it("leaves a relocation's handle to the relocation service's own authorization", async () => {
      // An admin of both orgs, active in the destination, moving a
      // teammate's brand: not the owner, and not in the active org.
      const sourceBrand = {
        ...mockBrand,
        organizationId: 'cmorganization000000000000009',
        userId: 'cmuser0000000000000000009',
      };
      brandsService.findOne.mockImplementation(async (params) =>
        'organizationId' in (params as Record<string, unknown>)
          ? null
          : (sourceBrand as never),
      );
      brandsService.relocateToOrganization.mockResolvedValue({
        brand: { ...sourceBrand, organizationId: mockUser.organizationId },
        summary: {},
      } as never);

      await controller.patch(mockRequest, mockUser, mockBrand.id, {
        organizationId: mockUser.organizationId,
        slug: 'new-handle',
      });

      expect(relocationJobs.enqueue).toHaveBeenCalled();
      expect(brandsService.isSlugAvailable).not.toHaveBeenCalled();
    });

    it('still checks the handle on a patch that names its current organization', async () => {
      brandsService.findOne.mockResolvedValue(mockBrand as never);
      brandsService.isSlugAvailable.mockResolvedValue(false);

      await expect(
        controller.patch(mockRequest, mockUser, mockBrand.id, {
          organizationId: mockBrand.organizationId,
          slug: 'taken',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(brandsService.patch).not.toHaveBeenCalled();
    });

    it('still 404s a superadmin handle change on a missing or deleted brand', async () => {
      const superAdmin = { ...mockUser, isSuperAdmin: true } as User;
      brandsService.findOne.mockResolvedValue(null);

      await expect(
        controller.patch(mockRequest, superAdmin, mockBrand.id, {
          slug: 'test-brand',
        }),
      ).rejects.toMatchObject({ status: 404 });

      expect(brandsService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ id: mockBrand.id, isDeleted: false }),
      );
      expect(brandsService.isSlugAvailable).not.toHaveBeenCalled();
    });
  });

  it('returns an accepted processing receipt without running the transaction', async () => {
    brandsService.findOne.mockResolvedValue({
      ...mockBrand,
      organizationId: testId('org', 2),
    } as never);
    const status = vi.fn();
    const result = await controller.patch(
      mockRequest,
      mockUser,
      mockBrand.id,
      { organizationId: mockUser.organizationId },
      { status } as never,
    );
    expect(status).toHaveBeenCalledWith(202);
    expect(result.data).toMatchObject({
      id: 'move-1',
      status: 'processing',
    });
    expect(brandsService.relocateToOrganization).not.toHaveBeenCalled();
  });

  it('hands API key scopes to admission and preview', async () => {
    const keyUser = { ...mockUser, isApiKey: true, scopes: ['read'] } as User;
    brandsService.findOne.mockResolvedValue({
      ...mockBrand,
      organizationId: testId('org', 2),
    } as never);
    await controller.patch(mockRequest, keyUser, mockBrand.id, {
      organizationId: mockUser.organizationId,
    });
    await controller.previewRelocation(
      mockRequest,
      keyUser,
      mockBrand.id,
      mockUser.organizationId,
    );
    const actor = {
      isApiKey: true,
      isSuperAdmin: false,
      scopes: ['read'],
      userId: mockUser.userId,
    };
    expect(relocationJobs.enqueue).toHaveBeenCalledWith(
      mockBrand.id,
      expect.any(String),
      expect.anything(),
      actor,
    );
    expect(brandsService.previewRelocation).toHaveBeenCalledWith(
      mockBrand.id,
      mockUser.organizationId,
      actor,
    );
  });

  describe('default models', () => {
    it('refuses a patch naming an unknown model and saves nothing', async () => {
      brandsService.findOne.mockResolvedValue(mockBrand as never);

      await expect(
        controller.patch(mockRequest, mockUser, mockBrand.id, {
          defaultImageModel: 'provider/gone',
        }),
      ).rejects.toMatchObject({ status: 400 });

      expect(brandsService.patch).not.toHaveBeenCalled();
    });

    it('saves other fields while a stored default has been retired', async () => {
      const stored = { ...mockBrand, defaultImageModel: 'provider/gone' };
      brandsService.findOne.mockResolvedValue(stored as never);
      brandsService.patch.mockResolvedValue({
        ...stored,
        description: 'New',
      } as never);

      const result = await controller.patch(
        mockRequest,
        mockUser,
        mockBrand.id,
        { defaultImageModel: 'provider/gone', description: 'New' },
      );

      expect(result.data).toMatchObject({ description: 'New' });
    });

    it.each([
      {},
      { 'idempotency-key': 'b59b0757-e219-4ba4-b4f6-80aee3a88a34' },
    ])(
      'refuses a move naming an unknown model before queueing it (headers %o)',
      async (headers) => {
        brandsService.findOne.mockResolvedValue({
          ...mockBrand,
          organizationId: testId('org', 2),
        } as never);

        await expect(
          controller.patch(
            { ...mockRequest, headers } as unknown as Request,
            mockUser,
            mockBrand.id,
            {
              defaultImageModel: 'provider/gone',
              organizationId: mockUser.organizationId,
            },
          ),
        ).rejects.toMatchObject({ status: 400 });

        expect(relocationJobs.enqueue).not.toHaveBeenCalled();
      },
    );
  });

  it('recovers an idempotent request after its brand already moved', async () => {
    const request = {
      ...mockRequest,
      headers: { 'idempotency-key': 'b59b0757-e219-4ba4-b4f6-80aee3a88a34' },
    } as unknown as Request;
    const result = await controller.patch(request, mockUser, mockBrand.id, {
      organizationId: mockUser.organizationId,
    });
    expect(result.data).toMatchObject({ id: 'move-1' });
    expect(relocationJobs.enqueue).toHaveBeenCalledWith(
      mockBrand.id,
      request.headers['idempotency-key'],
      expect.anything(),
      expect.anything(),
    );
    expect(brandsService.patch).not.toHaveBeenCalled();
  });

  describe('findAll', () => {
    it('should return paginated brands', async () => {
      const mockResult = {
        docs: [mockBrand],
        hasNextPage: false,
        hasPrevPage: false,
        limit: 10,
        page: 1,
        totalDocs: 1,
        totalPages: 1,
      };

      brandsService.findAll.mockResolvedValue(
        mockResult as unknown as AggregatePaginateResult<BrandDocument>,
      );

      const query = tenantReadQuery(BaseQueryDto, {
        isDeleted: false,
        limit: 10,
        page: 1,
      });

      const result = await controller.findAll(mockRequest, mockUser, query);

      expect(brandsService.findAll).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('decorates list rows with logos and connected accounts before serializing', async () => {
      const brand = { ...mockBrand } as unknown as BrandDocument;
      const decorated = {
        ...brand,
        credentials: [{ id: 'cmcredential00000000000001' }],
      } as unknown as BrandDocument;
      const page: AggregatePaginateResult<BrandDocument> = {
        docs: [brand],
        hasNextPage: false,
        hasPrevPage: false,
        limit: 20,
        page: 1,
        pagingCounter: 1,
        totalDocs: 1,
        totalPages: 1,
      };
      brandsService.findAll.mockResolvedValue(page);
      brandsService.attachBrandListRelations.mockResolvedValue([decorated]);

      const result = await controller.findAll(mockRequest, mockUser, {
        isDeleted: false,
      } as BaseQueryDto);

      expect(brandsService.attachBrandListRelations).toHaveBeenCalledWith([
        brand,
      ]);
      expect(result).toEqual({ data: [decorated] });
    });
  });

  describe('cross-organization reads (CLOUD tenant guard)', () => {
    const page = {
      docs: [],
      hasNextPage: false,
      hasPrevPage: false,
      limit: 20,
      page: 1,
      pagingCounter: 1,
      totalDocs: 0,
      totalPages: 0,
    } as unknown as AggregatePaginateResult<BrandDocument>;

    it('lists another organization for a superadmin outside the session tenant', async () => {
      const flags: boolean[] = [];
      brandsService.findAll.mockImplementation(async () => {
        flags.push(isCrossOrgUnsafe());
        return page;
      });

      await runWithTenantContext(
        { organizationId: mockUser.organizationId },
        () =>
          controller.findAll(
            mockRequest,
            { ...mockUser, isSuperAdmin: true } as User,
            { organizationId: 'cmorganization000000000000002' } as BaseQueryDto,
          ),
      );

      expect(flags).toEqual([true]);
    });

    it('keeps a normal member inside enforcement', async () => {
      const flags: boolean[] = [];
      brandsService.findAll.mockImplementation(async () => {
        flags.push(isCrossOrgUnsafe());
        return page;
      });

      await runWithTenantContext(
        { organizationId: mockUser.organizationId },
        () => controller.findAll(mockRequest, mockUser, {} as BaseQueryDto),
      );

      expect(flags).toEqual([false]);
    });

    it('keeps the relocation preview inside its explicit cross-org scope', async () => {
      const flags: boolean[] = [];
      brandsService.previewRelocation.mockImplementation(async () => {
        flags.push(isCrossOrgUnsafe());
        return {} as never;
      });
      await runWithTenantContext(
        { organizationId: mockUser.organizationId },
        () =>
          controller.previewRelocation(
            mockRequest,
            mockUser,
            mockBrand.id,
            mockUser.organizationId,
          ),
      );
      expect(flags).toEqual([true]);
    });
  });

  describe('buildFindAllQuery', () => {
    it('honors superadmin organization filters with cuid2 ids', () => {
      // Hand-written cuid2-shaped fixture (24 chars, low entropy) — this test
      // targets the cuid2 id shape specifically, so `testId()`'s 25-char cuid
      // output would not exercise the same branch.
      const organizationId = 'borg00000000000000000001';
      const query = {
        isDeleted: false,
        organizationId,
        sort: 'label: 1',
      } as BaseQueryDto;
      const superAdmin = {
        ...mockUser,
        ...mockUser,
        isSuperAdmin: true,
      } as unknown as User;

      const result = controller.buildFindAllQuery(superAdmin, query);

      expect(result.where).toEqual({
        isDeleted: false,
        organizationId,
      });
      expect(result.orderBy).toEqual({ createdAt: -1, id: -1, label: 1 });
    });

    it('filters a superadmin brand query by the brand id, not a brandId column', () => {
      const organizationId = 'borg00000000000000000001';
      const brandId = 'bbrd00000000000000000001';
      const superAdmin = { ...mockUser, isSuperAdmin: true } as unknown as User;

      const result = controller.buildFindAllQuery(superAdmin, {
        brandId,
        isDeleted: false,
        organizationId,
      } as BaseQueryDto);

      expect(result.where).toEqual({
        id: brandId,
        isDeleted: false,
        organizationId,
      });
    });

    it('scopes members to their session organization only', () => {
      const organizationId = (mockUser as AuthenticatedUser).organizationId;
      const query = {
        isDeleted: false,
        organizationId,
        sort: 'label: 1',
      } as BaseQueryDto;

      const result = controller.buildFindAllQuery(mockUser, query);

      // Brands the caller created in another organization must not leak in.
      expect(result.where).toEqual({ isDeleted: false, organizationId });
      expect(result.where).not.toHaveProperty('OR');
      expect(result.orderBy).toEqual({ createdAt: -1, id: -1, label: 1 });
    });

    it.each([
      ['slug: -1', { createdAt: -1, id: -1, slug: -1 }],
      ['createdAt: 1', { createdAt: 1, id: -1 }],
      ['organizationId: 1', { createdAt: -1 }],
    ])('orders the brand list by %j', (sort, orderBy) => {
      const result = controller.buildFindAllQuery(mockUser, {
        isDeleted: false,
        sort,
      } as BaseQueryDto);

      expect(result.orderBy).toEqual(orderBy);
    });

    it('matches a member search on the brand name or slug inside the session org', () => {
      const result = controller.buildFindAllQuery(mockUser, {
        isDeleted: false,
        search: '  acme ',
      } as BrandsQueryDto);

      expect(result.where).toEqual({
        AND: [
          {
            OR: [
              { label: { contains: 'acme', mode: 'insensitive' } },
              { slug: { contains: 'acme', mode: 'insensitive' } },
            ],
          },
        ],
        isDeleted: false,
        organizationId: (mockUser as AuthenticatedUser).organizationId,
      });
    });

    it('keeps the organization filter when a superadmin searches', () => {
      const organizationId = 'borg00000000000000000001';
      const superAdmin = { ...mockUser, isSuperAdmin: true } as unknown as User;

      const result = controller.buildFindAllQuery(superAdmin, {
        isDeleted: false,
        organizationId,
        search: '50%_off',
      } as BrandsQueryDto);

      expect(result.where).toEqual({
        AND: [
          {
            OR: [
              { label: { contains: '50\\%\\_off', mode: 'insensitive' } },
              { slug: { contains: '50\\%\\_off', mode: 'insensitive' } },
            ],
          },
        ],
        isDeleted: false,
        organizationId,
      });
    });

    it('adds no search constraint for a blank term', () => {
      const result = controller.buildFindAllQuery(mockUser, {
        isDeleted: false,
        search: '   ',
      } as BrandsQueryDto);

      expect(result.where).not.toHaveProperty('AND');
    });

    it('falls back to the session organization when no filter is passed', () => {
      const result = controller.buildFindAllQuery(mockUser, {
        isDeleted: false,
      } as BaseQueryDto);

      expect(result.where).toEqual({
        isDeleted: false,
        organizationId: (mockUser as AuthenticatedUser).organizationId,
      });
    });

    it('rejects member organization filters outside the session org', () => {
      const query = {
        isDeleted: false,
        organizationId: 'cmorganization000000000000002',
        sort: 'label: 1',
      } as BaseQueryDto;

      const call = () => controller.buildFindAllQuery(mockUser, query);

      expect(call).toThrow(ForbiddenException);

      try {
        call();
        expect.unreachable('expected a ForbiddenException');
      } catch (error) {
        expect((error as ForbiddenException).getResponse()).toEqual({
          detail: 'Access denied to this organization',
          title: 'Forbidden',
        });
      }
    });
  });

  describe('findOne', () => {
    it('should return a brand by id', async () => {
      const brandId = 'cmbrand000000000000000001';
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandEntity,
      );

      const result = await controller.findOne(mockRequest, mockUser, brandId);

      expect(brandsService.findOne).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should not be decorated with cache metadata', () => {
      const cacheMetadata = Reflect.getMetadata(
        'cache',
        Object.getPrototypeOf(controller),
        'findOne',
      );

      expect(cacheMetadata).toBeUndefined();
    });
  });

  describe('decorateForResponse', () => {
    it('attaches the brand credentials the serializer declares', async () => {
      credentialsService.find.mockResolvedValue([
        {
          brandId: mockBrand.id,
          id: 'cmcredential00000000000001',
          isConnected: true,
          platform: 'INSTAGRAM',
        },
      ] as never);

      const decorated = await controller.decorateForResponse(
        { ...mockBrand } as never,
        mockUser,
      );

      expect(credentialsService.find).toHaveBeenCalledWith({
        brandId: mockBrand.id,
        isDeleted: false,
        organizationId: mockBrand.organizationId,
      });
      expect(decorated.credentials).toEqual([
        expect.objectContaining({ id: 'cmcredential00000000000001' }),
      ]);
    });

    it('attaches the brand links the serializer declares', async () => {
      linksService.find.mockResolvedValue([
        {
          brandId: mockBrand.id,
          category: 'WEBSITE',
          id: 'cmlink0000000000000000001',
          label: 'Site',
          url: 'https://example.com',
        },
      ] as never);

      const decorated = await controller.decorateForResponse(
        { ...mockBrand } as never,
        mockUser,
      );

      // The Links page reads `brand.links`; without this a created link
      // returned 201 but the page kept showing its empty state.
      expect(linksService.find).toHaveBeenCalledWith({
        brandId: mockBrand.id,
        isDeleted: false,
      });
      expect(decorated.links).toEqual([
        expect.objectContaining({ id: 'cmlink0000000000000000001' }),
      ]);
    });

    it('normalizes the Prisma credential platform to the domain vocabulary', async () => {
      credentialsService.find.mockResolvedValue([
        { id: 'credential-1', platform: 'GOOGLE_ADS' },
        { id: 'credential-2', platform: 'DEVTO' },
      ] as never);

      const decorated = await controller.decorateForResponse(
        { ...mockBrand } as never,
        mockUser,
      );

      // The UI, posts and OAuth routes all key off lowercase platform ids;
      // leaking the SCREAMING Prisma labels made every account read
      // "Not connected" on brand social settings.
      expect(decorated.credentials).toEqual([
        expect.objectContaining({ platform: 'google_ads' }),
        expect.objectContaining({ platform: 'devto' }),
      ]);
    });

    it('returns a copy rather than writing the relation onto the brand row', async () => {
      credentialsService.find.mockResolvedValue([
        { id: 'credential-1', platform: 'INSTAGRAM' },
      ] as never);
      const row = { ...mockBrand };

      const decorated = await controller.decorateForResponse(
        row as never,
        mockUser,
      );

      // The row handed in is whatever the service returned — a cached object or
      // a caller-held reference. Stamping `credentials` onto it leaks the
      // relation into every other reader of the same object.
      expect(row).not.toHaveProperty('credentials');
      expect(decorated).not.toBe(row);
      expect(decorated.credentials).toHaveLength(1);
    });

    it('leaves a brand without an organization untouched', async () => {
      const row = { ...mockBrand, organizationId: null };
      const decorated = await controller.decorateForResponse(
        row as never,
        mockUser,
      );

      expect(brandsService.attachBrandKitAssetRelations).not.toHaveBeenCalled();
      expect(credentialsService.find).not.toHaveBeenCalled();
      expect(linksService.find).not.toHaveBeenCalled();
      expect(decorated).toBe(row);
      expect(decorated.credentials).toBeUndefined();
    });

    it.each([mockUser.organizationId, testId('org', 2)])(
      'hydrates assets before credentials under the row organization %s',
      async (organizationId) => {
        const row: BrandDocument = {
          ...mockBrand,
          organizationId,
          agentConfig: {},
          backgroundColor: 'transparent',
          brandOsRevisionVersion: 0,
          colorPalette: [],
          profileViewCount: 0,
          createdAt: new Date(0),
          defaultImageModel: null,
          defaultImageToVideoModel: null,
          defaultMusicModel: null,
          defaultCopywritingModel: null,
          defaultImageEditModel: null,
          defaultVoiceModel: null,
          defaultRewritingModel: null,
          defaultVideoModel: null,
          deletedSlug: null,
          endCardAssetId: null,
          endCardDurationSeconds: 3,
          fontFamily: 'MONTSERRAT_BLACK',
          fontRoles: {},
          visualDirection: null,
          isActive: true,
          isDefault: false,
          isFleetEnabled: false,
          isPublicAnalyticsEnabled: true,
          isEndCardEnabled: false,
          isLutEnabled: false,
          lutFileName: null,
          lutStorageKey: null,
          isHighlighted: false,
          isPromptEnhancementEnabled: null,
          label: mockBrand.name,
          musicIngredientId: null,
          primaryColor: '#000000',
          referenceImages: [],
          scope: 'USER',
          secondaryColor: '#FFFFFF',
          text: null,
          updatedAt: new Date(0),
          voiceIngredientId: null,
          watermarkLogoId: null,
          watermarkLightLogoId: null,
          watermarkLiveLogoId: null,
          watermarkSizeRatio: null,
          watermarkInsetXRatio: null,
          watermarkInsetYRatio: null,
          watermarkOpacity: 0.35,
          watermarkPosition: 'bottom-right',
          watermarkText: null,
        };
        const identityBefore = { ...mockUser };
        const order: string[] = [];
        brandsService.attachBrandKitAssetRelations.mockImplementation(
          async (brands, org) => {
            expect(org).toBe(organizationId);
            expect(getTenantContext()).toEqual({ organizationId });
            order.push('assets-start');
            await Promise.resolve();
            expect(getTenantContext()).toEqual({ organizationId });
            order.push('assets-end');
            return brands.map((brand) => ({ ...brand, label: 'hydrated' }));
          },
        );
        credentialsService.find.mockImplementation(async (query) => {
          expect(query).toEqual({
            brandId: row.id,
            organizationId,
            isDeleted: false,
          });
          expect(getTenantContext()).toEqual({ organizationId });
          order.push('credentials');
          return [];
        });
        linksService.find.mockImplementation(async () => {
          expect(getTenantContext()).toEqual({ organizationId });
          order.push('links');
          return [];
        });
        const outerOrg = testId('org', 3);
        const decorated = await runWithTenantContext(
          { organizationId: outerOrg },
          async () => {
            const result = await controller.decorateForResponse(row, mockUser);
            expect(getTenantContext()).toEqual({ organizationId: outerOrg });
            return result;
          },
        );
        expect(order).toEqual([
          'assets-start',
          'assets-end',
          'credentials',
          'links',
        ]);
        expect(decorated).toMatchObject({
          id: row.id,
          organizationId,
          label: 'hydrated',
          credentials: [],
          links: [],
        });
        expect(row).not.toHaveProperty('credentials');
        expect(mockUser).toEqual(identityBefore);
      },
    );
  });

  describe('brand created by the caller in another organization', () => {
    // The caller created this brand (same `userId`) but in an organization
    // other than their session org — e.g. one they left, or a demo org.
    const foreignBrand = {
      ...mockBrand,
      organizationId: 'cmorganization000000000000002',
    };

    /**
     * Emulates the database `where`: top-level scalars must match, and an `OR`
     * matches when any clause does. The old `userId`-or-org scope would match
     * this brand; the session-org scope must not.
     */
    function matchesWhere(
      row: Record<string, unknown>,
      where: Record<string, unknown>,
    ): boolean {
      return Object.entries(where).every(([key, value]) =>
        key === 'OR'
          ? (value as Record<string, unknown>[]).some((clause) =>
              matchesWhere(row, clause),
            )
          : row[key] === value,
      );
    }

    beforeEach(() => {
      const lookup = async (where: unknown) =>
        matchesWhere(foreignBrand, where as Record<string, unknown>)
          ? (foreignBrand as never)
          : null;
      brandsService.findOne.mockImplementation(lookup);
      brandsService.findOneBySlug.mockImplementation(lookup);
    });

    it('404s GET /brands/:id', async () => {
      await expect(
        controller.findOne(mockRequest, mockUser, foreignBrand.id),
      ).rejects.toMatchObject({ status: 404 });
      expect(serializeSingle).not.toHaveBeenCalled();
    });

    it('404s GET /brands/slug', async () => {
      await expect(
        controller.findOneBySlug(mockRequest, mockUser, foreignBrand.slug),
      ).rejects.toMatchObject({ status: 404 });
      expect(brandsService.findOneBySlug).toHaveBeenCalledWith({
        isDeleted: false,
        organizationId: mockUser.organizationId,
        slug: foreignBrand.slug,
      });
    });

    it('404s a default PATCH and never writes', async () => {
      await expect(
        controller.patch(mockRequest, mockUser, foreignBrand.id, {
          label: 'Hijacked',
        } as never),
      ).rejects.toMatchObject({ status: 404 });
      expect(brandsService.patch).not.toHaveBeenCalled();
    });

    it('404s DELETE and never removes', async () => {
      await expect(
        controller.remove(mockRequest, mockUser, foreignBrand.id),
      ).rejects.toMatchObject({ status: 404 });
      expect(brandsService.removeInOrganization).not.toHaveBeenCalled();
    });

    it('404s brand-kit crawl, apply and Brand OS claim without calling the service', async () => {
      await expect(
        agentConfigController.crawlBrandKitWebsite(
          mockRequest,
          mockUser,
          foreignBrand.id,
          { url: 'https://acme.com' },
        ),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        agentConfigController.applyBrandKitDraft(
          mockRequest,
          mockUser,
          foreignBrand.id,
          { fields: {} },
        ),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        agentConfigController.claimBrandOsPreview(
          mockRequest,
          mockUser,
          foreignBrand.id,
          { previewToken: 'a'.repeat(43) },
        ),
      ).rejects.toMatchObject({ status: 404 });

      expect(brandsService.crawlWebsiteBrandKitDraft).not.toHaveBeenCalled();
      expect(brandsService.applyBrandKitDraft).not.toHaveBeenCalled();
      expect(brandsService.claimBrandOsPreview).not.toHaveBeenCalled();
    });

    it("keeps the creator-only PATCH rule for a teammate's brand in the session org", async () => {
      // Same org, different creator: the base creator-only PATCH rule stands.
      const teammateBrand = {
        ...mockBrand,
        userId: 'cmuser0000000000000000002',
      };
      brandsService.findOne.mockResolvedValue(teammateBrand as never);

      await expect(
        controller.patch(mockRequest, mockUser, teammateBrand.id, {
          label: 'Renamed',
        } as never),
      ).rejects.toMatchObject({ status: 404 });
      expect(brandsService.patch).not.toHaveBeenCalled();
    });
  });

  describe('crawlBrandKitWebsite', () => {
    it('verifies brand access and passes organization context to the service', async () => {
      const brandId = 'cmbrand000000000000000001';
      const draft = {
        assetCandidates: [],
        brandId,
        diagnostics: [],
        evidence: [],
        fields: {},
        id: brandId,
        readiness: {
          diagnostics: [],
          missingFields: [],
          requiredFields: [],
          score: 100,
          status: 'complete',
        },
        sourceType: 'website',
        status: 'ready',
      };
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandEntity,
      );
      brandsService.crawlWebsiteBrandKitDraft.mockResolvedValue(
        draft as Awaited<
          ReturnType<BrandsService['crawlWebsiteBrandKitDraft']>
        >,
      );

      const result = await agentConfigController.crawlBrandKitWebsite(
        mockRequest,
        mockUser,
        brandId,
        {
          url: 'https://acme.com',
        },
      );

      expect(brandsService.findOne).toHaveBeenCalledWith({
        id: brandId,
        isDeleted: false,
        organizationId: 'cmorganization000000000000001',
      });
      expect(brandsService.crawlWebsiteBrandKitDraft).toHaveBeenCalledWith(
        brandId,
        'cmorganization000000000000001',
        { url: 'https://acme.com' },
      );
      expect(serializeSingle).toHaveBeenCalledWith(
        mockRequest,
        BrandKitSerializer,
        draft,
      );
      expect(result).toEqual({ data: draft });
    });

    it('rejects crawl requests without organization context', async () => {
      const brandId = testId('brand');
      const userWithoutOrganization = {
        ...mockUser,
        ...mockUser,
        organizationId: undefined,
      } as unknown as User;
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandEntity,
      );

      await expect(
        agentConfigController.crawlBrandKitWebsite(
          mockRequest,
          userWithoutOrganization,
          brandId,
          {
            url: 'https://acme.com',
          },
        ),
      ).rejects.toMatchObject({ status: 404 });
      // Fail closed: no organization means no brand read at all.
      expect(brandsService.findOne).not.toHaveBeenCalled();
      expect(brandsService.crawlWebsiteBrandKitDraft).not.toHaveBeenCalled();
    });
  });

  describe('Brand OS preview handoff', () => {
    const brandId = 'cmbrand000000000000000001';
    const handoff: IBrandOsDraftHandoff = {
      draft: {
        assetCandidates: [],
        brandId,
        diagnostics: [],
        evidence: [],
        fields: {},
        id: brandId,
        organizationId: mockUser.organizationId,
        readiness: {
          diagnostics: [],
          missingFields: [],
          requiredFields: [],
          score: 100,
          status: 'complete',
        },
        sourceType: 'manual',
        status: 'ready',
      },
      expiresAt: '2026-08-26T12:30:00.000Z',
      id: brandId,
      status: 'claimed',
    };

    it('verifies access, tenant-binds, and serializes a one-time claim', async () => {
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandEntity,
      );
      brandsService.claimBrandOsPreview.mockResolvedValue(handoff);

      const result = await agentConfigController.claimBrandOsPreview(
        mockRequest,
        mockUser,
        brandId,
        { previewToken: 'a'.repeat(43) },
      );

      expect(brandsService.findOne).toHaveBeenCalledWith({
        id: brandId,
        isDeleted: false,
        organizationId: mockUser.organizationId,
      });
      expect(brandsService.claimBrandOsPreview).toHaveBeenCalledWith(
        brandId,
        mockUser.organizationId,
        'a'.repeat(43),
      );
      expect(serializeSingle).toHaveBeenCalledWith(
        mockRequest,
        BrandOsDraftHandoffSerializer,
        handoff,
      );
      expect(result).toEqual({ data: handoff });
    });

    it('verifies access and tenant scope before reading a claimed draft', async () => {
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandEntity,
      );
      brandsService.readClaimedBrandOsPreview.mockResolvedValue(handoff);

      const result = await agentConfigController.readClaimedBrandOsPreview(
        mockRequest,
        mockUser,
        brandId,
      );

      expect(brandsService.readClaimedBrandOsPreview).toHaveBeenCalledWith(
        brandId,
        mockUser.organizationId,
      );
      expect(serializeSingle).toHaveBeenCalledWith(
        mockRequest,
        BrandOsDraftHandoffSerializer,
        handoff,
      );
      expect(result).toEqual({ data: handoff });
    });

    it('serializes a missing claimed draft as an empty success', async () => {
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandEntity,
      );
      brandsService.readClaimedBrandOsPreview.mockResolvedValue(null);

      const result = await agentConfigController.readClaimedBrandOsPreview(
        mockRequest,
        mockUser,
        brandId,
      );

      expect(serializeSingle).toHaveBeenCalledWith(
        mockRequest,
        BrandOsDraftHandoffSerializer,
        null,
      );
      expect(result).toEqual({ data: null });
    });

    it('does not consume the token without organization context', async () => {
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandEntity,
      );

      await expect(
        agentConfigController.claimBrandOsPreview(
          mockRequest,
          { ...mockUser, organizationId: undefined } as unknown as User,
          brandId,
          { previewToken: 'a'.repeat(43) },
        ),
      ).rejects.toMatchObject({ status: 404 });

      expect(brandsService.findOne).not.toHaveBeenCalled();
      expect(brandsService.claimBrandOsPreview).not.toHaveBeenCalled();
    });
  });

  describe('applyBrandKitDraft', () => {
    it('verifies brand access and passes organization context to the service', async () => {
      const brandId = testId('brand');
      const applyResult = {
        appliedFields: ['description'],
        brandId,
        diagnostics: [],
        id: brandId,
        preservedFields: [],
        status: 'accepted',
      };
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandEntity,
      );
      brandsService.applyBrandKitDraft.mockResolvedValue(
        applyResult as Awaited<ReturnType<BrandsService['applyBrandKitDraft']>>,
      );

      const result = await agentConfigController.applyBrandKitDraft(
        mockRequest,
        mockUser,
        brandId,
        {
          fields: {
            description: {
              action: 'accept',
              value: 'Updated brand description',
            },
          },
        },
      );

      expect(brandsService.findOne).toHaveBeenCalledWith({
        id: brandId,
        isDeleted: false,
        organizationId: mockUser.organizationId,
      });
      expect(brandsService.applyBrandKitDraft).toHaveBeenCalledWith(
        brandId,
        mockUser.organizationId,
        {
          fields: {
            description: {
              action: 'accept',
              value: 'Updated brand description',
            },
          },
        },
        mockUser.userId,
      );
      expect(serializeSingle).toHaveBeenCalledWith(
        mockRequest,
        BrandKitApplySerializer,
        applyResult,
      );
      expect(result).toEqual({ data: applyResult });
    });

    it('rejects apply requests without organization context', async () => {
      const brandId = testId('brand');
      const userWithoutOrganization = {
        ...mockUser,
        ...mockUser,
        organizationId: undefined,
      } as unknown as User;
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandEntity,
      );

      await expect(
        agentConfigController.applyBrandKitDraft(
          mockRequest,
          userWithoutOrganization,
          brandId,
          {
            fields: {
              description: {
                action: 'accept',
                value: 'Updated brand description',
              },
            },
          },
        ),
      ).rejects.toMatchObject({ status: 404 });
      // Fail closed: no organization means no brand read at all.
      expect(brandsService.findOne).not.toHaveBeenCalled();
      expect(brandsService.applyBrandKitDraft).not.toHaveBeenCalled();
    });
  });

  describe('createManualBrandKitDraft', () => {
    it('verifies brand access and passes manual intake to the service', async () => {
      const brandId = testId('brand');
      const dto = {
        description: 'Manual description',
        guidanceText: 'Write with practical proof.',
      };
      const draft = {
        assetCandidates: [],
        brandId,
        diagnostics: [],
        evidence: [],
        fields: {},
        id: brandId,
        readiness: {
          diagnostics: [],
          missingFields: [],
          requiredFields: [],
          score: 100,
          status: 'complete',
        },
        sourceType: 'manual',
        status: 'ready',
      };
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandEntity,
      );
      brandsService.buildManualBrandKitDraft.mockResolvedValue(
        draft as Awaited<ReturnType<BrandsService['buildManualBrandKitDraft']>>,
      );

      const result = await agentConfigController.createManualBrandKitDraft(
        mockRequest,
        mockUser,
        brandId,
        dto,
      );

      expect(brandsService.findOne).toHaveBeenCalledWith({
        id: brandId,
        isDeleted: false,
        organizationId: mockUser.organizationId,
      });
      expect(brandsService.buildManualBrandKitDraft).toHaveBeenCalledWith(
        brandId,
        mockUser.organizationId,
        dto,
      );
      expect(serializeSingle).toHaveBeenCalledWith(
        mockRequest,
        BrandKitSerializer,
        draft,
      );
      expect(result).toEqual({ data: draft });
    });

    it('rejects manual intake without organization context', async () => {
      const brandId = testId('brand');
      const userWithoutOrganization = {
        ...mockUser,
        ...mockUser,
        organizationId: undefined,
      } as unknown as User;
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandEntity,
      );

      await expect(
        agentConfigController.createManualBrandKitDraft(
          mockRequest,
          userWithoutOrganization,
          brandId,
          {
            description: 'Manual description',
          },
        ),
      ).rejects.toMatchObject({ status: 404 });
      // Fail closed: no organization means no brand read at all.
      expect(brandsService.findOne).not.toHaveBeenCalled();
      expect(brandsService.buildManualBrandKitDraft).not.toHaveBeenCalled();
    });
  });

  describe('importBrandKitAssets', () => {
    it('serializes the guarded asset import outcome', async () => {
      const brandId = testId('brand');
      const dto = {
        assets: [
          {
            candidateId: 'logo-candidate',
            role: 'logo' as const,
            sourceUrl: 'https://acme.com/logo.png',
          },
        ],
      };
      const importResult = {
        brandId,
        diagnostics: [],
        failedCandidateIds: [],
        id: brandId,
        importedAssetIds: ['asset-1'],
        results: [],
        skippedCandidateIds: [],
        status: 'accepted',
      };
      brandsService.findOne.mockResolvedValue(
        mockBrand as unknown as BrandEntity,
      );
      brandsService.importBrandKitAssets.mockResolvedValue(
        importResult as Awaited<
          ReturnType<BrandsService['importBrandKitAssets']>
        >,
      );

      const result = await agentConfigController.importBrandKitAssets(
        mockRequest,
        mockUser,
        brandId,
        dto,
      );

      expect(brandsService.importBrandKitAssets).toHaveBeenCalledWith(
        brandId,
        mockUser.organizationId,
        mockUser.userId,
        dto,
      );
      expect(serializeSingle).toHaveBeenCalledWith(
        mockRequest,
        BrandKitAssetImportSerializer,
        importResult,
      );
      expect(result).toEqual({ data: importResult });
    });
  });
});
