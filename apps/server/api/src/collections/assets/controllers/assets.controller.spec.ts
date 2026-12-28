import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AssetsController } from '@api/collections/assets/controllers/assets.controller';
import { AssetQueryDto } from '@api/collections/assets/dto/assets-query.dto';
import type { UpdateAssetDto } from '@api/collections/assets/dto/update-asset.dto';
import type { Asset } from '@api/collections/assets/schemas/asset.schema';
import { AssetsService } from '@api/collections/assets/services/assets.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CacheService } from '@api/services/cache/cache.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { tenantReadQuery } from '@api-test/helpers/tenant-read.fixture';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { AssetCategory, AssetParent, BrandKitSlot } from '@genfeedai/contracts';
import { BadRequestException, HttpException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

describe('AssetsController', () => {
  let controller: AssetsController;
  let service: AssetsService;

  const mockUserId = 'cmuser0000000000000000001';
  const mockOrgId = 'cmorganization000000000000001';
  const mockBrandId = 'cmbrand000000000000000001';
  const mockAssetId = 'cmasset000000000000000001';

  const mockUser = {
    id: 'user_123',
    brandId: mockBrandId.toString(),
    organizationId: mockOrgId.toString(),
    userId: mockUserId.toString(),
  } as unknown as User;

  const mockRequest = {
    originalUrl: '/api/assets',
    params: {},
    query: {},
  } as unknown as Request;

  const mockAsset = {
    id: mockAssetId,
    category: AssetCategory.LOGO,
    isDeleted: false,
    parentBrandId: mockBrandId,
    parentType: AssetParent.BRAND,
    userId: mockUserId,
  } as unknown as Asset;

  const mockAssetsService = {
    buildOwnedWhere: async () => ({ userId: mockUserId }),
    findAll: vi.fn(),
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
    patch: vi.fn(),
    patchAll: vi.fn(),
    remove: vi.fn(),
  };

  const mockBrandsService = {
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
  };

  const mockCacheService = {
    del: vi.fn().mockResolvedValue(true),
    invalidateByTags: vi.fn().mockResolvedValue(0),
  };

  const mockNotificationsPublisherService = {
    publishBrandRefresh: vi.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AssetsController],
      providers: [
        {
          provide: AssetsService,
          useValue: mockAssetsService,
        },
        {
          provide: BrandsService,
          useValue: mockBrandsService,
        },
        {
          provide: CacheService,
          useValue: mockCacheService,
        },
        {
          provide: NotificationsPublisherService,
          useValue: mockNotificationsPublisherService,
        },
        { provide: RolesGuard, useValue: { assertRoles: async () => true } },
      ],
    })
      .overrideGuard(BetterAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<AssetsController>(AssetsController);
    service = module.get<AssetsService>(AssetsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('rejects existing FONT patch/delete and requested FONT before mutations', async () => {
    mockAssetsService.findOne.mockResolvedValue({
      ...mockAsset,
      category: AssetCategory.FONT,
    });
    await expect(
      controller.update(mockRequest, mockAssetId, mockUser, {
        isDeleted: false,
      }),
    ).rejects.toThrow('font_asset_dedicated_route_required');
    await expect(
      controller.remove(mockRequest, mockAssetId, mockUser),
    ).rejects.toThrow('font_asset_dedicated_route_required');
    mockAssetsService.findOne.mockResolvedValue(mockAsset);
    await expect(
      controller.update(mockRequest, mockAssetId, mockUser, {
        category: AssetCategory.FONT,
        isDeleted: false,
      }),
    ).rejects.toThrow('font_asset_dedicated_route_required');
    expect(mockAssetsService.patchAll).not.toHaveBeenCalled();
    expect(mockAssetsService.patch).not.toHaveBeenCalled();
    expect(mockAssetsService.remove).not.toHaveBeenCalled();
    expect(mockCacheService.invalidateByTags).not.toHaveBeenCalled();
  });
  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findAll', () => {
    it('should return paginated assets', async () => {
      const mockData = {
        docs: [mockAsset],
        limit: 10,
        page: 1,
        totalDocs: 1,
        totalPages: 1,
      };

      mockAssetsService.findAll.mockResolvedValue(mockData);

      const result = await controller.findAll(
        mockUser,
        tenantReadQuery(AssetQueryDto),
        mockRequest,
      );

      expect(service.findAll).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should return empty result when no assets found', async () => {
      const mockData = {
        docs: [],
        limit: 10,
        page: 1,
        totalDocs: 0,
        totalPages: 0,
      };

      mockAssetsService.findAll.mockResolvedValue(mockData);

      const result = await controller.findAll(
        mockUser,
        tenantReadQuery(AssetQueryDto),
        mockRequest,
      );

      expect(result).toBeDefined();
    });
  });

  describe('findOne', () => {
    it('should return an asset by id', async () => {
      mockAssetsService.findOne.mockResolvedValue(mockAsset);

      const result = await controller.findOne(
        mockRequest,
        mockAssetId.toString(),
        mockUser,
      );

      expect(service.findOne).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should return not found when asset does not exist', async () => {
      mockAssetsService.findOne.mockResolvedValue(null);

      await expect(
        controller.findOne(mockRequest, mockAssetId.toString(), mockUser),
      ).rejects.toThrow(HttpException);
    });

    it('should throw HttpException for an invalid entity id', async () => {
      await expect(
        controller.findOne(mockRequest, 'invalid-id', mockUser),
      ).rejects.toThrow(HttpException);
    });
  });

  describe('update', () => {
    it('should update an asset', async () => {
      const updateDto: UpdateAssetDto = {
        category: AssetCategory.BANNER,
      };

      mockAssetsService.findOne.mockResolvedValue(mockAsset);
      mockAssetsService.patch.mockResolvedValue({
        ...mockAsset,
        category: AssetCategory.BANNER,
      });

      const result = await controller.update(
        mockRequest,
        mockAssetId.toString(),
        mockUser,
        updateDto,
      );

      expect(service.patch).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should return not found when asset does not exist', async () => {
      const updateDto: UpdateAssetDto = {
        category: AssetCategory.BANNER,
      };

      mockAssetsService.findOne.mockResolvedValue(null);

      await expect(
        controller.update(
          mockRequest,
          mockAssetId.toString(),
          mockUser,
          updateDto,
        ),
      ).rejects.toThrow(HttpException);
    });

    it('should invalidate cache when setting logo or banner', async () => {
      const updateDto: UpdateAssetDto = {
        category: AssetCategory.LOGO,
        parentId: mockBrandId,
        parentType: AssetParent.BRAND,
      };

      const updatedAsset = {
        ...mockAsset,
        category: AssetCategory.LOGO,
        parentBrandId: mockBrandId,
      };

      mockAssetsService.findOne.mockResolvedValue(mockAsset);
      mockBrandsService.findOne.mockResolvedValue({ id: mockBrandId });
      mockAssetsService.patchAll.mockResolvedValue({ modifiedCount: 1 });
      mockAssetsService.patch.mockResolvedValue(updatedAsset);

      await controller.update(
        mockRequest,
        mockAssetId.toString(),
        mockUser,
        updateDto,
      );

      expect(mockCacheService.invalidateByTags).toHaveBeenCalledWith([
        'brands',
        'links',
        'assets',
        'public',
      ]);
    });
  });

  describe('update brand kit slot (#9858)', () => {
    const slottedLogo = {
      ...mockAsset,
      kitSlot: BrandKitSlot.LOGO_DARK,
    } as unknown as Asset;
    let patches: Record<string, unknown>[];
    let retirements: Record<string, unknown>[];

    beforeEach(() => {
      patches = [];
      retirements = [];
      mockBrandsService.findOne.mockResolvedValue({ id: mockBrandId });
      mockAssetsService.patch.mockImplementation(
        async (_id: string, data: Record<string, unknown>) => {
          patches.push(data);
          return { ...slottedLogo, ...data };
        },
      );
      mockAssetsService.patchAll.mockImplementation(
        async (filter: Record<string, unknown>) => {
          retirements.push(filter);
          return { modifiedCount: 1 };
        },
      );
    });

    it('refuses a category-only change that would strand the persisted slot', async () => {
      mockAssetsService.findOne.mockResolvedValue(slottedLogo);

      await expect(
        controller.update(mockRequest, mockAssetId, mockUser, {
          category: AssetCategory.REFERENCE,
        }),
      ).rejects.toThrow(BadRequestException);

      expect({ patches, retirements }).toEqual({
        patches: [],
        retirements: [],
      });
    });

    it('refuses a logo slot on a banner without retiring anything', async () => {
      mockAssetsService.findOne.mockResolvedValue(slottedLogo);

      await expect(
        controller.update(mockRequest, mockAssetId, mockUser, {
          category: AssetCategory.BANNER,
          parentId: mockBrandId,
          parentType: AssetParent.BRAND,
        }),
      ).rejects.toThrow(BadRequestException);

      expect({ patches, retirements }).toEqual({
        patches: [],
        retirements: [],
      });
    });

    it('lets a slotless asset change category', async () => {
      mockAssetsService.findOne.mockResolvedValue(mockAsset);

      await controller.update(mockRequest, mockAssetId, mockUser, {
        category: AssetCategory.REFERENCE,
      });

      expect(patches).toEqual([{ category: AssetCategory.REFERENCE }]);
    });

    it('keeps the persisted slot when the asset is set as a logo again', async () => {
      mockAssetsService.findOne.mockResolvedValue(slottedLogo);

      await controller.update(mockRequest, mockAssetId, mockUser, {
        category: AssetCategory.LOGO,
        parentId: mockBrandId,
        parentType: AssetParent.BRAND,
      });

      expect(patches).toEqual([
        expect.objectContaining({ kitSlot: BrandKitSlot.LOGO_DARK }),
      ]);
      expect(retirements).toEqual([
        expect.objectContaining({ kitSlot: BrandKitSlot.LOGO_DARK }),
      ]);
    });

    it('takes the requested slot over the persisted one', async () => {
      mockAssetsService.findOne.mockResolvedValue(slottedLogo);

      await controller.update(mockRequest, mockAssetId, mockUser, {
        category: AssetCategory.LOGO,
        kitSlot: BrandKitSlot.LOGO_ICON,
        parentId: mockBrandId,
        parentType: AssetParent.BRAND,
      });

      expect(patches).toEqual([
        expect.objectContaining({ kitSlot: BrandKitSlot.LOGO_ICON }),
      ]);
    });
  });

  describe('update parent ownership', () => {
    const foreignBrandId = 'cmbrand000000000000000999';

    beforeEach(() => {
      mockAssetsService.findOne.mockResolvedValue(mockAsset);
    });

    it('does not retire any asset for a brand outside the caller org', async () => {
      mockBrandsService.findOne.mockResolvedValue(null);

      await expect(
        controller.update(mockRequest, mockAssetId, mockUser, {
          category: AssetCategory.LOGO,
          isDeleted: false,
          parentId: foreignBrandId,
          parentType: AssetParent.BRAND,
        }),
      ).rejects.toThrow(NotFoundException);

      expect(mockBrandsService.findOne).toHaveBeenCalledWith({
        id: foreignBrandId,
        isDeleted: false,
        organizationId: mockOrgId,
      });
      expect(mockAssetsService.patchAll).not.toHaveBeenCalled();
      expect(mockAssetsService.patch).not.toHaveBeenCalled();
      expect(mockCacheService.invalidateByTags).not.toHaveBeenCalled();
    });

    it('keeps the caller organization on an asset set as a brand logo', async () => {
      const writes: Record<string, unknown>[] = [];
      mockBrandsService.findOne.mockResolvedValue({ id: mockBrandId });
      mockAssetsService.patch.mockImplementation(
        async (_id: string, data: Record<string, unknown>) => {
          writes.push(data);
          return { ...mockAsset, ...data };
        },
      );

      await controller.update(mockRequest, mockAssetId, mockUser, {
        category: AssetCategory.LOGO,
        parentId: mockBrandId,
        parentType: AssetParent.BRAND,
      });

      expect(writes).toEqual([
        expect.objectContaining({
          parentId: mockBrandId,
          parentOrgId: mockOrgId,
          parentType: AssetParent.BRAND,
        }),
      ]);
    });

    it('rejects reparenting under another organization', async () => {
      await expect(
        controller.update(mockRequest, mockAssetId, mockUser, {
          isDeleted: false,
          parentId: 'cmorganization000000000000999',
          parentType: AssetParent.ORGANIZATION,
        }),
      ).rejects.toThrow(NotFoundException);

      expect(mockAssetsService.patch).not.toHaveBeenCalled();
    });

    it.each([AssetParent.ARTICLE, AssetParent.INGREDIENT])(
      'refuses an unchecked %s parent',
      async (parentType) => {
        await expect(
          controller.update(mockRequest, mockAssetId, mockUser, {
            parentId: 'cmparent00000000000000999',
            parentType,
          }),
        ).rejects.toThrow('Unsupported asset parent');

        expect(mockAssetsService.patch).not.toHaveBeenCalled();
      },
    );

    it('allows the caller own organization as parent', async () => {
      mockAssetsService.patch.mockResolvedValue(mockAsset);

      await controller.update(mockRequest, mockAssetId, mockUser, {
        isDeleted: false,
        parentId: mockOrgId,
        parentType: AssetParent.ORGANIZATION,
      });

      expect(mockAssetsService.patch).toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('should soft delete an asset', async () => {
      mockAssetsService.findOne.mockResolvedValue(mockAsset);
      mockAssetsService.remove.mockResolvedValue({
        ...mockAsset,
        isDeleted: true,
      });

      const result = await controller.remove(
        mockRequest,
        mockAssetId.toString(),
        mockUser,
      );

      expect(service.remove).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should return not found when asset does not exist', async () => {
      mockAssetsService.findOne.mockResolvedValue(null);

      await expect(
        controller.remove(mockRequest, mockAssetId.toString(), mockUser),
      ).rejects.toThrow(HttpException);
    });
  });
});
