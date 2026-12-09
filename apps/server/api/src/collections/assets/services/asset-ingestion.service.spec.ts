import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ASSET_ORIGIN_GENERATION_PENDING } from '@api/collections/assets/constants/asset-origin.constant';
import type { CreateAssetDto } from '@api/collections/assets/dto/create-asset.dto';
import type { CreateFromIngredientDto } from '@api/collections/assets/dto/create-from-ingredient.dto';
import { AssetIngestionService } from '@api/collections/assets/services/asset-ingestion.service';
import { AssetsService } from '@api/collections/assets/services/assets.service';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { ValidationException } from '@api/exceptions/validation.exception';
import { CacheService } from '@api/services/cache/cache.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import {
  AssetCategory,
  AssetParent,
  BrandKitSlot,
  FileInputType,
  IngredientCategory,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';

const { storedObjects } = vi.hoisted(() => ({
  storedObjects: [] as { body: string; contentType?: string; key: string }[],
}));
vi.mock('@genfeedai/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/storage')>()),
  createStorageProvider: () => ({
    upload: async (body: Buffer, key: string, contentType?: string) => {
      storedObjects.push({ body: body.toString('utf8'), contentType, key });
      return key;
    },
  }),
}));

describe('AssetIngestionService', () => {
  const userId = testId('user');
  const brandId = testId('brand');
  const ingredientId = testId('ingredient');
  const metadataId = testId('metadata');
  const assetId = testId('asset');
  const user = {
    id: 'legacy-user-id',
    organizationId: testId('organization'),
    userId,
  } as User;
  const file = {
    buffer: Buffer.from('file'),
    mimetype: 'image/png',
    originalname: 'logo.png',
    size: 1024,
  } as Express.Multer.File;
  const uploadDto: CreateAssetDto = {
    category: AssetCategory.LOGO,
    parentId: brandId,
    parentType: AssetParent.BRAND,
  };
  const ingredientDto: CreateFromIngredientDto = {
    category: AssetCategory.LOGO,
    ingredientId,
    parentId: brandId,
  };
  const asset = {
    category: AssetCategory.LOGO,
    id: assetId,
    parentBrandId: brandId,
    parentType: AssetParent.BRAND,
    userId,
  };
  const ingredient = {
    category: IngredientCategory.IMAGE,
    id: ingredientId,
    metadataId,
    userId,
  } as IngredientDocument;
  const assetsService = {
    create: vi.fn(),
    patchAll: vi.fn(),
    remove: vi.fn(),
  };
  const cacheService = {
    del: vi.fn(),
    invalidateByTags: vi.fn(),
  };
  const filesClientService = {
    copyInS3: vi.fn(),
    // The files service reads the size of an SVG; the other fixtures are not images, so it refuses them.
    processImage: vi.fn(async (input: Buffer) => {
      if (!input.toString().startsWith('<svg')) {
        throw Object.assign(new Error('unreadable'), {
          response: { status: 422 },
        });
      }
      return {
        decoder: 'test',
        metadata: { format: 'svg', height: 20, width: 80 },
        outputs: [],
      };
    }),
    uploadToS3: vi.fn(),
  };
  const ingredientsService = {
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
  };
  const loggerService = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const metadataService = {
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
  };
  const websocketService = {
    publishAssetStatus: vi.fn(),
    publishBrandRefresh: vi.fn(),
  };
  const prisma = {
    asset: { updateMany: vi.fn() },
    brand: { findFirst: vi.fn() },
  };
  const service = new AssetIngestionService(
    assetsService as unknown as AssetsService,
    cacheService as unknown as CacheService,
    filesClientService as unknown as FilesClientService,
    ingredientsService as unknown as IngredientsService,
    loggerService as unknown as LoggerService,
    metadataService as unknown as MetadataService,
    websocketService as unknown as NotificationsPublisherService,
    prisma as unknown as PrismaService,
  );

  beforeEach(() => {
    assetsService.create.mockResolvedValue(asset);
    assetsService.patchAll.mockResolvedValue({ modifiedCount: 1 });
    assetsService.remove.mockResolvedValue(asset);
    cacheService.del.mockResolvedValue(1);
    cacheService.invalidateByTags.mockResolvedValue(4);
    filesClientService.copyInS3.mockResolvedValue({});
    filesClientService.uploadToS3.mockResolvedValue({});
    ingredientsService.findOne.mockResolvedValue(ingredient);
    metadataService.findOne.mockResolvedValue({ id: metadataId });
    websocketService.publishAssetStatus.mockResolvedValue(undefined);
    websocketService.publishBrandRefresh.mockResolvedValue(undefined);
    prisma.brand.findFirst.mockResolvedValue({ id: brandId });
  });

  afterEach(() => {
    vi.clearAllMocks();
    storedObjects.length = 0;
  });

  describe('SVG brand logos (#9706)', () => {
    const svgFile = {
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="20"><script>alert(1)</script><rect width="80" height="20"/></svg>',
      ),
      mimetype: 'image/svg+xml',
      originalname: 'mark.svg',
      size: 128,
    } as Express.Multer.File;
    const sanitized =
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="80" height="20"><rect width="80" height="20"></rect></svg>';

    it('stores the sanitized SVG for rasterizing and keeps it as an opaque vector original', async () => {
      const created: unknown[] = [];
      const sentToFiles: unknown[] = [];
      const assetUpdates: unknown[] = [];
      assetsService.create.mockImplementation(async (data: unknown) => {
        created.push(data);
        return asset;
      });
      filesClientService.uploadToS3.mockImplementation(
        async (key: string, folder: string, source: { data: Buffer }) => {
          sentToFiles.push({
            ...source,
            data: source.data.toString('utf8'),
            folder,
            key,
          });
          return {};
        },
      );
      prisma.asset.updateMany.mockImplementation(async (args: unknown) => {
        assetUpdates.push(args);
        return { count: 1 };
      });

      await service.createUpload(user, svgFile, uploadDto);

      expect(created).toEqual([
        expect.objectContaining({
          originalFormat: 'svg',
          originalHeight: 20,
          originalWidth: 80,
        }),
      ]);
      expect(sentToFiles).toEqual([
        {
          contentType: 'image/svg+xml',
          data: sanitized,
          folder: 'logos',
          key: assetId,
          type: FileInputType.BUFFER,
        },
      ]);
      expect(storedObjects).toEqual([
        {
          body: sanitized,
          contentType: 'application/octet-stream',
          key: expect.stringMatching(
            new RegExp(
              `^brand-vectors/${user.organizationId}/${brandId}/${assetId}/[0-9a-f-]+\\.svg$`,
            ),
          ),
        },
      ]);
      expect(assetUpdates).toEqual([
        {
          data: { vectorObjectKey: storedObjects[0].key },
          where: {
            id: assetId,
            isDeleted: false,
            parentOrgId: user.organizationId,
          },
        },
        {
          data: { origin: null },
          where: {
            id: assetId,
            isDeleted: false,
            parentOrgId: user.organizationId,
          },
        },
      ]);
    });

    it('refuses an SVG banner before creating anything', async () => {
      await expect(
        service.createUpload(user, svgFile, {
          ...uploadDto,
          category: AssetCategory.BANNER,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(assetsService.create).not.toHaveBeenCalled();
      expect(storedObjects).toEqual([]);
    });
  });

  describe('a replacement that is still being stored (#9858)', () => {
    interface SlotRow {
      id: string;
      isDeleted: boolean;
      origin: string | null;
    }
    const previousId = testId('previous');
    let rows: SlotRow[];
    let visibleDuringStore: string[];
    let visibleWhenRetired: string[];

    /** What a brand read sees: live rows that are not pending. */
    function visibleIds(): string[] {
      return rows
        .filter(
          (row) =>
            !row.isDeleted && row.origin !== ASSET_ORIGIN_GENERATION_PENDING,
        )
        .map((row) => row.id);
    }

    beforeEach(() => {
      rows = [{ id: previousId, isDeleted: false, origin: null }];
      visibleDuringStore = [];
      visibleWhenRetired = [];
      assetsService.create.mockImplementation(
        async (data: { origin?: string }) => {
          rows.push({
            id: assetId,
            isDeleted: false,
            origin: data.origin ?? null,
          });
          return asset;
        },
      );
      assetsService.remove.mockImplementation(async (id: string) => {
        for (const row of rows) if (row.id === id) row.isDeleted = true;
        return asset;
      });
      assetsService.patchAll.mockImplementation(async () => {
        visibleWhenRetired = visibleIds();
        for (const row of rows) if (row.id !== assetId) row.isDeleted = true;
        return { modifiedCount: 1 };
      });
      prisma.asset.updateMany.mockImplementation(
        async (args: {
          data: { origin?: string | null };
          where: { id: string };
        }) => {
          for (const row of rows)
            if (row.id === args.where.id && 'origin' in args.data)
              row.origin = args.data.origin ?? null;
          return { count: 1 };
        },
      );
    });

    it('keeps the previous image readable while an upload is stored, then swaps', async () => {
      filesClientService.uploadToS3.mockImplementation(async () => {
        visibleDuringStore = visibleIds();
        return {};
      });

      await service.createUpload(user, file, uploadDto);

      expect(visibleDuringStore).toEqual([previousId]);
      expect(visibleWhenRetired).toEqual([previousId, assetId]);
      expect(visibleIds()).toEqual([assetId]);
    });

    it('keeps the previous image readable and hides the new row when the upload fails', async () => {
      filesClientService.uploadToS3.mockRejectedValue(new Error('s3 down'));

      await expect(service.createUpload(user, file, uploadDto)).rejects.toThrow(
        's3 down',
      );

      expect(visibleIds()).toEqual([previousId]);
    });

    it('keeps the previous image readable while an ingredient copy runs, then swaps', async () => {
      filesClientService.copyInS3.mockImplementation(async () => {
        visibleDuringStore = visibleIds();
        return {};
      });

      await service.createFromIngredient(user, ingredientDto);

      expect(visibleDuringStore).toEqual([previousId]);
      expect(visibleWhenRetired).toEqual([previousId, assetId]);
      expect(visibleIds()).toEqual([assetId]);
    });

    it('keeps the previous image readable when an ingredient copy fails', async () => {
      filesClientService.copyInS3.mockRejectedValue(new Error('s3 down'));

      await expect(
        service.createFromIngredient(user, ingredientDto),
      ).rejects.toThrow(ValidationException);

      expect(visibleIds()).toEqual([previousId]);
    });
  });

  it('rejects FONT direct callers before legacy upload or ingredient side effects', async () => {
    await expect(
      service.createUpload(user, file, {
        ...uploadDto,
        category: AssetCategory.FONT,
      }),
    ).rejects.toThrow('font_asset_dedicated_route_required');
    await expect(
      service.createFromIngredient(user, {
        ...ingredientDto,
        category: AssetCategory.FONT,
      }),
    ).rejects.toThrow('font_asset_dedicated_route_required');
    expect(assetsService.patchAll).not.toHaveBeenCalled();
    expect(assetsService.create).not.toHaveBeenCalled();
    expect(cacheService.invalidateByTags).not.toHaveBeenCalled();
    expect(filesClientService.uploadToS3).not.toHaveBeenCalled();
    expect(ingredientsService.findOne).not.toHaveBeenCalled();
    expect(websocketService.publishBrandRefresh).not.toHaveBeenCalled();
  });
  it('retires the prior brand image only after the replacement is stored', async () => {
    await expect(service.createUpload(user, file, uploadDto)).resolves.toBe(
      asset,
    );

    expect(assetsService.patchAll).toHaveBeenCalledWith(
      {
        category: AssetCategory.LOGO,
        id: { not: assetId },
        OR: [{ kitSlot: BrandKitSlot.LOGO_PRIMARY }, { kitSlot: null }],
        parentBrandId: brandId,
        parentType: AssetParent.BRAND,
      },
      { isDeleted: true },
    );
    expect(cacheService.invalidateByTags).toHaveBeenCalledWith([
      'brands',
      'links',
      'assets',
      'public',
    ]);
    expect(cacheService.del).toHaveBeenCalledWith(`brand:${brandId}`);
    // The bust must follow the new asset, or a read in between re-caches the
    // brand without its logo.
    const invalidatedAt =
      cacheService.invalidateByTags.mock.invocationCallOrder[0];
    expect(assetsService.create.mock.invocationCallOrder[0]).toBeLessThan(
      invalidatedAt,
    );
    expect(
      filesClientService.uploadToS3.mock.invocationCallOrder[0],
    ).toBeLessThan(invalidatedAt);
    expect(assetsService.create).toHaveBeenCalledWith({
      category: AssetCategory.LOGO,
      kitSlot: BrandKitSlot.LOGO_PRIMARY,
      origin: ASSET_ORIGIN_GENERATION_PENDING,
      parentId: brandId,
      parentOrgId: user.organizationId,
      parentType: AssetParent.BRAND,
      userId,
    });
    expect(filesClientService.uploadToS3).toHaveBeenCalledWith(
      assetId,
      'logos',
      {
        contentType: 'image/png',
        data: file.buffer,
        type: FileInputType.BUFFER,
      },
    );
    expect(websocketService.publishAssetStatus).toHaveBeenCalledWith(
      assetId,
      'completed',
      userId,
      {
        assetId,
        category: AssetCategory.LOGO,
        parentId: brandId,
        parentType: AssetParent.BRAND,
      },
    );
    expect(websocketService.publishBrandRefresh).toHaveBeenCalledWith(
      brandId,
      userId,
      { assetId, category: AssetCategory.LOGO },
    );
  });

  it('keeps the prior brand image and drops the new row when the upload fails', async () => {
    filesClientService.uploadToS3.mockRejectedValueOnce(new Error('s3 down'));

    await expect(service.createUpload(user, file, uploadDto)).rejects.toThrow(
      's3 down',
    );

    expect(assetsService.remove).toHaveBeenCalledWith(assetId);
    expect(assetsService.patchAll).not.toHaveBeenCalled();
    expect(websocketService.publishAssetStatus).not.toHaveBeenCalled();
  });

  it('verifies the brand belongs to the caller organization before writing', async () => {
    await service.createUpload(user, file, uploadDto);

    expect(prisma.brand.findFirst).toHaveBeenCalledWith({
      select: { id: true },
      where: {
        id: brandId,
        isDeleted: false,
        organizationId: user.organizationId,
      },
    });
  });

  it('returns 404 and writes nothing for a brand in another organization', async () => {
    prisma.brand.findFirst.mockResolvedValue(null);

    await expect(
      service.createUpload(user, file, uploadDto),
    ).rejects.toBeInstanceOf(HttpException);
    expect(assetsService.patchAll).not.toHaveBeenCalled();
    expect(assetsService.create).not.toHaveBeenCalled();
    expect(filesClientService.uploadToS3).not.toHaveBeenCalled();
  });

  it('rejects an organization logo for an organization other than the session one', async () => {
    await expect(
      service.createUpload(user, file, {
        category: AssetCategory.LOGO,
        parentId: testId('organization', 2),
        parentType: AssetParent.ORGANIZATION,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(assetsService.create).not.toHaveBeenCalled();
  });

  it('replaces the previous organization logo and stamps the organization', async () => {
    const organizationId = user.organizationId as string;

    await service.createUpload(user, file, {
      category: AssetCategory.LOGO,
      parentId: organizationId,
      parentType: AssetParent.ORGANIZATION,
    });

    expect(assetsService.patchAll).toHaveBeenCalledWith(
      {
        category: AssetCategory.LOGO,
        parentOrgId: organizationId,
        parentType: AssetParent.ORGANIZATION,
      },
      { isDeleted: true },
    );
    expect(assetsService.create).toHaveBeenCalledWith({
      category: AssetCategory.LOGO,
      parentId: organizationId,
      parentOrgId: organizationId,
      parentType: AssetParent.ORGANIZATION,
      userId,
    });
    // An organization logo is not a brand refresh.
    expect(websocketService.publishBrandRefresh).not.toHaveBeenCalled();
  });

  it('drops an invalid optional parent id before upload persistence', async () => {
    await service.createUpload(user, file, {
      category: AssetCategory.REFERENCE,
      parentId: 'invalid-id',
      parentType: AssetParent.BRAND,
    });

    expect(assetsService.create).toHaveBeenCalledWith({
      category: AssetCategory.REFERENCE,
      parentId: undefined,
      parentOrgId: undefined,
      parentType: AssetParent.BRAND,
      userId,
    });
    expect(assetsService.patchAll).not.toHaveBeenCalled();
    expect(websocketService.publishBrandRefresh).not.toHaveBeenCalled();
  });

  it('publishes upload events with the canonical fallback user id', async () => {
    const fallbackUser = {
      ...user,
      userId: undefined,
    } as unknown as User;

    await service.createUpload(fallbackUser, file, uploadDto);

    expect(websocketService.publishAssetStatus).toHaveBeenCalledWith(
      assetId,
      'completed',
      fallbackUser.id,
      expect.any(Object),
    );
  });

  it('does not publish upload events without a user id', async () => {
    const userWithoutId = {
      organizationId: user.organizationId,
    } as User;

    await service.createUpload(userWithoutId, file, uploadDto);

    expect(websocketService.publishAssetStatus).not.toHaveBeenCalled();
    expect(websocketService.publishBrandRefresh).not.toHaveBeenCalled();
  });

  it('copies an owned image ingredient and publishes the exact completion payloads', async () => {
    await expect(
      service.createFromIngredient(user, ingredientDto),
    ).resolves.toBe(asset);

    expect(ingredientsService.findOne).toHaveBeenCalledWith({
      id: ingredientId,
      isDeleted: false,
      organizationId: user.organizationId,
      userId,
    });
    expect(metadataService.findOne).toHaveBeenCalledWith({ id: metadataId });
    expect(assetsService.patchAll).toHaveBeenCalledWith(
      {
        category: AssetCategory.LOGO,
        id: { not: assetId },
        OR: [{ kitSlot: BrandKitSlot.LOGO_PRIMARY }, { kitSlot: null }],
        parentBrandId: brandId,
        parentType: AssetParent.BRAND,
      },
      { isDeleted: true },
    );
    expect(assetsService.create).toHaveBeenCalledWith({
      category: AssetCategory.LOGO,
      kitSlot: BrandKitSlot.LOGO_PRIMARY,
      origin: ASSET_ORIGIN_GENERATION_PENDING,
      parentId: brandId,
      parentOrgId: user.organizationId,
      parentType: AssetParent.BRAND,
      userId,
    });
    expect(filesClientService.copyInS3).toHaveBeenCalledWith(
      ingredientId,
      assetId,
      'images',
      'logos',
    );
    expect(websocketService.publishAssetStatus).toHaveBeenCalledWith(
      assetId,
      'completed',
      userId,
      {
        assetId,
        category: AssetCategory.LOGO,
        parentId: brandId,
        parentType: AssetParent.BRAND,
      },
    );
    expect(websocketService.publishBrandRefresh).toHaveBeenCalledWith(
      brandId,
      userId,
      { assetId, category: AssetCategory.LOGO },
    );
  });

  it('copies from the key the image is stored under, not one built from its id', async () => {
    // With authorized media delivery on, an image is stored under a fresh key.
    ingredientsService.findOne.mockResolvedValueOnce({
      ...ingredient,
      s3Key: 'ingredients/images/6f1c2d3e-0000-4000-8000-000000000000.jpg',
    });

    await service.createFromIngredient(user, {
      ...ingredientDto,
      category: AssetCategory.BANNER,
    });

    expect(filesClientService.copyInS3).toHaveBeenCalledWith(
      '6f1c2d3e-0000-4000-8000-000000000000.jpg',
      assetId,
      'images',
      'banners',
    );
  });

  it('falls back to the id key when the recorded key is a URL', async () => {
    ingredientsService.findOne.mockResolvedValueOnce({
      ...ingredient,
      s3Key: 'https://cdn.genfeed.ai/ingredients/images/x.jpg',
    });

    await service.createFromIngredient(user, ingredientDto);

    expect(filesClientService.copyInS3).toHaveBeenCalledWith(
      ingredientId,
      assetId,
      'images',
      'logos',
    );
  });

  it('preserves ingredient not-found behavior for the scoped lookup', async () => {
    ingredientsService.findOne.mockResolvedValueOnce(null);

    await expect(
      service.createFromIngredient(user, ingredientDto),
    ).rejects.toBeInstanceOf(HttpException);
    expect(assetsService.patchAll).not.toHaveBeenCalled();
  });

  it('does not publish ingredient events without a user id', async () => {
    const userWithoutId = {
      organizationId: user.organizationId,
    } as User;

    await service.createFromIngredient(userWithoutId, ingredientDto);

    expect(websocketService.publishAssetStatus).not.toHaveBeenCalled();
    expect(websocketService.publishBrandRefresh).not.toHaveBeenCalled();
  });

  it('rejects non-logo and non-banner ingredient destinations before reads', async () => {
    await expect(
      service.createFromIngredient(user, {
        ...ingredientDto,
        category: AssetCategory.REFERENCE,
      }),
    ).rejects.toThrow(ValidationException);
    expect(ingredientsService.findOne).not.toHaveBeenCalled();
  });

  it('rejects non-image ingredients', async () => {
    ingredientsService.findOne.mockResolvedValueOnce({
      ...ingredient,
      category: IngredientCategory.VIDEO,
    });

    await expect(
      service.createFromIngredient(user, ingredientDto),
    ).rejects.toMatchObject({
      response: {
        detail: 'Only images can be set as logo or banner',
        title: 'Validation Error',
      },
    });
    expect(metadataService.findOne).not.toHaveBeenCalled();
  });

  it.each([
    [
      'missing metadata id',
      { ...ingredient, metadataId: undefined },
      undefined,
    ],
    ['missing metadata record', ingredient, null],
  ] as const)('rejects %s', async (_name, foundIngredient, foundMetadata) => {
    ingredientsService.findOne.mockResolvedValueOnce(foundIngredient);
    if (foundMetadata !== undefined) {
      metadataService.findOne.mockResolvedValueOnce(foundMetadata);
    }

    await expect(
      service.createFromIngredient(user, ingredientDto),
    ).rejects.toMatchObject({
      response: {
        detail: 'Ingredient metadata not found',
        title: 'Validation Error',
      },
    });
    expect(filesClientService.copyInS3).not.toHaveBeenCalled();
  });

  it('rolls back the created asset when the ingredient copy fails', async () => {
    filesClientService.copyInS3.mockRejectedValueOnce(new Error('S3 failure'));

    await expect(
      service.createFromIngredient(user, ingredientDto),
    ).rejects.toMatchObject({
      response: {
        detail:
          'Failed to copy ingredient file. The source file may not exist or there was an S3 error.',
        title: 'Validation Error',
      },
    });

    expect(assetsService.remove).toHaveBeenCalledWith(assetId);
    expect(cacheService.invalidateByTags).not.toHaveBeenCalled();
    expect(websocketService.publishAssetStatus).not.toHaveBeenCalled();
  });
});
