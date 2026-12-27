import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ModelsController } from '@api/collections/models/controllers/models.controller';
import type { CreateModelDto } from '@api/collections/models/dto/create-model.dto';
import { ModelsQueryDto } from '@api/collections/models/dto/models-query.dto';
import type { UpdateModelDto } from '@api/collections/models/dto/update-model.dto';
import type { ModelDocument } from '@api/collections/models/schemas/model.schema';
import { ModelsService } from '@api/collections/models/services/models.service';
import {
  findUnpriceableModelIds,
  unpriceableModelsScope,
} from '@api/collections/models/utils/model-pricing-attention.util';
import { clearUnpriceableModelIdsCache } from '@api/collections/models/utils/unpriceable-model-ids.cache';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { createPaginatedFixture } from '@api-test/fixtures/ingredient-document.fixture';
import { createModelDocumentFixture } from '@api-test/fixtures/model-document.fixture';
import { tenantReadQuery } from '@api-test/helpers/tenant-read.fixture';
import {
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
  SystemModelPinStatus,
} from '@genfeedai/contracts';
import {
  getSystemModelKeysByStatus,
  SYSTEM_PINNED_MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { ForbiddenException, HttpException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Test, type TestingModule } from '@nestjs/testing';

vi.mock('@api/collections/models/utils/model-pricing-attention.util', () => ({
  findUnpriceableModelIds: vi.fn().mockResolvedValue([]),
  unpriceableModelsScope: vi.fn(() => ({ isDeleted: false })),
}));

vi.mock('@api/helpers/utils/error-response/error-response.util', () => ({
  ErrorResponse: {
    handle: vi.fn((error: unknown) => {
      throw error;
    }),
    forbidden: vi.fn((detail: string) => {
      throw new HttpException(detail, 403);
    }),
    notFound: vi.fn((type: string, id: string) => {
      throw new HttpException(`${type} ${id} not found`, 404);
    }),
    validationFailed: vi.fn((errors: unknown[]) => {
      throw new HttpException({ errors }, 400);
    }),
  },
}));

vi.mock('@genfeedai/serializers', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@genfeedai/serializers')>();
  return {
    ...actual,
    ModelSerializer: {
      serialize: vi.fn((data: unknown) => ({ data })),
    },
  };
});

vi.mock('@helpers/utils/response/response.util', () => ({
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

function findAllWhere(service: { findAll: { mock: { calls: unknown[][] } } }) {
  const call = service.findAll.mock.calls[0];
  const query = call ? (call[0] as { where: object }) : { where: {} };
  return query.where;
}

describe('ModelsController', () => {
  let controller: ModelsController;
  let modelsService: vi.Mocked<ModelsService>;
  let _loggerService: vi.Mocked<LoggerService>;
  let moduleRefGet: ReturnType<typeof vi.fn>;

  const organizationId = testId('org');
  const brandId = testId('brand');
  const userId = testId('user');

  const mockSuperAdminUser = {
    id: 'user-123',
    brandId,
    isSuperAdmin: true,
    organizationId,
    userId,
  } as unknown as User;

  const mockRegularUser = {
    id: 'user-456',
    brandId,
    isSuperAdmin: false,
    organizationId,
    userId,
  } as unknown as User;

  const mockOrgId = organizationId;

  const mockRequest = {
    context: {
      organizationId: mockOrgId,
      userId: 'user-legacy-id',
      isSuperAdmin: false,
      subscriptionTier: 'free',
      stripeSubscriptionStatus: 'active',
      hydratedAt: Date.now(),
    },
    originalUrl: '/api/models',
    query: {},
  } as unknown as RequestWithContext;

  const mockSuperAdminRequest = {
    ...mockRequest,
    context: {
      ...mockRequest.context,
      isSuperAdmin: true,
    },
  } as unknown as RequestWithContext;

  const mockRequestNoContext = {
    originalUrl: '/api/models',
    query: {},
  } as unknown as RequestWithContext;

  const emptyPaginateResult = {
    docs: [],
    hasNextPage: false,
    hasPrevPage: false,
    limit: 10,
    nextPage: null,
    page: 1,
    pagingCounter: 1,
    prevPage: null,
    totalDocs: 0,
    totalPages: 1,
  } as AggregatePaginateResult<ModelDocument>;

  beforeEach(async () => {
    clearUnpriceableModelIdsCache();
    moduleRefGet = vi.fn();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ModelsController],
      providers: [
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
          provide: ModelsService,
          useValue: {
            count: vi.fn().mockResolvedValue(1),
            clearOtherDefaults: vi.fn().mockResolvedValue(undefined),
            create: vi.fn(),
            approveRegistryModel: vi.fn(),
            isProviderRetired: vi.fn().mockResolvedValue(false),
            getProviderContracts: vi.fn(),
            findAll: vi.fn(),
            prisma: {},
            findOne: vi.fn(),
            patch: vi.fn(),
            rejectRegistryModel: vi.fn(),
            remove: vi.fn(),
            transitionLifecycle: vi.fn(),
          },
        },
        {
          provide: ModuleRef,
          useValue: {
            get: moduleRefGet,
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<ModelsController>(ModelsController);
    modelsService = module.get(ModelsService);
    _loggerService = module.get(LoggerService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('enrichCreateDto', () => {
    it('should return dto without adding user fields for system entities', () => {
      const dto: CreateModelDto = {
        category: ModelCategory.TEXT,
        cost: 0,
        key: 'test-model',
        label: 'Test Model',
        provider: ModelProvider.OPENROUTER,
      };

      const result = controller.enrichCreateDto(dto, mockSuperAdminUser);

      expect(result).toEqual(dto);
      expect(result).not.toHaveProperty('user');
      expect(result).not.toHaveProperty('brand');
      expect(result).not.toHaveProperty('organization');
    });
  });

  describe('enrichUpdateDto', () => {
    it('should return dto without adding user fields for system entities', async () => {
      const dto: UpdateModelDto = {
        label: 'Updated Model',
      };

      const result = await controller.enrichUpdateDto(dto);

      expect(result).toEqual(dto);
      expect(result).not.toHaveProperty('user');
      expect(result).not.toHaveProperty('brand');
      expect(result).not.toHaveProperty('organization');
    });
  });

  describe('canUserModifyEntity', () => {
    it('should return true for superadmin users', () => {
      const result = controller.canUserModifyEntity(mockSuperAdminUser);
      expect(result).toBe(true);
    });

    it('should return false for regular users', () => {
      const result = controller.canUserModifyEntity(mockRegularUser);
      expect(result).toBe(false);
    });

    it('should return false when isSuperAdmin is undefined', () => {
      const userWithoutSuperAdmin = {
        id: 'user-789',
        userId,
      } as unknown as User;

      const result = controller.canUserModifyEntity(userWithoutSuperAdmin);
      expect(result).toBe(false);
    });
  });

  describe('buildFindAllQuery', () => {
    it('should build query with default sort', () => {
      const query = tenantReadQuery(ModelsQueryDto);

      const result = controller.buildFindAllQuery(mockRegularUser, query);

      expect(result).toEqual({
        orderBy: { createdAt: -1, key: 1, label: 1 },
        where: {
          isDeleted: false,
          isProviderVariant: false,
        },
      });
    });

    it('filters a catalog group by any of its categories, ahead of category', () => {
      const query = Object.assign(new ModelsQueryDto(), {
        categories: [
          ModelCategory.IMAGE,
          ModelCategory.IMAGE_EDIT,
          ModelCategory.IMAGE_UPSCALE,
        ],
        category: ModelCategory.TEXT,
      });

      const result = controller.buildFindAllQuery(mockRegularUser, query);

      expect(result.where).toEqual({
        category: {
          in: [
            ModelCategory.IMAGE,
            ModelCategory.IMAGE_EDIT,
            ModelCategory.IMAGE_UPSCALE,
          ],
        },
        isDeleted: false,
        isProviderVariant: false,
      });
    });

    it.each([
      ['label: 1', { createdAt: -1, id: -1, label: 1 }],
      ['cost: -1', { cost: -1, createdAt: -1, id: -1 }],
      ['reviewStatus: 1', { createdAt: -1, id: -1, reviewStatus: 1 }],
      ['createdAt: 1', { createdAt: -1, key: 1, label: 1 }],
      ['password: 1', { createdAt: -1, key: 1, label: 1 }],
      ['-label,key', { createdAt: -1, key: 1, label: 1 }],
    ])('orders the model list by %j', (sort, expected) => {
      const result = controller.buildFindAllQuery(mockRegularUser, {
        sort,
      } as ModelsQueryDto);

      expect(result.orderBy).toEqual(expected);
    });

    it('should build query with custom sort', () => {
      const query = tenantReadQuery(ModelsQueryDto, {
        isDeleted: true,
        sort: '-label,key',
      });

      const result = controller.buildFindAllQuery(mockRegularUser, query);

      expect(result).toMatchObject({
        orderBy: expect.any(Object),
        where: {
          isDeleted: true,
        },
      });
    });

    it('should build query with provider registry status filters', () => {
      const query = tenantReadQuery(ModelsQueryDto, {
        registryStatus: 'pending',
      });

      const result = controller.buildFindAllQuery(mockRegularUser, query);

      expect(result).toMatchObject({
        where: {
          isActive: false,
          isDeleted: false,
          isDiscovered: true,
          reviewStatus: 'pending',
        },
      });
    });

    it('excludes retired models when includeRetired is false', () => {
      const query: ModelsQueryDto = {
        ...new ModelsQueryDto(),
        includeRetired: false,
      };

      const result = controller.buildFindAllQuery(mockRegularUser, query);

      expect(result).toMatchObject({
        where: {
          isDeleted: false,
          lifecycle: { not: ModelLifecycle.RETIRED },
        },
      });
    });

    it('lists a system-pinned model whatever its lifecycle when lifecycles filter', () => {
      const query: ModelsQueryDto = {
        ...new ModelsQueryDto(),
        lifecycles: [ModelLifecycle.RECOMMENDED, ModelLifecycle.AVAILABLE],
      };

      const result = controller.buildFindAllQuery(mockRegularUser, query);

      expect(result.where).toMatchObject({
        AND: [
          {
            OR: [
              {
                lifecycle: {
                  in: [ModelLifecycle.RECOMMENDED, ModelLifecycle.AVAILABLE],
                },
              },
              { key: { in: SYSTEM_PINNED_MODEL_KEYS } },
            ],
          },
        ],
      });
    });

    it('narrows to pinned models by system use and to unpinned with none', () => {
      const query: ModelsQueryDto = {
        ...new ModelsQueryDto(),
        search: 'flux',
        systemUse: [SystemModelPinStatus.UPGRADE, 'none'],
      };

      const { where } = controller.buildFindAllQuery(mockRegularUser, query);
      const and = (where as { AND: unknown[] }).AND;

      expect(and).toHaveLength(2);
      expect(and[1]).toEqual({
        OR: [
          {
            key: {
              in: getSystemModelKeysByStatus([SystemModelPinStatus.UPGRADE]),
            },
          },
          { key: { notIn: SYSTEM_PINNED_MODEL_KEYS } },
        ],
      });
    });

    it('keeps retired models when includeRetired is true', () => {
      const query: ModelsQueryDto = {
        ...new ModelsQueryDto(),
        includeRetired: true,
      };

      const result = controller.buildFindAllQuery(mockRegularUser, query);

      expect(result.where).not.toHaveProperty('lifecycle');
    });

    it('should search model identity fields without replacing other filters', () => {
      const query: ModelsQueryDto = {
        ...new ModelsQueryDto(),
        isActive: true,
        search: '  flux  ',
      };

      const result = controller.buildFindAllQuery(mockRegularUser, query);

      expect(result).toMatchObject({
        where: {
          AND: [
            {
              OR: [
                { label: { contains: 'flux', mode: 'insensitive' } },
                { key: { contains: 'flux', mode: 'insensitive' } },
                { description: { contains: 'flux', mode: 'insensitive' } },
              ],
            },
          ],
          isActive: true,
          isDeleted: false,
        },
      });
    });
  });

  describe('getPopulateForOwnershipCheck', () => {
    it('should return empty array for Model entities', () => {
      const result = controller.getPopulateForOwnershipCheck();
      expect(result).toEqual([]);
    });
  });

  describe('findAll', () => {
    it('should return paginated models', async () => {
      const mockModels = createPaginatedFixture([
        createModelDocumentFixture({
          category: ModelCategory.TEXT,
          id: '1',
          key: 'model-1',
          label: 'Model 1',
        }),
        createModelDocumentFixture({
          id: '2',
          key: 'model-2',
          label: 'Model 2',
        }),
      ]);

      modelsService.findAll.mockResolvedValue(mockModels);

      const query = tenantReadQuery(ModelsQueryDto, {
        isDeleted: false,
        limit: 10,
        page: 1,
      });

      const result = await controller.findAll(
        mockRequest,
        mockRegularUser,
        query,
      );

      expect(modelsService.findAll).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('leaves unpriceable (red) models out of the list for everyone but a superadmin', async () => {
      const empty = {
        docs: [],
        hasNextPage: false,
        hasPrevPage: false,
        limit: 10,
        nextPage: null,
        page: 1,
        pagingCounter: 1,
        prevPage: null,
        totalDocs: 0,
        totalPages: 1,
      };
      modelsService.findAll.mockResolvedValue(empty);
      vi.mocked(findUnpriceableModelIds).mockResolvedValueOnce(['red-model']);

      await controller.findAll(
        mockRequest,
        mockRegularUser,
        {} as ModelsQueryDto,
      );

      expect(findAllWhere(modelsService)).toMatchObject({
        AND: [
          { lifecycle: { not: ModelLifecycle.RETIRED } },
          { id: { notIn: ['red-model'] } },
        ],
      });
      // Classified for exactly the rows the list returns: the caller's org.
      expect(unpriceableModelsScope).toHaveBeenCalledWith(mockOrgId);

      modelsService.findAll.mockClear();
      await controller.findAll(
        mockSuperAdminRequest,
        mockSuperAdminUser,
        {} as ModelsQueryDto,
      );

      expect(findAllWhere(modelsService)).not.toHaveProperty('AND');
    });

    it('should append org-scoped match stage when request context has organizationId', async () => {
      const mockModels = {
        docs: [],
        hasNextPage: false,
        hasPrevPage: false,
        limit: 10,
        nextPage: null,
        page: 1,
        pagingCounter: 1,
        prevPage: null,
        totalDocs: 0,
        totalPages: 1,
      };

      modelsService.findAll.mockResolvedValue(mockModels);

      const query = tenantReadQuery(ModelsQueryDto);

      await controller.findAll(mockRequest, mockRegularUser, query);

      const queryArg = modelsService.findAll.mock.calls[0][0];

      expect(queryArg).toMatchObject({
        where: {
          OR: [{ organizationId: null }, { organizationId: mockOrgId }],
        },
      });
    });

    it('uses the session user organization when request context has no organizationId', async () => {
      const mockModels = {
        docs: [],
        hasNextPage: false,
        hasPrevPage: false,
        limit: 10,
        nextPage: null,
        page: 1,
        pagingCounter: 1,
        prevPage: null,
        totalDocs: 0,
        totalPages: 1,
      };

      modelsService.findAll.mockResolvedValue(mockModels);

      const query = tenantReadQuery(ModelsQueryDto);

      await controller.findAll(mockRequestNoContext, mockRegularUser, query);

      const queryArg = modelsService.findAll.mock.calls[0][0];

      expect(queryArg).toMatchObject({
        where: {
          OR: [
            { organizationId: null },
            { organizationId: mockRegularUser.organizationId },
          ],
        },
      });
    });

    it('rejects a foreign member organization before reading an allowlist or models', async () => {
      await expect(
        controller.findAll(
          mockRequest,
          mockRegularUser,
          tenantReadQuery(ModelsQueryDto, {
            organizationId: testId('org', 2),
          }),
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(moduleRefGet).not.toHaveBeenCalled();
      expect(modelsService.findAll).not.toHaveBeenCalled();
    });

    it('filters to the models the organization can use, without writing its settings', async () => {
      const enabledModelId = testId('model', 3);
      const settingsService = {
        ensureForOrganization: vi.fn(),
        resolveEnabledModelIds: vi.fn().mockResolvedValue([enabledModelId]),
      };

      moduleRefGet.mockReturnValue(settingsService);

      modelsService.findAll.mockResolvedValue(emptyPaginateResult);

      await controller.findAll(mockRequest, mockRegularUser, {
        organizationId: mockOrgId,
      } as ModelsQueryDto);

      expect(settingsService.resolveEnabledModelIds).toHaveBeenCalledWith(
        mockOrgId,
      );
      expect(settingsService.ensureForOrganization).not.toHaveBeenCalled();
      expect(moduleRefGet).toHaveBeenCalledWith(OrganizationSettingsService, {
        strict: false,
      });
      expect(modelsService.findAll.mock.calls[0][0]).toMatchObject({
        where: {
          AND: [
            { id: { in: [enabledModelId] } },
            { lifecycle: { not: ModelLifecycle.RETIRED } },
          ],
        },
      });
    });

    it('shows no models when the organization has none enabled', async () => {
      const settingsService = {
        resolveEnabledModelIds: vi.fn().mockResolvedValue([]),
      };

      moduleRefGet.mockReturnValue(settingsService);

      modelsService.findAll.mockResolvedValue(emptyPaginateResult);

      await controller.findAll(mockRequest, mockRegularUser, {
        organizationId: mockOrgId,
      } as ModelsQueryDto);

      expect(modelsService.findAll.mock.calls[0][0]).toMatchObject({
        where: {
          AND: [
            { id: { in: [] } },
            { lifecycle: { not: ModelLifecycle.RETIRED } },
          ],
        },
      });
    });

    it("reads a foreign organization's models without writing its settings for a superadmin", async () => {
      const foreignOrgId = testId('org', 4);
      const enabledModelId = testId('model', 4);
      const settingsService = {
        ensureForOrganization: vi.fn(),
        resolveEnabledModelIds: vi.fn().mockResolvedValue([enabledModelId]),
      };

      moduleRefGet.mockReturnValue(settingsService);
      modelsService.findAll.mockResolvedValue(emptyPaginateResult);

      await controller.findAll(mockSuperAdminRequest, mockSuperAdminUser, {
        organizationId: foreignOrgId,
      } as ModelsQueryDto);

      expect(settingsService.resolveEnabledModelIds).toHaveBeenCalledWith(
        foreignOrgId,
      );
      expect(settingsService.ensureForOrganization).not.toHaveBeenCalled();
      expect(modelsService.findAll.mock.calls[0][0]).toMatchObject({
        where: {
          AND: [{ id: { in: [enabledModelId] } }],
        },
      });
    });

    it('does not seed a foreign organizationId from a non-admin caller', async () => {
      const foreignOrgId = testId('org', 5);
      const settingsService = {
        ensureForOrganization: vi.fn(),
      };

      moduleRefGet.mockReturnValue(settingsService);

      modelsService.findAll.mockResolvedValue(emptyPaginateResult);

      await expect(
        controller.findAll(
          mockRequest,
          mockRegularUser,
          tenantReadQuery(ModelsQueryDto, {
            organizationId: foreignOrgId,
          }),
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(moduleRefGet).not.toHaveBeenCalled();
      expect(settingsService.ensureForOrganization).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('should create a model', async () => {
      const createDto: CreateModelDto = {
        category: ModelCategory.TEXT,
        cost: 0,
        isDefault: false,
        key: 'new-model',
        label: 'New Model',
        provider: ModelProvider.OPENROUTER,
      };

      const mockCreatedModel = createModelDocumentFixture({
        id: testId('model'),
        ...createDto,
      });

      modelsService.create.mockResolvedValue(mockCreatedModel);

      const result = await controller.create(
        mockSuperAdminRequest,
        mockSuperAdminUser,
        createDto,
      );

      expect(modelsService.create).toHaveBeenCalled();
      expect(result).toBeDefined();
    });
  });

  describe('patch', () => {
    it('should allow superadmin to update a model', async () => {
      const id = testId('model');
      const updateDto: UpdateModelDto = {
        label: 'Updated Model',
      };

      const mockUpdatedModel = createModelDocumentFixture({
        id,
        isDefault: false,
        key: 'model-1',
        label: 'Updated Model',
        category: ModelCategory.TEXT,
        provider: ModelProvider.OPENROUTER,
      });

      modelsService.findOne.mockResolvedValue(mockUpdatedModel);
      modelsService.patch.mockResolvedValue(mockUpdatedModel);

      const result = await controller.patch(
        mockSuperAdminRequest,
        mockSuperAdminUser,
        id,
        updateDto,
      );

      expect(modelsService.patch).toHaveBeenCalledWith(
        id,
        updateDto,
        expect.any(Array),
      );
      expect(result).toBeDefined();
    });

    it('should throw forbidden error for non-superadmin users', async () => {
      const id = testId('model');
      const updateDto: UpdateModelDto = {
        label: 'Updated Model',
      };

      await expect(
        controller.patch(mockRequest, mockRegularUser, id, updateDto),
      ).rejects.toThrow(HttpException);

      expect(modelsService.patch).not.toHaveBeenCalled();
    });
  });

  describe('changing the default model of a category', () => {
    const target = createModelDocumentFixture({
      category: ModelCategory.TEXT,
      id: testId('model'),
      isActive: true,
      isDefault: false,
      key: 'model-next',
      label: 'Next default',
      lifecycle: ModelLifecycle.RECOMMENDED,
      provider: ModelProvider.OPENROUTER,
    });
    let defaults: string[];

    beforeEach(() => {
      defaults = ['model-current'];
      modelsService.findOne.mockResolvedValue(target);
      modelsService.patch.mockImplementation(async () => {
        defaults.push(target.id);
        return target;
      });
      modelsService.clearOtherDefaults.mockImplementation(
        async (_category, _organizationId, exceptModelId) => {
          defaults = defaults.filter((id) => id === exceptModelId);
        },
      );
    });

    it('moves the default for a superadmin', async () => {
      await controller.patch(
        mockSuperAdminRequest,
        mockSuperAdminUser,
        target.id,
        { isDefault: true },
      );

      expect(defaults).toEqual([target.id]);
    });

    it('leaves the current default alone when somebody else asks', async () => {
      await expect(
        controller.patch(mockRequest, mockRegularUser, target.id, {
          isDefault: true,
        }),
      ).rejects.toMatchObject({ status: 403 });

      expect(defaults).toEqual(['model-current']);
    });

    it('keeps the current default when the new one cannot be saved', async () => {
      modelsService.patch.mockRejectedValue(new Error('not saved'));

      await expect(
        controller.patch(mockSuperAdminRequest, mockSuperAdminUser, target.id, {
          isDefault: true,
        }),
      ).rejects.toThrow('not saved');

      expect(defaults).toEqual(['model-current']);
    });
  });

  it('lets only a superadmin add a model', async () => {
    await expect(
      controller.create(mockRequest, mockRegularUser, {
        category: ModelCategory.TEXT,
        cost: 0,
        key: 'new-model',
        label: 'New Model',
        provider: ModelProvider.OPENROUTER,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(modelsService.create).not.toHaveBeenCalled();
  });

  describe('registry review actions', () => {
    it('returns provider contracts to superadmins', async () => {
      const contracts = {
        endpoint: 'minimax/h3-max/text-to-video',
        pending: null,
        provider: ModelProvider.FAL,
        reviewed: null,
      };
      modelsService.getProviderContracts.mockResolvedValue(contracts);

      await expect(
        controller.getProviderContracts(
          mockSuperAdminRequest,
          mockSuperAdminUser,
          'model-1',
        ),
      ).resolves.toEqual(contracts);
    });

    it('forbids provider contract details for non-superadmins', async () => {
      await expect(
        controller.getProviderContracts(
          mockRequest,
          mockRegularUser,
          'model-1',
        ),
      ).rejects.toThrow(HttpException);
      expect(modelsService.getProviderContracts).not.toHaveBeenCalled();
    });

    it('should approve a discovered model for superadmins', async () => {
      const id = testId('model');
      const approvedModel = createModelDocumentFixture({
        id,
        isActive: true,
        key: 'google/imagen-4',
        reviewStatus: 'approved',
      });
      modelsService.approveRegistryModel.mockResolvedValue(approvedModel);

      const result = await controller.patch(
        mockSuperAdminRequest,
        mockSuperAdminUser,
        id,
        { label: 'Imagen 4', reviewStatus: 'approved' },
      );

      expect(modelsService.approveRegistryModel).toHaveBeenCalledWith(
        id,
        { label: 'Imagen 4' },
        mockSuperAdminUser.id,
      );
      expect(result).toEqual({ data: approvedModel });
    });

    it('refuses to approve a model of a retired provider', async () => {
      const id = testId('model');
      modelsService.findOne.mockResolvedValue(
        createModelDocumentFixture({ id, provider: ModelProvider.FAL }),
      );
      modelsService.isProviderRetired.mockResolvedValue(true);

      await expect(
        controller.patch(mockSuperAdminRequest, mockSuperAdminUser, id, {
          reviewStatus: 'approved',
        }),
      ).rejects.toThrow('fal is retired');
      expect(modelsService.approveRegistryModel.mock.calls).toEqual([]);
    });

    it('should reject a discovered model without deleting it', async () => {
      const id = testId('model');
      const rejectedModel = createModelDocumentFixture({
        id,
        isActive: false,
        key: 'irrelevant/model',
        reviewStatus: 'rejected',
      });
      modelsService.rejectRegistryModel.mockResolvedValue(rejectedModel);
      modelsService.findOne.mockResolvedValue({
        id,
        isDefault: false,
      } as unknown as ModelDocument);

      await controller.patch(mockSuperAdminRequest, mockSuperAdminUser, id, {
        reason: 'Not content-generation relevant',
        reviewStatus: 'rejected',
      });

      expect(modelsService.rejectRegistryModel).toHaveBeenCalledWith(id, {
        reason: 'Not content-generation relevant',
        reviewedBy: mockSuperAdminUser.id,
      });
    });

    it('routes lifecycle changes through the operator transition boundary', async () => {
      const id = testId('model');
      const availableModel = {
        category: ModelCategory.IMAGE,
        id,
        isDefault: false,
        lifecycle: ModelLifecycle.AVAILABLE,
      } as unknown as ModelDocument;
      modelsService.findOne.mockResolvedValue(availableModel);
      modelsService.transitionLifecycle.mockResolvedValue(availableModel);

      const result = await controller.patch(
        mockSuperAdminRequest,
        mockSuperAdminUser,
        id,
        { lifecycle: ModelLifecycle.AVAILABLE },
      );

      expect(modelsService.transitionLifecycle).toHaveBeenCalledWith(
        id,
        ModelLifecycle.AVAILABLE,
      );
      expect(result).toEqual({ data: availableModel });
    });

    it('should forbid registry review actions for non-superadmins', async () => {
      await expect(
        controller.patch(mockRequest, mockRegularUser, 'id', {
          reviewStatus: 'approved',
        }),
      ).rejects.toThrow(HttpException);

      expect(modelsService.approveRegistryModel).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('should allow superadmin to remove a model', async () => {
      const id = testId('model');
      const mockModel = createModelDocumentFixture({
        id,
        isDefault: false,
        key: 'model-1',
        label: 'Model 1',
        category: ModelCategory.TEXT,
        provider: ModelProvider.OPENROUTER,
      });

      modelsService.findOne.mockResolvedValue(mockModel);
      modelsService.remove.mockResolvedValue(mockModel);

      const result = await controller.remove(
        mockRequest,
        mockSuperAdminUser,
        id,
      );

      expect(modelsService.remove).toHaveBeenCalledWith(id);
      expect(result).toBeDefined();
    });

    it('should throw forbidden error for non-superadmin users', async () => {
      const id = testId('model');

      await expect(
        controller.remove(mockRequest, mockRegularUser, id),
      ).rejects.toThrow(HttpException);

      expect(modelsService.remove).not.toHaveBeenCalled();
    });
  });
});
