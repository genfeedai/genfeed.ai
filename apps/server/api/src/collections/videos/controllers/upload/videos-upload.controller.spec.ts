import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { VideosUploadController } from '@api/collections/videos/controllers/upload/videos-upload.controller';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { UploadValidationPipe } from '@api/helpers/pipes/upload-validation/upload-validation.pipe';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { metadataTableWorld } from '@api-test/fixtures/metadata-row.world';
import { IngredientOrigin } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

// Mock serializers to avoid real serialization in unit tests
vi.mock('@genfeedai/serializers', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@genfeedai/serializers')>();
  return {
    ...actual,
    IngredientUploadSerializer: {
      opts: {},
      serialize: vi.fn((data) => data),
    },
  };
});

// Mock response util to return data directly
vi.mock('@api/helpers/utils/response/response.util', () => ({
  returnBadRequest: vi.fn((response) => {
    throw { response, status: 400 };
  }),
  returnNotFound: vi.fn((type, id) => ({
    errors: [
      { detail: `${type} ${id} not found`, status: '404', title: 'Not Found' },
    ],
  })),
  serializeSingle: vi.fn((_req, _serializer, data) => data),
}));

describe('VideosUploadController', () => {
  let controller: VideosUploadController;
  let filesClientService: FilesClientService;
  let sharedService: SharedService;

  const mockReq = { originalUrl: '/videos/upload' } as unknown as Request;

  const mockUser = {
    id: 'user_123',
    brandId: testId('brand'),
    organizationId: testId('org'),
    userId: testId('user'),
  } as unknown as User;

  const mockFile: Express.Multer.File = {
    buffer: Buffer.from('fake video data'),
    destination: '',
    encoding: '7bit',
    fieldname: 'file',
    filename: '',
    mimetype: 'video/mp4',
    originalname: 'test.mp4',
    path: '',
    size: 10 * 1024 * 1024, // 10MB
    stream: null,
  } as unknown as Express.Multer.File;

  const mockServices = {
    filesClientService: {
      uploadToS3: vi.fn().mockResolvedValue({
        duration: 60,
        height: 1080,
        publicUrl: 'https://cdn.example/videos/upload.mp4',
        s3Key: 'videos/upload.mp4',
        size: 10 * 1024 * 1024,
        width: 1920,
      }),
    },
    ingredientsService: { patch: vi.fn() },
    loggerService: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
    metadataService: { patch: vi.fn() },
    sharedService: {
      createMediaDocuments: vi.fn().mockResolvedValue({
        ingredientData: {
          _id: testId('ingredient'),
          category: 'video',
        },
        metadataData: {
          _id: testId('metadata'),
        },
      }),
    },
    websocketService: {
      publishIngredientStatus: vi.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [VideosUploadController],
      providers: [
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
        {
          provide: NotificationsPublisherService,
          useValue: mockServices.websocketService,
        },
      ],
    })
      .overrideGuard(BetterAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<VideosUploadController>(VideosUploadController);
    filesClientService = module.get<FilesClientService>(FilesClientService);
    sharedService = module.get<SharedService>(SharedService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('createUpload', () => {
    it('should upload a video file successfully', async () => {
      const result = await controller.createUpload(mockReq, mockUser, mockFile);

      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ origin: IngredientOrigin.UPLOADED }),
      );
      expect(filesClientService.uploadToS3).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('stores only the media fields of the upload on metadata', async () => {
      const metadata = metadataTableWorld();
      mockServices.metadataService.patch.mockImplementationOnce(metadata.patch);

      await controller.createUpload(mockReq, mockUser, mockFile);

      expect([...metadata.rows.values()]).toEqual([
        { duration: 60, height: 1080, size: 10 * 1024 * 1024, width: 1920 },
      ]);
    });

    it('should throw error when file is missing', () => {
      const pipe = new UploadValidationPipe({
        allowedExtensions: ['mp4', 'avi', 'mov', 'mkv', 'webm'],
        allowedMimeTypes: [
          'video/mp4',
          'video/avi',
          'video/quicktime',
          'video/x-matroska',
          'video/webm',
        ],
        maxSizeBytes: 100 * 1024 * 1024,
      });
      expect(() =>
        pipe.transform(null as unknown as Express.Multer.File),
      ).toThrow(HttpException);
    });

    it('should throw error when file validation fails', () => {
      const pipe = new UploadValidationPipe({
        allowedExtensions: ['mp4', 'avi', 'mov', 'mkv', 'webm'],
        allowedMimeTypes: [
          'video/mp4',
          'video/avi',
          'video/quicktime',
          'video/x-matroska',
          'video/webm',
        ],
        maxSizeBytes: 100 * 1024 * 1024,
      });
      const invalidFile = {
        ...mockFile,
        mimetype: 'invalid/type',
      } as unknown as Express.Multer.File;
      expect(() => pipe.transform(invalidFile)).toThrow(HttpException);
    });
  });
});
