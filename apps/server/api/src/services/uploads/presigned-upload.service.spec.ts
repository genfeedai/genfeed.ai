import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { IngredientEntity } from '@api/collections/ingredients/entities/ingredient.entity';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { UploadedStorageQuotaExceededException } from '@api/collections/ingredients/utils/uploaded-storage-quota.util';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { CategoryPrismaUtil } from '@api/helpers/utils/category-prisma/category-prisma.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { PresignedUploadService } from '@api/services/uploads/presigned-upload.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  AssetScope,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpException, HttpStatus } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

const deployment = vi.hoisted(() => ({ isCloud: true }));
const uploadWindow = vi.hoisted(() => ({ seconds: 60 * 60 }));

vi.mock(
  '@api/collections/ingredients/constants/processing-timeout.constants',
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    get DIRECT_UPLOAD_WINDOW_SECONDS() {
      return uploadWindow.seconds;
    },
  }),
);

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isCloudDeployment: () => deployment.isCloud,
  isSelfHostedDeployment: () => false,
}));

// Mock legacy auth provider utilities

describe('PresignedUploadService', () => {
  let service: PresignedUploadService;
  let filesClientService: vi.Mocked<FilesClientService>;
  let sharedService: vi.Mocked<SharedService>;
  let ingredientsService: vi.Mocked<IngredientsService>;
  let metadataService: vi.Mocked<MetadataService>;
  let loggerService: vi.Mocked<LoggerService>;

  const mockUserId = testId('user');
  const mockOrganizationId = testId('org');
  const mockIngredientId = testId('ingredient');
  const mockMetadataId = testId('metadata');

  const mockUser = {
    emailAddresses: [{ emailAddress: 'test@example.com' }],
    id: mockUserId.toString(),
    organizationId: mockOrganizationId.toString(),
  } as unknown as User;

  const createIngredientEntity = (
    partial: Partial<IngredientEntity>,
  ): IngredientEntity =>
    ({
      id: mockIngredientId,
      brandId: 'test-object-id',
      category: IngredientCategory.IMAGE,
      metadataId: mockMetadataId,
      organizationId: mockOrganizationId,
      scope: AssetScope.USER,
      status: IngredientStatus.PROCESSING,
      userId: mockUserId,
      ...partial,
    }) as unknown as IngredientEntity;

  const createIngredientDocument = (
    partial: Partial<IngredientDocument>,
  ): IngredientDocument =>
    ({
      id: mockIngredientId,
      category: IngredientCategory.IMAGE,
      metadataId: mockMetadataId,
      organizationId: mockOrganizationId,
      status: IngredientStatus.PROCESSING,
      userId: mockUserId,
      s3Key: `ingredients/${partial.category === IngredientCategory.VIDEO ? 'videos' : 'images'}/${mockIngredientId}`,
      ...partial,
    }) as unknown as IngredientDocument;

  const createMetadataEntity = (
    partial: Partial<MetadataEntity> = {},
  ): MetadataEntity =>
    ({
      id: mockMetadataId,
      ...partial,
    }) as unknown as MetadataEntity;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PresignedUploadService,
        {
          provide: ConfigService,
          useValue: { isAuthorizedMediaDeliveryEnabled: true },
        },
        {
          provide: FilesClientService,
          useValue: {
            copyInS3: vi.fn().mockResolvedValue(undefined),
            deleteStoredObject: vi.fn().mockResolvedValue(undefined),
            getPresignedDownloadUrlForObjectKey: vi.fn(),
            getPresignedUploadUrl: vi.fn(),
            uploadToExistingObject: vi.fn(),
          },
        },
        {
          provide: SharedService,
          useValue: {
            createMediaDocuments: vi.fn(),
          },
        },
        {
          provide: IngredientsService,
          useValue: {
            findOne: vi.fn(),
            patch: vi.fn(),
          },
        },
        {
          provide: MetadataService,
          useValue: {
            patch: vi.fn(),
          },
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
      ],
    }).compile();

    service = module.get<PresignedUploadService>(PresignedUploadService);
    filesClientService = module.get(FilesClientService);
    sharedService = module.get(SharedService);
    ingredientsService = module.get(IngredientsService);
    metadataService = module.get(MetadataService);
    loggerService = module.get(LoggerService);

    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getPresignedUploadUrl', () => {
    it('should generate presigned URL for image upload', async () => {
      const body = {
        category: IngredientCategory.IMAGE,
        contentType: 'image/jpeg',
        filename: 'test-image.jpg',
        sizeBytes: 2048,
      };

      const mockIngredient = createIngredientEntity({
        category: IngredientCategory.IMAGE,
      });

      sharedService.createMediaDocuments.mockResolvedValue({
        ingredientData: mockIngredient,
        metadataData: createMetadataEntity(),
      });

      filesClientService.getPresignedUploadUrl.mockResolvedValue({
        publicUrl: `https://cdn.example.com/images/${mockIngredientId}`,
        s3Key: `ingredients/images/${mockIngredientId}`,
        uploadUrl: 'https://s3.amazonaws.com/bucket/upload?signature=abc',
      });

      const result = await service.getPresignedUploadUrl(mockUser, body);

      expect(ingredientsService.patch).toHaveBeenCalledWith(mockIngredientId, {
        mimeType: 'image/jpeg',
        s3Key: `ingredients/images/${mockIngredientId}`,
      });

      expect(result).toEqual({
        expiresIn: 3600,
        id: mockIngredientId.toString(),
        publicUrl: `https://cdn.example.com/images/${mockIngredientId}`,
        s3Key: `ingredients/images/${mockIngredientId}`,
        uploadMethod: 'PUT',
        uploadUrl: 'https://s3.amazonaws.com/bucket/upload?signature=abc',
      });

      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        mockUser,
        {
          category: IngredientCategory.IMAGE,
          extension: 'JPEG',
          label: body.filename,
          origin: IngredientOrigin.UPLOADED,
          scope: AssetScope.USER,
          status: IngredientStatus.PROCESSING,
        },
      );

      expect(filesClientService.getPresignedUploadUrl).toHaveBeenCalledWith(
        expect.stringMatching(/^[0-9a-f-]{36}$/),
        'images',
        body.contentType,
        50 * 1024 * 1024,
        2048,
      );
    });

    it('promises the caller the same window the cleanup job waits for', async () => {
      uploadWindow.seconds = 1200;
      sharedService.createMediaDocuments.mockResolvedValue({
        ingredientData: createIngredientEntity({}),
        metadataData: createMetadataEntity(),
      });
      filesClientService.getPresignedUploadUrl.mockResolvedValue({
        publicUrl: 'https://cdn.example.com/image',
        s3Key: 'ingredients/images/key',
        uploadUrl: 'https://storage.example.com/upload?signature=abc',
      });

      try {
        const grant = await service.getPresignedUploadUrl(mockUser, {
          contentType: 'image/jpeg',
          filename: 'image.jpg',
        });

        expect(grant.expiresIn).toBe(1200);
      } finally {
        uploadWindow.seconds = 60 * 60;
      }
    });

    it.each(['PUT', 'POST_JSON'] as const)(
      'should persist the exact files-service key before returning a %s grant',
      async (uploadMethod) => {
        sharedService.createMediaDocuments.mockResolvedValue({
          ingredientData: createIngredientEntity({}),
          metadataData: createMetadataEntity(),
        });
        const s3Key = 'ingredients/images/server-selected-key';
        filesClientService.getPresignedUploadUrl.mockResolvedValue({
          publicUrl: 'https://cdn.example.com/image',
          s3Key,
          uploadMethod,
          uploadUrl: 'https://storage.example.com/upload?signature=abc',
        });
        let finishPersistence: (() => void) | undefined;
        ingredientsService.patch.mockImplementation(
          () =>
            new Promise((resolve) => {
              finishPersistence = () =>
                resolve(createIngredientDocument({ s3Key }));
            }),
        );
        let returned = false;
        const grant = service
          .getPresignedUploadUrl(mockUser, {
            contentType: 'image/jpeg',
            filename: 'image.jpg',
          })
          .then((result) => {
            returned = true;
            return result;
          });
        await vi.waitFor(() => expect(finishPersistence).toBeDefined());
        expect(returned).toBe(false);
        expect(ingredientsService.patch).toHaveBeenCalledWith(
          mockIngredientId,
          { mimeType: 'image/jpeg', s3Key },
        );
        finishPersistence?.();
        await expect(grant).resolves.toEqual(
          expect.objectContaining({ s3Key, uploadMethod }),
        );
      },
    );

    it('should reject the grant when key persistence fails', async () => {
      sharedService.createMediaDocuments.mockResolvedValue({
        ingredientData: createIngredientEntity({}),
        metadataData: createMetadataEntity(),
      });
      filesClientService.getPresignedUploadUrl.mockResolvedValue({
        publicUrl: 'https://cdn.example.com/image',
        s3Key: 'ingredients/images/server-selected-key',
        uploadUrl: 'https://storage.example.com/upload',
      });
      ingredientsService.patch.mockRejectedValue(
        new Error('Persistence failed'),
      );
      await expect(
        service.getPresignedUploadUrl(mockUser, {
          contentType: 'image/jpeg',
          filename: 'image.jpg',
        }),
      ).rejects.toThrow('Persistence failed');
    });

    it.each(['', '   ', undefined])(
      'should reject a missing files-service key (%s)',
      async (s3Key) => {
        sharedService.createMediaDocuments.mockResolvedValue({
          ingredientData: createIngredientEntity({}),
          metadataData: createMetadataEntity(),
        });
        filesClientService.getPresignedUploadUrl.mockResolvedValue({
          publicUrl: 'https://cdn.example.com/image',
          s3Key,
          uploadUrl: 'https://storage.example.com/upload',
        } as Awaited<ReturnType<FilesClientService['getPresignedUploadUrl']>>);
        await expect(
          service.getPresignedUploadUrl(mockUser, {
            contentType: 'image/jpeg',
            filename: 'image.jpg',
          }),
        ).rejects.toThrow('Files service returned no storage key');
        expect(ingredientsService.patch).not.toHaveBeenCalled();
      },
    );

    it('should generate presigned URL for video upload', async () => {
      const body = {
        category: IngredientCategory.VIDEO,
        contentType: 'video/mp4',
        filename: 'test-video.mp4',
      };

      const mockIngredient = createIngredientEntity({
        category: IngredientCategory.VIDEO,
      });

      sharedService.createMediaDocuments.mockResolvedValue({
        ingredientData: mockIngredient,
        metadataData: createMetadataEntity(),
      });

      filesClientService.getPresignedUploadUrl.mockResolvedValue({
        publicUrl: `https://cdn.example.com/videos/${mockIngredientId}`,
        s3Key: `ingredients/videos/${mockIngredientId}`,
        uploadUrl: 'https://s3.amazonaws.com/bucket/upload?signature=xyz',
      });

      const result = await service.getPresignedUploadUrl(mockUser, body);

      expect(result.s3Key).toBe(`ingredients/videos/${mockIngredientId}`);
      expect(ingredientsService.patch).toHaveBeenCalledWith(mockIngredientId, {
        mimeType: 'video/mp4',
        s3Key: `ingredients/videos/${mockIngredientId}`,
      });
      expect(filesClientService.getPresignedUploadUrl).toHaveBeenCalledWith(
        expect.stringMatching(/^[0-9a-f-]{36}$/),
        'videos',
        body.contentType,
        100 * 1024 * 1024,
        undefined,
      );
    });

    it('should default to image category when not specified', async () => {
      const body = {
        contentType: 'image/png',
        filename: 'test.png',
      };

      const mockIngredient = createIngredientEntity({
        category: IngredientCategory.IMAGE,
      });

      sharedService.createMediaDocuments.mockResolvedValue({
        ingredientData: mockIngredient,
        metadataData: createMetadataEntity(),
      });

      filesClientService.getPresignedUploadUrl.mockResolvedValue({
        publicUrl: 'https://cdn.example.com/images/test',
        s3Key: 'ingredients/images/test',
        uploadUrl: 'https://s3.amazonaws.com/bucket/upload',
      });

      await service.getPresignedUploadUrl(mockUser, body);

      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        mockUser,
        expect.objectContaining({
          category: IngredientCategory.IMAGE,
        }),
      );
    });

    it('should extract the filename extension for allowed types without a label', async () => {
      sharedService.createMediaDocuments.mockResolvedValue({
        ingredientData: createIngredientEntity({}),
        metadataData: createMetadataEntity(),
      });
      filesClientService.getPresignedUploadUrl.mockResolvedValue({
        publicUrl: 'https://cdn.example.com/images/test',
        s3Key: 'ingredients/images/test',
        uploadUrl: 'https://s3.amazonaws.com/bucket/upload',
      });

      await service.getPresignedUploadUrl(mockUser, {
        category: IngredientCategory.IMAGE,
        contentType: 'image/heic',
        filename: 'phone.heic',
      });

      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        mockUser,
        expect.objectContaining({ extension: 'heic' }),
      );
    });

    it.each([
      ['application/pdf', IngredientCategory.IMAGE],
      ['application/octet-stream', IngredientCategory.IMAGE],
      ['text/html', IngredientCategory.IMAGE],
      ['image/svg+xml', IngredientCategory.IMAGE],
      ['image/png', IngredientCategory.VIDEO],
      ['video/mp4', IngredientCategory.MUSIC],
      ['', IngredientCategory.IMAGE],
    ])(
      'should reject %s for %s before creating any record',
      async (contentType, category) => {
        await expect(
          service.getPresignedUploadUrl(mockUser, {
            category,
            contentType,
            filename: 'file.bin',
            sizeBytes: 1024,
          }),
        ).rejects.toMatchObject({ status: HttpStatus.UNSUPPORTED_MEDIA_TYPE });

        expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
        expect(filesClientService.getPresignedUploadUrl).not.toHaveBeenCalled();
      },
    );

    it('should reject a category that cannot be uploaded directly', async () => {
      await expect(
        service.getPresignedUploadUrl(mockUser, {
          category: IngredientCategory.TEXT,
          contentType: 'text/plain',
          filename: 'a.txt',
        }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
      expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    });

    it.each([
      [
        IngredientCategory.INGREDIENT,
        'image/jpeg',
        IngredientCategory.IMAGE,
        'images',
        'JPEG',
      ],
      [
        IngredientCategory.INGREDIENT,
        'image/gif',
        IngredientCategory.GIF,
        'gifs',
        'GIF',
      ],
      [
        IngredientCategory.INGREDIENT,
        'video/mp4',
        IngredientCategory.VIDEO,
        'videos',
        'MP4',
      ],
      [
        IngredientCategory.INGREDIENT,
        'audio/mpeg',
        IngredientCategory.MUSIC,
        'musics',
        'MP3',
      ],
      [
        IngredientCategory.VOICE,
        'audio/mpeg',
        IngredientCategory.VOICE,
        'voices',
        'MP3',
      ],
    ] as const)(
      'stores %s %s as %s in %s',
      async (requested, contentType, stored, folder, extension) => {
        sharedService.createMediaDocuments.mockResolvedValue({
          ingredientData: createIngredientEntity({ category: stored }),
          metadataData: createMetadataEntity(),
        });
        filesClientService.getPresignedUploadUrl.mockResolvedValue({
          publicUrl: `https://cdn.example.com/${folder}/file`,
          s3Key: `ingredients/${folder}/file`,
          uploadUrl: 'https://s3.amazonaws.com/bucket/upload',
        });

        await service.getPresignedUploadUrl(mockUser, {
          category: requested,
          contentType,
          filename: 'upload.bin',
          sizeBytes: 2048,
        });

        expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
          mockUser,
          expect.objectContaining({
            category: CategoryPrismaUtil.toIngredientCategory(stored),
            extension,
            origin: IngredientOrigin.UPLOADED,
            status: IngredientStatus.PROCESSING,
          }),
        );
        expect(filesClientService.getPresignedUploadUrl).toHaveBeenCalledWith(
          expect.stringMatching(/^[0-9a-f-]{36}$/),
          folder,
          contentType,
          (folder === 'videos' ? 100 : 50) * 1024 * 1024,
          2048,
        );
      },
    );

    it('rejects a generic ingredient that is not media', async () => {
      await expect(
        service.getPresignedUploadUrl(mockUser, {
          category: IngredientCategory.INGREDIENT,
          contentType: 'text/plain',
          filename: 'note.txt',
          sizeBytes: 12,
        }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
      expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    });

    it('should reject an oversized declared upload before signing', async () => {
      await expect(
        service.getPresignedUploadUrl(mockUser, {
          category: IngredientCategory.IMAGE,
          contentType: 'image/png',
          filename: 'huge.png',
          sizeBytes: 51 * 1024 * 1024,
        }),
      ).rejects.toMatchObject({ status: HttpStatus.PAYLOAD_TOO_LARGE });

      expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
      expect(filesClientService.getPresignedUploadUrl).not.toHaveBeenCalled();
    });

    it('should let trusted callers raise the cap', async () => {
      sharedService.createMediaDocuments.mockResolvedValue({
        ingredientData: createIngredientEntity({}),
        metadataData: createMetadataEntity(),
      });
      filesClientService.getPresignedUploadUrl.mockResolvedValue({
        publicUrl: 'https://cdn.example.com/v',
        s3Key: 'ingredients/videos/v',
        uploadUrl: 'https://s3.amazonaws.com/bucket/upload',
      });

      await service.getPresignedUploadUrl(
        mockUser,
        {
          category: IngredientCategory.VIDEO,
          contentType: 'video/mp4',
          filename: 'big.mp4',
          sizeBytes: 2 * 1024 * 1024 * 1024,
        },
        { maxBytes: 10 * 1024 * 1024 * 1024 },
      );

      expect(filesClientService.getPresignedUploadUrl).toHaveBeenCalledWith(
        expect.any(String),
        'videos',
        'video/mp4',
        10 * 1024 * 1024 * 1024,
        2 * 1024 * 1024 * 1024,
      );
    });

    it('should default to jpg when no extension found', async () => {
      const body = {
        contentType: 'image/jpeg',
        filename: 'noextension',
      };

      const mockIngredient = createIngredientEntity({
        category: IngredientCategory.IMAGE,
      });

      sharedService.createMediaDocuments.mockResolvedValue({
        ingredientData: mockIngredient,
        metadataData: createMetadataEntity(),
      });

      filesClientService.getPresignedUploadUrl.mockResolvedValue({
        publicUrl: 'https://cdn.example.com/images/test',
        s3Key: 'ingredients/images/test',
        uploadUrl: 'https://s3.amazonaws.com/bucket/upload',
      });

      await service.getPresignedUploadUrl(mockUser, body);

      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        mockUser,
        expect.objectContaining({
          extension: 'JPEG',
        }),
      );
    });
  });

  describe('confirmUpload', () => {
    it('should confirm upload and extract metadata', async () => {
      const ingredientId = mockIngredientId.toString();

      const mockIngredient = createIngredientDocument({
        category: IngredientCategory.IMAGE,
      });

      ingredientsService.findOne.mockResolvedValue(mockIngredient);

      filesClientService.getPresignedDownloadUrlForObjectKey.mockResolvedValue(
        'https://s3.amazonaws.com/bucket/images/test?signature=abc',
      );

      filesClientService.uploadToExistingObject.mockResolvedValue({
        duration: undefined,
        hasAudio: false,
        height: 1080,
        size: 2048576,
        width: 1920,
      });

      ingredientsService.patch.mockResolvedValue(
        createIngredientDocument({
          ...mockIngredient,
          status: IngredientStatus.UPLOADED,
        }),
      );

      metadataService.patch.mockResolvedValue(createMetadataEntity());

      const result = await service.confirmUpload(mockUser, ingredientId);

      expect(result.status).toBe(IngredientStatus.UPLOADED);

      expect(ingredientsService.findOne).toHaveBeenCalledWith(
        {
          id: mockIngredientId,
          isDeleted: false,
          organizationId: mockOrganizationId,
          status: IngredientStatus.PROCESSING,
          userId: mockUserId,
        },
        [{ path: 'metadata' }],
      );

      expect(metadataService.patch).toHaveBeenCalledWith(mockMetadataId, {
        duration: undefined,
        hasAudio: false,
        height: 1080,
        size: 2048576,
        width: 1920,
      });

      expect(ingredientsService.patch).toHaveBeenCalledWith(ingredientId, {
        s3Key: `ingredients/images/${ingredientId}`,
        status: IngredientStatus.UPLOADED,
      });
    });

    it('should keep the existing key when reprocessing returns another key', async () => {
      const s3Key = 'ingredients/images/existing-key';
      ingredientsService.findOne.mockResolvedValue(
        createIngredientDocument({ s3Key }),
      );
      filesClientService.uploadToExistingObject.mockResolvedValue({
        height: 10,
        s3Key: 'ingredients/images/reprocessed-key',
        width: 10,
      });
      await service.confirmUpload(mockUser, mockIngredientId);
      expect(ingredientsService.patch).toHaveBeenCalledWith(mockIngredientId, {
        s3Key,
        status: IngredientStatus.UPLOADED,
      });
    });

    it('refuses keyless pending uploads without reconstructing a key from the ingredient ID', async () => {
      ingredientsService.findOne.mockResolvedValue(
        createIngredientDocument({ s3Key: undefined }),
      );
      await expect(
        service.confirmUpload(mockUser, mockIngredientId),
      ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });
      expect(
        filesClientService.getPresignedDownloadUrlForObjectKey,
      ).not.toHaveBeenCalled();
      expect(filesClientService.uploadToExistingObject).not.toHaveBeenCalled();
    });

    it('reads and processes the stored random object while patching the canonical ingredient', async () => {
      const s3Key = 'ingredients/images/unrelated-random-token';
      ingredientsService.findOne.mockResolvedValue(
        createIngredientDocument({ s3Key }),
      );
      filesClientService.getPresignedDownloadUrlForObjectKey.mockResolvedValue(
        'https://s3.test/random?signature=grant',
      );
      filesClientService.uploadToExistingObject.mockResolvedValue({
        height: 10,
        width: 10,
      });
      await service.confirmUpload(mockUser, mockIngredientId);
      expect(
        filesClientService.getPresignedDownloadUrlForObjectKey,
      ).toHaveBeenCalledWith(s3Key);
      expect(filesClientService.uploadToExistingObject).toHaveBeenCalledWith(
        s3Key,
        'images',
        { type: 'url', url: 'https://s3.test/random?signature=grant' },
      );
      expect(ingredientsService.patch).toHaveBeenCalledWith(mockIngredientId, {
        s3Key,
        status: IngredientStatus.UPLOADED,
      });
    });

    it.each(['download', 'upload'])(
      'should fail the ingredient and delete the object when %s fails',
      async (stage) => {
        ingredientsService.findOne.mockResolvedValue(
          createIngredientDocument({ category: IngredientCategory.VIDEO }),
        );
        if (stage === 'download') {
          filesClientService.getPresignedDownloadUrlForObjectKey.mockRejectedValue(
            new Error('Download failed'),
          );
        } else {
          filesClientService.uploadToExistingObject.mockRejectedValue(
            new Error('Upload failed'),
          );
        }

        await expect(
          service.confirmUpload(mockUser, mockIngredientId),
        ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });

        expect(ingredientsService.patch).toHaveBeenCalledTimes(1);
        expect(ingredientsService.patch).toHaveBeenCalledWith(
          mockIngredientId,
          { status: IngredientStatus.FAILED },
        );
        expect(ingredientsService.patch).not.toHaveBeenCalledWith(
          mockIngredientId,
          expect.objectContaining({ status: IngredientStatus.UPLOADED }),
        );
        expect(filesClientService.deleteStoredObject).toHaveBeenCalledWith(
          `ingredients/videos/${mockIngredientId}`,
        );
        expect(metadataService.patch).not.toHaveBeenCalled();
        expect(loggerService.error).toHaveBeenCalledWith(
          expect.stringContaining('failed to extract metadata'),
          undefined,
          expect.any(Object),
        );
      },
    );

    it.each([
      ['a 404', { response: { data: {}, status: 404 } }],
      [
        'a 400 that names the missing object',
        {
          response: {
            data: {
              message:
                'Failed to download file from URL: Request failed with status code 404',
            },
            status: 400,
          },
        },
      ],
    ])(
      'reports a missing stored object as not found and fails the upload (%s)',
      async (_label, upstream) => {
        ingredientsService.findOne.mockResolvedValue(
          createIngredientDocument({ category: IngredientCategory.IMAGE }),
        );
        filesClientService.uploadToExistingObject.mockRejectedValue(
          Object.assign(new Error('Request failed'), upstream),
        );

        const failure = await service
          .confirmUpload(mockUser, mockIngredientId)
          .catch((error: unknown) => error);

        expect(failure).toMatchObject({ status: HttpStatus.NOT_FOUND });
        expect(
          JSON.stringify((failure as HttpException).getResponse()),
        ).toContain('Upload it again');
        expect(ingredientsService.patch).toHaveBeenCalledWith(
          mockIngredientId,
          { status: IngredientStatus.FAILED },
        );
        expect(filesClientService.deleteStoredObject).not.toHaveBeenCalled();
        expect(loggerService.error).not.toHaveBeenCalled();
        expect(metadataService.patch).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['empty result', undefined],
      ['zero dimensions', { height: 0, size: 10, width: 0 }],
    ])(
      'should reject an image with %s instead of marking it uploaded',
      async (_label, uploadMeta) => {
        ingredientsService.findOne.mockResolvedValue(
          createIngredientDocument({ category: IngredientCategory.IMAGE }),
        );
        filesClientService.uploadToExistingObject.mockResolvedValue(
          uploadMeta as never,
        );

        await expect(
          service.confirmUpload(mockUser, mockIngredientId),
        ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });

        expect(ingredientsService.patch).toHaveBeenCalledWith(
          mockIngredientId,
          {
            status: IngredientStatus.FAILED,
          },
        );
        expect(metadataService.patch).not.toHaveBeenCalled();
      },
    );

    it('should confirm a valid audio upload', async () => {
      ingredientsService.findOne.mockResolvedValue(
        createIngredientDocument({
          category: IngredientCategory.AUDIO,
          s3Key: `ingredients/audios/${mockIngredientId}`,
        }),
      );
      filesClientService.uploadToExistingObject.mockResolvedValue({
        audioCodec: 'mp3',
        container: 'mp3',
        duration: 12.5,
        hasAudio: true,
        size: 1024,
      });
      ingredientsService.patch.mockResolvedValue(
        createIngredientDocument({ status: IngredientStatus.UPLOADED }),
      );

      await service.confirmUpload(mockUser, mockIngredientId);

      expect(metadataService.patch).toHaveBeenCalledWith(
        mockMetadataId,
        expect.objectContaining({ duration: 12.5, hasAudio: true }),
      );
      expect(ingredientsService.patch).toHaveBeenCalledWith(
        mockIngredientId,
        expect.objectContaining({ status: IngredientStatus.UPLOADED }),
      );
      expect(filesClientService.deleteStoredObject).not.toHaveBeenCalled();
    });

    it('should confirm readable audio that has no container duration', async () => {
      ingredientsService.findOne.mockResolvedValue(
        createIngredientDocument({
          category: IngredientCategory.AUDIO,
          s3Key: `ingredients/audios/${mockIngredientId}`,
        }),
      );
      filesClientService.uploadToExistingObject.mockResolvedValue({
        audioCodec: 'opus',
        container: 'matroska,webm',
        duration: 0,
        hasAudio: true,
        size: 2048,
      });
      ingredientsService.patch.mockResolvedValue(
        createIngredientDocument({ status: IngredientStatus.UPLOADED }),
      );

      await service.confirmUpload(mockUser, mockIngredientId);

      expect(filesClientService.deleteStoredObject).not.toHaveBeenCalled();
      expect(ingredientsService.patch).toHaveBeenCalledWith(
        mockIngredientId,
        expect.objectContaining({ status: IngredientStatus.UPLOADED }),
      );
    });

    it.each([
      ['empty result', undefined],
      ['no audio stream', { duration: 5, hasAudio: false, size: 10 }],
    ])(
      'should fail an audio upload with %s and delete the object',
      async (_label, uploadMeta) => {
        ingredientsService.findOne.mockResolvedValue(
          createIngredientDocument({
            category: IngredientCategory.AUDIO,
            s3Key: `ingredients/audios/${mockIngredientId}`,
          }),
        );
        filesClientService.uploadToExistingObject.mockResolvedValue(
          uploadMeta as never,
        );

        await expect(
          service.confirmUpload(mockUser, mockIngredientId),
        ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });

        expect(ingredientsService.patch).toHaveBeenCalledWith(
          mockIngredientId,
          { status: IngredientStatus.FAILED },
        );
        expect(filesClientService.deleteStoredObject).toHaveBeenCalledWith(
          `ingredients/audios/${mockIngredientId}`,
        );
        expect(metadataService.patch).not.toHaveBeenCalled();
      },
    );

    it('should surface the processing error even when storage cleanup fails', async () => {
      ingredientsService.findOne.mockResolvedValue(
        createIngredientDocument({}),
      );
      filesClientService.uploadToExistingObject.mockRejectedValue(
        new Error('corrupt'),
      );
      filesClientService.deleteStoredObject.mockRejectedValue(
        new Error('storage down'),
      );

      await expect(
        service.confirmUpload(mockUser, mockIngredientId),
      ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });
    });

    it('should reject an upload larger than the category cap', async () => {
      ingredientsService.findOne.mockResolvedValue(
        createIngredientDocument({ category: IngredientCategory.IMAGE }),
      );
      filesClientService.uploadToExistingObject.mockResolvedValue({
        height: 100,
        size: 51 * 1024 * 1024,
        width: 100,
      });

      await expect(
        service.confirmUpload(mockUser, mockIngredientId),
      ).rejects.toMatchObject({ status: HttpStatus.PAYLOAD_TOO_LARGE });

      expect(ingredientsService.patch).toHaveBeenCalledWith(mockIngredientId, {
        status: IngredientStatus.FAILED,
      });
      expect(filesClientService.deleteStoredObject).toHaveBeenCalled();
    });

    it('should honor a raised cap from trusted callers', async () => {
      const ingredient = createIngredientDocument({
        category: IngredientCategory.VIDEO,
      });
      ingredientsService.findOne.mockResolvedValue(ingredient);
      filesClientService.uploadToExistingObject.mockResolvedValue({
        height: 1080,
        size: 500 * 1024 * 1024,
        width: 1920,
      });
      ingredientsService.patch.mockResolvedValue(
        createIngredientDocument({ status: IngredientStatus.UPLOADED }),
      );

      await service.confirmUpload(mockUser, mockIngredientId, {
        maxBytes: 10 * 1024 * 1024 * 1024,
      });

      expect(ingredientsService.patch).toHaveBeenCalledWith(
        mockIngredientId,
        expect.objectContaining({ status: IngredientStatus.UPLOADED }),
      );
    });

    it('should throw NOT_FOUND when ingredient not found', async () => {
      const ingredientId = mockIngredientId.toString();

      ingredientsService.findOne.mockResolvedValue(null);

      await expect(
        service.confirmUpload(mockUser, ingredientId),
      ).rejects.toThrow(HttpException);

      await expect(
        service.confirmUpload(mockUser, ingredientId),
      ).rejects.toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            detail: 'No pending upload found with this ID',
            title: 'Upload not found',
          }),
          status: HttpStatus.NOT_FOUND,
        }),
      );
    });

    it('should handle video category correctly', async () => {
      const ingredientId = mockIngredientId.toString();

      const mockIngredient = createIngredientDocument({
        category: IngredientCategory.VIDEO,
      });

      ingredientsService.findOne.mockResolvedValue(mockIngredient);
      filesClientService.getPresignedDownloadUrlForObjectKey.mockResolvedValue(
        'https://s3.amazonaws.com/bucket/videos/test',
      );
      filesClientService.uploadToExistingObject.mockResolvedValue({
        duration: 10.5,
        hasAudio: true,
        height: 1080,
        size: 5242880,
        width: 1920,
      });

      ingredientsService.patch.mockResolvedValue(
        createIngredientDocument({
          ...mockIngredient,
          status: IngredientStatus.UPLOADED,
        }),
      );

      await service.confirmUpload(mockUser, ingredientId);

      expect(
        filesClientService.getPresignedDownloadUrlForObjectKey,
      ).toHaveBeenCalledWith(`ingredients/videos/${ingredientId}`);

      expect(filesClientService.uploadToExistingObject).toHaveBeenCalledWith(
        `ingredients/videos/${ingredientId}`,
        'videos',
        expect.objectContaining({
          type: 'url',
        }),
      );
    });

    it('should handle a populated metadata relation', async () => {
      const ingredientId = mockIngredientId.toString();

      const mockIngredient = createIngredientDocument({
        category: IngredientCategory.IMAGE,
        metadata: { id: mockMetadataId } as never,
      });

      ingredientsService.findOne.mockResolvedValue(mockIngredient);
      filesClientService.getPresignedDownloadUrlForObjectKey.mockResolvedValue(
        'https://s3.amazonaws.com/test',
      );
      filesClientService.uploadToExistingObject.mockResolvedValue({
        height: 600,
        size: 1024000,
        width: 800,
      });
      ingredientsService.patch.mockResolvedValue(
        createIngredientDocument({
          ...mockIngredient,
          status: IngredientStatus.UPLOADED,
        }),
      );
      metadataService.patch.mockResolvedValue(createMetadataEntity());

      await service.confirmUpload(mockUser, ingredientId);

      expect(metadataService.patch).toHaveBeenCalledWith(
        mockMetadataId,
        expect.any(Object),
      );
    });
  });
  describe('registerStoredVideo', () => {
    const s3Key = 'ingredients/videos/visitor-upload';
    const input = {
      brandId: testId('brand'),
      contentType: 'video/quicktime',
      label: 'Free clip source',
      s3Key,
    };
    let contentRange: string | undefined;

    beforeEach(() => {
      contentRange = 'bytes 0-0/52428800';
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response('x', {
              headers: contentRange ? { 'content-range': contentRange } : {},
              status: 206,
            }),
        ),
      );
      filesClientService.getPresignedDownloadUrlForObjectKey.mockResolvedValue(
        'https://s3.amazonaws.com/bucket/visitor-upload?signature=abc',
      );
      sharedService.createMediaDocuments.mockResolvedValue({
        ingredientData: createIngredientDocument({}),
        metadataData: createMetadataEntity(),
      } as never);
      ingredientsService.patch.mockImplementation((async (
        _id: string,
        patch: Partial<IngredientDocument>,
      ) => createIngredientDocument(patch)) as never);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('records the stored file as an upload with its real size', async () => {
      await expect(
        service.registerStoredVideo(mockUser, input),
      ).resolves.toMatchObject({
        mimeType: 'video/quicktime',
        s3Key,
        status: IngredientStatus.UPLOADED,
      });
      expect(
        sharedService.createMediaDocuments.mock.calls[0]?.[1],
      ).toMatchObject({
        brandId: input.brandId,
        category: IngredientCategory.VIDEO,
        extension: 'MOV',
        origin: IngredientOrigin.UPLOADED,
        size: 52428800,
      });
    });

    it('does not file a video without a brand under the current brand', async () => {
      await service.registerStoredVideo(
        { ...mockUser, brandId: testId('brand', 2) },
        { ...input, brandId: undefined },
      );

      const [owner, documents] =
        sharedService.createMediaDocuments.mock.calls[0] ?? [];
      expect(documents?.brandId ?? owner?.brandId).toBe('');
    });

    it('leaves nothing behind when the upload limit is reached', async () => {
      // SharedService refuses before it writes any record.
      sharedService.createMediaDocuments.mockRejectedValue(
        new UploadedStorageQuotaExceededException(),
      );

      await expect(
        service.registerStoredVideo(mockUser, input),
      ).rejects.toBeInstanceOf(UploadedStorageQuotaExceededException);
      expect(ingredientsService.patch).not.toHaveBeenCalled();
      expect(filesClientService.deleteStoredObject).not.toHaveBeenCalled();
    });

    it('refuses a file whose size is unknown before creating a record', async () => {
      contentRange = undefined;

      await expect(
        service.registerStoredVideo(mockUser, input),
      ).rejects.toThrow('size of the stored file');
      expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    });

    it('never deletes the stored file when the record cannot be saved', async () => {
      ingredientsService.patch.mockRejectedValueOnce(new Error('db down'));

      await expect(
        service.registerStoredVideo(mockUser, input),
      ).rejects.toThrow('db down');
      expect(filesClientService.deleteStoredObject).not.toHaveBeenCalled();
    });
  });

  describe('confirmPublicImageUpload', () => {
    /** The public tree: destination key to the object copied there. */
    let publicTree: Map<string, string>;

    const pendingUpload = (partial: Partial<IngredientDocument> = {}) =>
      createIngredientDocument({
        category: IngredientCategory.IMAGE,
        mimeType: 'image/png',
        ...partial,
      });

    /** First bytes of the object in storage, as the range read sees them. */
    const PNG_HEAD = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d,
    ]);
    const JPEG_HEAD = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
    const SVG_HEAD = new TextEncoder().encode('<svg xmlns="http://www.w3');
    let storedHead: Uint8Array;

    const givenReadableUpload = (pending: IngredientDocument) => {
      ingredientsService.findOne.mockResolvedValue(pending);
      filesClientService.getPresignedDownloadUrlForObjectKey.mockResolvedValue(
        'https://s3.amazonaws.com/bucket/images/test?signature=abc',
      );
      filesClientService.uploadToExistingObject.mockResolvedValue({
        height: 900,
        size: 232372,
        width: 1600,
      });
      metadataService.patch.mockResolvedValue(createMetadataEntity());
      ingredientsService.patch.mockResolvedValue(
        createIngredientDocument({
          ...pending,
          status: IngredientStatus.UPLOADED,
        }),
      );
    };

    beforeEach(() => {
      deployment.isCloud = true;
      publicTree = new Map();
      storedHead = PNG_HEAD;
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () => new Response(Buffer.from(storedHead), { status: 206 }),
        ),
      );
      filesClientService.copyInS3.mockImplementation(
        async (sourceKey: string, destinationKey: string) => {
          publicTree.set(destinationKey, sourceKey);
          return `https://cdn.genfeed.ai/${destinationKey}`;
        },
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('copies a confirmed PNG to a permanent public path and returns its URL', async () => {
      givenReadableUpload(pendingUpload());

      const result = await service.confirmPublicImageUpload(
        mockUser,
        mockIngredientId.toString(),
      );

      const publicKey = `assets/articles/${mockOrganizationId}/${mockIngredientId}.png`;
      expect(result.publicUrl).toBe(`https://cdn.genfeed.ai/${publicKey}`);
      expect(result.ingredient.status).toBe(IngredientStatus.UPLOADED);
      expect([...publicTree.entries()]).toEqual([
        [publicKey, `ingredients/images/${mockIngredientId}`],
      ]);
    });

    it('names a JPEG upload with the jpg extension', async () => {
      storedHead = JPEG_HEAD;
      givenReadableUpload(pendingUpload({ mimeType: 'image/jpeg' }));

      const result = await service.confirmPublicImageUpload(
        mockUser,
        mockIngredientId.toString(),
      );

      expect(result.publicUrl).toMatch(/\.jpg$/);
      expect(publicTree.size).toBe(1);
    });

    it('publishes nothing for a video upload and leaves it pending', async () => {
      givenReadableUpload(
        pendingUpload({
          category: IngredientCategory.VIDEO,
          mimeType: 'video/mp4',
        }),
      );

      await expect(
        service.confirmPublicImageUpload(mockUser, mockIngredientId.toString()),
      ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });

      expect(publicTree.size).toBe(0);
      expect(filesClientService.uploadToExistingObject).not.toHaveBeenCalled();
      expect(ingredientsService.patch).not.toHaveBeenCalled();
    });

    it('publishes nothing for an image type outside the allowlist', async () => {
      givenReadableUpload(pendingUpload({ mimeType: 'image/svg+xml' }));

      await expect(
        service.confirmPublicImageUpload(mockUser, mockIngredientId.toString()),
      ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });

      expect(publicTree.size).toBe(0);
    });

    it('publishes nothing for an asset the caller has no pending upload for', async () => {
      // Another organization's asset, an asset already in the Library and a
      // private asset all fail the same scoped lookup.
      ingredientsService.findOne.mockResolvedValue(null);

      await expect(
        service.confirmPublicImageUpload(mockUser, mockIngredientId.toString()),
      ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });

      expect(publicTree.size).toBe(0);
      expect(ingredientsService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          isDeleted: false,
          organizationId: mockOrganizationId,
          status: IngredientStatus.PROCESSING,
          userId: mockUserId,
        }),
        expect.anything(),
      );
    });

    it('publishes nothing for a file whose bytes are not the declared image type', async () => {
      storedHead = SVG_HEAD;
      givenReadableUpload(pendingUpload({ mimeType: 'image/png' }));

      await expect(
        service.confirmPublicImageUpload(mockUser, mockIngredientId.toString()),
      ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });

      expect(publicTree.size).toBe(0);
      expect(ingredientsService.patch).toHaveBeenCalledWith(
        mockIngredientId.toString(),
        { status: IngredientStatus.FAILED },
      );
      expect(filesClientService.deleteStoredObject).toHaveBeenCalledWith(
        `ingredients/images/${mockIngredientId}`,
      );
    });

    it('publishes nothing for a JPEG declared as a PNG', async () => {
      storedHead = JPEG_HEAD;
      givenReadableUpload(pendingUpload({ mimeType: 'image/png' }));

      await expect(
        service.confirmPublicImageUpload(mockUser, mockIngredientId.toString()),
      ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });

      expect(publicTree.size).toBe(0);
    });

    it('publishes nothing for an image above the public image cap', async () => {
      givenReadableUpload(pendingUpload());
      filesClientService.uploadToExistingObject.mockResolvedValue({
        height: 900,
        size: 6 * 1024 * 1024,
        width: 1600,
      });

      await expect(
        service.confirmPublicImageUpload(mockUser, mockIngredientId.toString()),
      ).rejects.toMatchObject({ status: HttpStatus.PAYLOAD_TOO_LARGE });

      expect(publicTree.size).toBe(0);
    });

    it('lets a failed copy be repeated instead of stranding the asset', async () => {
      givenReadableUpload(pendingUpload());
      filesClientService.copyInS3.mockRejectedValueOnce(
        new Error('files service timeout'),
      );

      await expect(
        service.confirmPublicImageUpload(mockUser, mockIngredientId.toString()),
      ).rejects.toThrow('files service timeout');

      expect(publicTree.size).toBe(0);
      expect(ingredientsService.patch).toHaveBeenLastCalledWith(
        mockIngredientId.toString(),
        { status: IngredientStatus.PROCESSING },
      );

      // The asset is pending again, so the same call now succeeds.
      ingredientsService.patch.mockResolvedValue(
        createIngredientDocument({
          ...pendingUpload(),
          status: IngredientStatus.UPLOADED,
        }),
      );
      const retried = await service.confirmPublicImageUpload(
        mockUser,
        mockIngredientId.toString(),
      );
      expect(retried.publicUrl).toBe(
        `https://cdn.genfeed.ai/assets/articles/${mockOrganizationId}/${mockIngredientId}.png`,
      );
      expect(publicTree.size).toBe(1);
    });

    it('returns the URL the files service reports for its own CDN', async () => {
      givenReadableUpload(pendingUpload());
      filesClientService.copyInS3.mockImplementation(
        async (sourceKey: string, destinationKey: string) => {
          publicTree.set(destinationKey, sourceKey);
          return `https://cdn.staging.example/${destinationKey}`;
        },
      );

      const result = await service.confirmPublicImageUpload(
        mockUser,
        mockIngredientId.toString(),
      );

      expect(result.publicUrl).toMatch(/^https:\/\/cdn\.staging\.example\//);
    });

    it('publishes nothing when the upload cannot be read as an image', async () => {
      givenReadableUpload(pendingUpload());
      filesClientService.uploadToExistingObject.mockRejectedValue(
        new Error('not an image'),
      );

      await expect(
        service.confirmPublicImageUpload(mockUser, mockIngredientId.toString()),
      ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });

      expect(publicTree.size).toBe(0);
    });

    it('refuses outside the cloud deployment', async () => {
      deployment.isCloud = false;
      givenReadableUpload(pendingUpload());

      await expect(
        service.confirmPublicImageUpload(mockUser, mockIngredientId.toString()),
      ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });

      expect(publicTree.size).toBe(0);
      expect(ingredientsService.findOne).not.toHaveBeenCalled();
    });
  });

  describe('thumbnailKey persistence and rejection cleanup', () => {
    it('persists thumbnailKey when confirmUpload returns one', async () => {
      const pending = createIngredientDocument({
        category: IngredientCategory.IMAGE,
        s3Key: `ingredients/images/${mockIngredientId}`,
      });
      ingredientsService.findOne.mockResolvedValue(pending);
      filesClientService.uploadToExistingObject.mockResolvedValue({
        height: 1200,
        s3Key: `ingredients/images/${mockIngredientId}`,
        size: 120_000,
        thumbnailKey: `ingredients/images/${mockIngredientId}-thumb.webp`,
        width: 1600,
      });

      await service.confirmUpload(mockUser, mockIngredientId.toString());

      expect(ingredientsService.patch).toHaveBeenCalledWith(
        mockIngredientId.toString(),
        {
          s3Key: `ingredients/images/${mockIngredientId}`,
          status: IngredientStatus.UPLOADED,
          thumbnailKey: `ingredients/images/${mockIngredientId}-thumb.webp`,
        },
      );
    });

    it('deletes both s3Key and thumbnailKey when a confirmed upload exceeds the byte cap', async () => {
      const pending = createIngredientDocument({
        category: IngredientCategory.IMAGE,
        s3Key: `ingredients/images/${mockIngredientId}`,
      });
      ingredientsService.findOne.mockResolvedValue(pending);
      filesClientService.uploadToExistingObject.mockResolvedValue({
        height: 1200,
        s3Key: `ingredients/images/${mockIngredientId}`,
        size: 999_999_999,
        thumbnailKey: `ingredients/images/${mockIngredientId}-thumb.webp`,
        width: 1600,
      });

      await expect(
        service.confirmUpload(mockUser, mockIngredientId.toString(), {
          maxBytes: 1024,
        }),
      ).rejects.toMatchObject({ status: HttpStatus.PAYLOAD_TOO_LARGE });

      expect(filesClientService.deleteStoredObject).toHaveBeenCalledWith(
        `ingredients/images/${mockIngredientId}`,
      );
      expect(filesClientService.deleteStoredObject).toHaveBeenCalledWith(
        `ingredients/images/${mockIngredientId}-thumb.webp`,
      );
    });
  });
});
