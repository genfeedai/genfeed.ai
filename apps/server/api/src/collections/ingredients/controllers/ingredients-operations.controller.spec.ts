vi.mock('@api/helpers/utils/response/response.util', async () => {
  const actual = await vi.importActual<
    typeof import('@api/helpers/utils/response/response.util')
  >('@api/helpers/utils/response/response.util');

  return {
    ...actual,
    serializeCollection: vi.fn((_req, _serializer, data) => ({
      data: data.docs || data,
    })),
    serializeSingle: vi.fn((_req, _serializer, data) => ({ data })),
  };
});

import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { IngredientsOperationsController } from '@api/collections/ingredients/controllers/ingredients-operations.controller';
import { BulkDeleteIngredientsDto } from '@api/collections/ingredients/dto/bulk-delete-ingredients.dto';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { toAssetManager } from '@api/collections/ingredients/utils/ingredient-manage-access.util';
import { MembersService } from '@api/collections/members/services/members.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CacheService } from '@api/services/cache/cache.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { IngredientCategory, IngredientOrigin } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

describe('IngredientsOperationsController', () => {
  let controller: IngredientsOperationsController;
  let ingredientsService: IngredientsService;
  let metadataService: MetadataService;

  const brandId = testId('brand');
  const organizationId = testId('org');
  const userId = testId('user');
  const ingredientId = testId('ingredient');
  const metadataId = testId('metadata');
  const clonedIngredientId = testId('ingredient', 2);
  const clonedMetadataId = testId('metadata', 2);

  const mockUser = {
    id: 'user_123',
    brandId,
    organizationId,
    userId,
  } as unknown as User;

  const mockRequest = {
    originalUrl: '/api/ingredients',
    params: {},
    query: {},
  } as unknown as Request;

  const mockIngredient = {
    id: ingredientId,
    brandId,
    category: 'image',
    metadata: {
      id: metadataId,
      extension: 'jpg',
      height: 1080,
      width: 1920,
    },
    metadataId,
    organizationId,
    userId,
  };

  const mockServices = {
    cacheService: {
      invalidateByTags: vi.fn().mockResolvedValue(1),
    },
    configService: {
      ingredientsEndpoint: 'https://api.example.com/ingredients',
      isAuthorizedMediaDeliveryEnabled: false,
    },
    filesClientService: {
      getPresignedDownloadUrlForObjectKey: vi
        .fn()
        .mockResolvedValue('https://s3.test/random-source?signature=grant'),
      extractMetadataFromUrl: vi.fn().mockResolvedValue({
        duration: null,
        hasAudio: false,
        height: 1080,
        size: 1024 * 1024,
        width: 1920,
      }),
      uploadToS3: vi.fn().mockResolvedValue({
        duration: null,
        hasAudio: false,
        height: 1080,
        size: 1024 * 1024,
        width: 1920,
      }),
    },
    ingredientsService: {
      bulkSoftDeleteScoped: vi
        .fn()
        .mockResolvedValue({ deleted: [], failed: [] }),
      findOne: vi.fn().mockResolvedValue(mockIngredient),
      patch: vi.fn().mockResolvedValue(mockIngredient),
      softDeleteOneScoped: vi.fn().mockResolvedValue(null),
    },
    loggerService: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
    metadataService: {
      findOne: vi.fn().mockResolvedValue(mockIngredient.metadata),
      patch: vi.fn().mockResolvedValue(mockIngredient.metadata),
    },
    sharedService: {
      createMediaDocuments: vi.fn().mockResolvedValue({
        ingredientData: {
          id: clonedIngredientId,
        },
        metadataData: {
          id: clonedMetadataId,
        },
      }),
    },
  };

  beforeEach(async () => {
    mockServices.configService.isAuthorizedMediaDeliveryEnabled = false;
    const module: TestingModule = await Test.createTestingModule({
      controllers: [IngredientsOperationsController],
      providers: [
        {
          provide: MembersService,
          useValue: { find: vi.fn().mockResolvedValue([]), findOne: vi.fn() },
        },
        {
          provide: ModuleRef,
          useValue: {
            get: vi.fn().mockImplementation((token: unknown) => {
              if (token === SharedService) return mockServices.sharedService;
              if (token === FilesClientService)
                return mockServices.filesClientService;
              if (token === CacheService) return mockServices.cacheService;
              // NotificationsPublisherService fallback
              return {
                publishIngredientStatus: vi.fn().mockResolvedValue(undefined),
              };
            }),
          },
        },
        { provide: ConfigService, useValue: mockServices.configService },
        {
          provide: FilesClientService,
          useValue: mockServices.filesClientService,
        },
        {
          provide: IngredientsService,
          useValue: mockServices.ingredientsService,
        },
        { provide: LoggerService, useValue: mockServices.loggerService },
        { provide: MetadataService, useValue: mockServices.metadataService },
        { provide: SharedService, useValue: mockServices.sharedService },
      ],
    })
      .overrideGuard(BetterAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<IngredientsOperationsController>(
      IngredientsOperationsController,
    );
    ingredientsService = module.get<IngredientsService>(IngredientsService);
    metadataService = module.get<MetadataService>(MetadataService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('cloneIngredient', () => {
    it('uses the scoped original stored key and persists the new randomized clone key when activated', async () => {
      mockServices.configService.isAuthorizedMediaDeliveryEnabled = true;
      mockServices.ingredientsService.findOne.mockResolvedValueOnce({
        ...mockIngredient,
        s3Key: 'ingredients/images/random-original',
      });
      mockServices.filesClientService.uploadToS3.mockResolvedValueOnce({
        duration: null,
        hasAudio: false,
        height: 1080,
        size: 12,
        width: 1920,
        s3Key: 'ingredients/images/random-clone',
      });
      await controller.cloneIngredient(mockRequest, mockUser, ingredientId);
      await vi.waitFor(() => {
        expect(mockServices.ingredientsService.patch).toHaveBeenCalledWith(
          clonedIngredientId,
          {
            s3Key: 'ingredients/images/random-clone',
            status: 'GENERATED',
          },
        );
      });
      expect(mockServices.ingredientsService.findOne).toHaveBeenCalledWith(
        { id: ingredientId, isDeleted: false, organizationId },
        expect.any(Array),
      );
      expect(
        mockServices.filesClientService.getPresignedDownloadUrlForObjectKey,
      ).toHaveBeenCalledWith('ingredients/images/random-original');
      expect(mockServices.filesClientService.uploadToS3).toHaveBeenCalledWith(
        clonedIngredientId,
        'images',
        {
          type: 'url',
          url: 'https://s3.test/random-source?signature=grant',
        },
      );
    });

    it('fails cloning a keyless original before any media fetch when activated', async () => {
      mockServices.configService.isAuthorizedMediaDeliveryEnabled = true;
      await controller.cloneIngredient(mockRequest, mockUser, ingredientId);
      await vi.waitFor(() => {
        expect(mockServices.ingredientsService.patch).toHaveBeenCalledWith(
          clonedIngredientId,
          { status: 'FAILED' },
        );
      });
      expect(
        mockServices.filesClientService.getPresignedDownloadUrlForObjectKey,
      ).not.toHaveBeenCalled();
      expect(mockServices.filesClientService.uploadToS3).not.toHaveBeenCalled();
    });

    it('should clone an ingredient successfully', async () => {
      const result = await controller.cloneIngredient(
        mockRequest,
        mockUser,
        ingredientId,
      );

      expect(ingredientsService.findOne).toHaveBeenCalled();
      expect(
        mockServices.sharedService.createMediaDocuments,
      ).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it.each([
      IngredientOrigin.UPLOADED,
      IngredientOrigin.GENERATED,
      IngredientOrigin.IMPORTED,
      IngredientOrigin.UNKNOWN,
    ])('keeps the original %s origin on the clone', async (origin) => {
      mockServices.ingredientsService.findOne.mockResolvedValueOnce({
        ...mockIngredient,
        origin,
      });

      await controller.cloneIngredient(mockRequest, mockUser, ingredientId);

      expect(
        mockServices.sharedService.createMediaDocuments,
      ).toHaveBeenCalledWith(mockUser, expect.objectContaining({ origin }));
    });

    // Regression: production categories are SCREAMING_SNAKE, but uploads land
    // in lowercase plural folders. The raw `${category}s` interpolation sent
    // the clone to `VIDEOs/` and pulled its source from a key that never
    // existed. The `category: 'image'` fixture above is why this shipped green.
    it('lower-cases a SCREAMING_SNAKE category for the clone source URL and S3 folder', async () => {
      mockServices.ingredientsService.findOne.mockResolvedValueOnce({
        ...mockIngredient,
        category: IngredientCategory.VIDEO,
      });

      await controller.cloneIngredient(mockRequest, mockUser, ingredientId);

      await vi.waitFor(() => {
        expect(mockServices.filesClientService.uploadToS3).toHaveBeenCalledWith(
          clonedIngredientId,
          'videos',
          expect.objectContaining({
            url: `https://api.example.com/ingredients/videos/${ingredientId}`,
          }),
        );
      });
    });
  });

  describe('refreshMetadata', () => {
    it('should refresh metadata successfully', async () => {
      const result = await controller.refreshMetadata(
        mockRequest,
        ingredientId,
        mockUser,
      );

      expect(ingredientsService.findOne).toHaveBeenCalled();
      expect(
        mockServices.filesClientService.extractMetadataFromUrl,
      ).toHaveBeenCalled();
      expect(metadataService.patch).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    // Regression: same defect on the read path — `VIDEOs/` resolves to nothing,
    // so metadata extraction silently failed for every real ingredient.
    it('lower-cases a SCREAMING_SNAKE category for the metadata source URL', async () => {
      mockServices.ingredientsService.findOne.mockResolvedValueOnce({
        ...mockIngredient,
        category: IngredientCategory.VIDEO,
      });

      await controller.refreshMetadata(mockRequest, ingredientId, mockUser);

      expect(
        mockServices.filesClientService.extractMetadataFromUrl,
      ).toHaveBeenCalledWith(
        `https://api.example.com/ingredients/videos/${ingredientId}`,
      );
    });
  });

  describe('updateMetadata', () => {
    it('should update metadata successfully', async () => {
      const updateDto = {
        description: 'Updated Description',
        label: 'Updated Label',
      };

      const result = await controller.updateMetadata(
        mockRequest,
        ingredientId,
        mockUser,
        updateDto,
      );

      expect(metadataService.patch).toHaveBeenCalled();
      expect(result).toBeDefined();
    });
  });

  describe('deleteIngredient', () => {
    it('soft-deletes one editable asset and returns the serialized row', async () => {
      const deleted = { ...mockIngredient, isDeleted: true };
      mockServices.ingredientsService.softDeleteOneScoped.mockResolvedValueOnce(
        deleted,
      );

      const result = await controller.deleteIngredient(
        mockRequest,
        mockUser,
        ingredientId,
      );

      expect(
        mockServices.ingredientsService.softDeleteOneScoped,
      ).toHaveBeenCalledWith({
        editor: toAssetManager(mockUser),
        id: ingredientId,
        organizationId,
      });
      expect(mockServices.cacheService.invalidateByTags).toHaveBeenCalledWith([
        'ingredients',
      ]);
      expect(result).toEqual({ data: deleted });
    });

    it('rejects a missing or non-editable asset without a list refresh', async () => {
      mockServices.ingredientsService.softDeleteOneScoped.mockResolvedValueOnce(
        null,
      );

      await expect(
        controller.deleteIngredient(mockRequest, mockUser, ingredientId),
      ).rejects.toSatisfy((error: unknown) => {
        return error instanceof HttpException && error.getStatus() === 404;
      });

      expect(mockServices.cacheService.invalidateByTags).not.toHaveBeenCalled();
      expect(mockServices.loggerService.warn).toHaveBeenCalled();
    });
  });

  describe('bulkDelete', () => {
    const bulkDeleteDto: BulkDeleteIngredientsDto = {
      ids: [ingredientId, metadataId],
    };

    it('should delete multiple ingredients in a single scoped call', async () => {
      mockServices.ingredientsService.bulkSoftDeleteScoped.mockResolvedValueOnce(
        { deleted: bulkDeleteDto.ids, failed: [] },
      );

      const result = await controller.bulkDelete(mockUser, bulkDeleteDto);

      expect(
        mockServices.ingredientsService.bulkSoftDeleteScoped,
      ).toHaveBeenCalledTimes(1);
      expect(
        mockServices.ingredientsService.bulkSoftDeleteScoped,
      ).toHaveBeenCalledWith({
        ids: bulkDeleteDto.ids,
        organizationId,
        editor: toAssetManager(mockUser),
      });
      expect(mockServices.ingredientsService.findOne).not.toHaveBeenCalled();
      expect(result.deleted).toEqual(bulkDeleteDto.ids);
      expect(result.failed).toEqual([]);
      expect(result.message).toBe('Successfully deleted 2 ingredient(s)');
    });

    it('should report inaccessible ingredients as failed', async () => {
      mockServices.ingredientsService.bulkSoftDeleteScoped.mockResolvedValueOnce(
        {
          deleted: [ingredientId],
          failed: [metadataId],
        },
      );

      const result = await controller.bulkDelete(mockUser, bulkDeleteDto);

      expect(result.deleted).toEqual([ingredientId]);
      expect(result.failed).toEqual([metadataId]);
      expect(result.message).toBe(
        'Successfully deleted 1 ingredient(s), failed to delete 1',
      );
      expect(mockServices.loggerService.warn).toHaveBeenCalled();
    });
  });
});
