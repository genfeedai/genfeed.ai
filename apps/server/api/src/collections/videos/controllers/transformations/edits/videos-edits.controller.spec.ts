import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { brandLimitedLookup } from '@api-test/fixtures/brand-limited-lookup.fixture';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { Request } from 'express';

vi.mock('@api/collections/ingredients/services/ingredients.service', () => ({
  IngredientsService: class {},
}));
vi.mock('@api/collections/metadata/services/metadata.service', () => ({
  MetadataService: class {},
}));
vi.mock('@api/services/files-microservice/client/files-client.service', () => ({
  FilesClientService: class {},
}));
vi.mock(
  '@api/services/notifications/publisher/notifications-publisher.service',
  () => ({
    NotificationsPublisherService: class {},
  }),
);
vi.mock('@api/shared/services/shared/shared.service', () => ({
  SharedService: class {},
}));
vi.mock('@api/collections/videos/services/videos.service', () => ({
  VideosService: class {},
}));

import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { VideosEditsController } from '@api/collections/videos/controllers/transformations/edits/videos-edits.controller';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { IngredientRelationKind } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';

const brandId = testId('brand');
const videoId = testId('video');
const organizationId = testId('org');
const userId = testId('user');
const ingredientId = testId('ingredient');
const metadataId = testId('metadata');

const mockRequest = {
  originalUrl: '/api/videos',
  params: {},
  query: {},
} as unknown as Request;

const mockVideo = {
  brand: brandId,
  category: 'video',
  id: videoId,
  organization: organizationId,
  status: 'completed',
  user: userId,
};

const mockUser = {
  id: 'user_123',
  brandId,
  organizationId,
  userId,
} as unknown as User;

describe('VideosEditsController', () => {
  let controller: VideosEditsController;

  const mockServices = {
    configService: {
      ingredientsEndpoint: 'https://api.example.com',
      isAuthorizedMediaDeliveryEnabled: false,
    },
    authorizedMediaUrls: { issueServerPublish: vi.fn() },
    fileQueueService: {
      processVideo: vi.fn().mockResolvedValue({ jobId: 'job123' }),
      waitForJob: vi.fn().mockResolvedValue({ outputPath: '/tmp/video.mp4' }),
    },
    filesClientService: { uploadToS3: vi.fn() },
    ingredientsService: { patch: vi.fn() },
    loggerService: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
    metadataService: {
      findOne: vi.fn(),
      findOneSelect: delegateFindOneSelect(),
      patch: vi.fn(),
    },
    sharedService: {
      createMediaDocuments: vi.fn().mockResolvedValue({
        ingredientData: { id: ingredientId },
        metadataData: { id: metadataId },
      }),
    },
    videosService: { findOne: vi.fn(), findOneSelect: delegateFindOneSelect() },
    websocketService: {
      publishMediaFailed: vi.fn(),
      publishVideoComplete: vi.fn(),
    },
  };

  beforeEach(async () => {
    mockServices.configService.isAuthorizedMediaDeliveryEnabled = false;
    const module: TestingModule = await Test.createTestingModule({
      controllers: [VideosEditsController],
      providers: [
        {
          provide: AuthorizedMediaUrlService,
          useValue: mockServices.authorizedMediaUrls,
        },
        { provide: ConfigService, useValue: mockServices.configService },
        { provide: FileQueueService, useValue: mockServices.fileQueueService },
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
        { provide: VideosService, useValue: mockServices.videosService },
        {
          provide: NotificationsPublisherService,
          useValue: mockServices.websocketService,
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<VideosEditsController>(VideosEditsController);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('uses the freshly authorized source URL when media delivery is activated', async () => {
    mockServices.configService.isAuthorizedMediaDeliveryEnabled = true;
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    mockServices.authorizedMediaUrls.issueServerPublish.mockResolvedValueOnce(
      new Map([
        [videoId, 'https://authorized.test/random-source?signature=grant'],
      ]),
    );
    await controller.trimVideo(mockRequest, mockUser, videoId, {
      startTime: 2,
      endTime: 10,
    });
    expect(
      mockServices.authorizedMediaUrls.issueServerPublish,
    ).toHaveBeenCalledWith(mockUser.organizationId.toString(), [videoId]);
    expect(mockServices.fileQueueService.processVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          inputPath: 'https://authorized.test/random-source?signature=grant',
        }),
      }),
    );
  });

  it('rejects an issuer scope denial before queueing a transformation', async () => {
    mockServices.configService.isAuthorizedMediaDeliveryEnabled = true;
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    mockServices.authorizedMediaUrls.issueServerPublish.mockRejectedValueOnce(
      new Error('Scoped media unavailable'),
    );
    await expect(
      controller.trimVideo(mockRequest, mockUser, videoId, {
        startTime: 2,
        endTime: 10,
      }),
    ).rejects.toThrow('Scoped media unavailable');
    expect(mockServices.fileQueueService.processVideo).not.toHaveBeenCalled();
    expect(
      mockServices.sharedService.createMediaDocuments,
    ).not.toHaveBeenCalled();
  });

  it('leaves no processing child when text overlay cannot resolve its source', async () => {
    mockServices.configService.isAuthorizedMediaDeliveryEnabled = true;
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    mockServices.metadataService.findOne.mockResolvedValue({
      height: 1080,
      ingredient: videoId,
      width: 1920,
    });
    mockServices.authorizedMediaUrls.issueServerPublish.mockRejectedValueOnce(
      new Error('Scoped media unavailable'),
    );
    await expect(
      controller.addTextOverlay(mockRequest, mockUser, videoId, {
        position: 'top',
        text: 'Hello',
      }),
    ).rejects.toThrow('Scoped media unavailable');
    expect(
      mockServices.sharedService.createMediaDocuments,
    ).not.toHaveBeenCalled();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should trim video and return serialized ingredient', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    const result = await controller.trimVideo(mockRequest, mockUser, videoId, {
      endTime: 10,
      startTime: 2,
    });
    expect(result).toBeDefined();
    expect(
      mockServices.sharedService.createMediaDocuments.mock.calls[0][1],
    ).toMatchObject({
      parentId: videoId,
      relationKind: IngredientRelationKind.TRANSFORMATION,
    });
    expect(mockServices.fileQueueService.processVideo).toHaveBeenCalled();
  });

  it('should throw NOT_FOUND when video does not exist for trim', async () => {
    mockServices.videosService.findOne.mockResolvedValue(null);
    await expect(
      controller.trimVideo(mockRequest, mockUser, 'nonexistent', {
        endTime: 5,
        startTime: 0,
      }),
    ).rejects.toThrow(HttpException);
  });

  it('should reject trim duration less than 2 seconds', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    await expect(
      controller.trimVideo(mockRequest, mockUser, videoId, {
        endTime: 1,
        startTime: 0,
      }),
    ).rejects.toThrow(HttpException);
    try {
      await controller.trimVideo(mockRequest, mockUser, videoId, {
        endTime: 1,
        startTime: 0,
      });
    } catch (error) {
      expect((error as HttpException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
    }
  });

  it('should reject trim duration greater than 15 seconds', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    await expect(
      controller.trimVideo(mockRequest, mockUser, videoId, {
        endTime: 20,
        startTime: 0,
      }),
    ).rejects.toThrow(HttpException);
  });

  it('should reject negative startTime for trim', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    await expect(
      controller.trimVideo(mockRequest, mockUser, videoId, {
        endTime: 5,
        startTime: -1,
      }),
    ).rejects.toThrow(HttpException);
  });

  it('should add text overlay and return serialized ingredient', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    mockServices.metadataService.findOne.mockResolvedValue({
      height: 1080,
      ingredient: videoId,
      width: 1920,
    });
    const result = await controller.addTextOverlay(
      mockRequest,
      mockUser,
      videoId,
      { position: 'top', text: 'Hello World' },
    );
    expect(result).toBeDefined();
    expect(
      mockServices.sharedService.createMediaDocuments.mock.calls[0][1],
    ).toMatchObject({
      parentId: videoId,
      relationKind: IngredientRelationKind.TRANSFORMATION,
    });
    expect(mockServices.fileQueueService.processVideo).toHaveBeenCalled();
  });

  it('tells the user when the text overlay fails', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    mockServices.metadataService.findOne.mockResolvedValue({
      height: 1080,
      ingredient: videoId,
      width: 1920,
    });
    mockServices.fileQueueService.processVideo.mockRejectedValueOnce(
      new Error('render failed'),
    );

    await controller.addTextOverlay(mockRequest, mockUser, videoId, {
      text: 'Hello',
    });

    await vi.waitFor(() =>
      expect(
        mockServices.websocketService.publishMediaFailed.mock.calls[0]?.[1],
      ).toBe('Failed to add text overlay'),
    );
  });

  describe('text overlay font', () => {
    const overlayParams = () =>
      mockServices.fileQueueService.processVideo.mock.calls.at(-1)?.[0].params;

    beforeEach(() => {
      mockServices.metadataService.findOne.mockResolvedValue({
        height: 1080,
        ingredient: videoId,
        width: 1920,
      });
    });

    it('should use the requested font and normalize it to its key', async () => {
      mockServices.videosService.findOne.mockResolvedValue(mockVideo);
      await controller.addTextOverlay(mockRequest, mockUser, videoId, {
        fontFamily: 'POPPINS_BOLD',
        text: 'Hi',
      });
      expect(overlayParams()?.fontFamily).toBe('poppins-bold');
    });

    it('should fall back to the font picked in the prompt bar', async () => {
      mockServices.videosService.findOne.mockResolvedValue({
        ...mockVideo,
        prompt: { fontFamily: 'bebas-neue' },
      });
      await controller.addTextOverlay(mockRequest, mockUser, videoId, {
        text: 'Hi',
      });
      expect(overlayParams()?.fontFamily).toBe('bebas-neue');
    });

    it('should ignore unknown fonts', async () => {
      mockServices.videosService.findOne.mockResolvedValue(mockVideo);
      await controller.addTextOverlay(mockRequest, mockUser, videoId, {
        fontFamily: '../../etc/passwd',
        text: 'Hi',
      });
      expect(overlayParams()).not.toHaveProperty('fontFamily');
    });
  });

  it('should throw BAD_REQUEST when text overlay has empty text', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    await expect(
      controller.addTextOverlay(mockRequest, mockUser, videoId, { text: '' }),
    ).rejects.toThrow(HttpException);
  });

  it('should throw NOT_FOUND when video metadata is missing for overlay', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    mockServices.metadataService.findOne.mockResolvedValue(null);
    await expect(
      controller.addTextOverlay(mockRequest, mockUser, videoId, { text: 'Hi' }),
    ).rejects.toThrow(HttpException);
  });

  it('should throw NOT_FOUND when video does not exist for overlay', async () => {
    mockServices.videosService.findOne.mockResolvedValue(null);
    await expect(
      controller.addTextOverlay(mockRequest, mockUser, 'nonexistent', {
        text: 'Hi',
      }),
    ).rejects.toThrow(HttpException);
  });

  it('should pass correct processVideo type for trim', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    await controller.trimVideo(mockRequest, mockUser, videoId, {
      endTime: 5,
      startTime: 0,
    });
    expect(mockServices.fileQueueService.processVideo).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'trim-video' }),
    );
  });

  it.each([
    [
      'trim',
      () =>
        controller.trimVideo(mockRequest, mockUser, videoId, {
          endTime: 5,
          startTime: 0,
        }),
    ],
    [
      'text overlay',
      () =>
        controller.addTextOverlay(mockRequest, mockUser, videoId, {
          text: 'Hi',
        }),
    ],
  ])(
    'asks the files service to discard the %s output once it is stored',
    async (_label, edit) => {
      mockServices.videosService.findOne.mockResolvedValue(mockVideo);
      mockServices.metadataService.findOne.mockResolvedValue({
        height: 1080,
        width: 1920,
      });
      const sources: unknown[] = [];
      mockServices.filesClientService.uploadToS3.mockImplementationOnce(
        async (_id: string, _type: string, source: unknown) => {
          sources.push(source);
          return { s3Key: `videos/${ingredientId}` };
        },
      );

      await edit();

      await vi.waitFor(() =>
        expect(sources).toEqual([
          { discardAfterUpload: true, path: '/tmp/video.mp4', type: 'file' },
        ]),
      );
    },
  );

  it.each([
    [
      'trim',
      (user: User) =>
        controller.trimVideo(mockRequest, user, videoId, {
          endTime: 5,
          startTime: 0,
        }),
    ],
    [
      'text overlay',
      (user: User) =>
        controller.addTextOverlay(mockRequest, user, videoId, { text: 'Hi' }),
    ],
  ])(
    'keeps a key limited to some brands on videos of those brands for %s',
    async (_label, edit) => {
      mockServices.videosService.findOne.mockImplementation(
        brandLimitedLookup({ ...mockVideo, brandId }),
      );
      mockServices.metadataService.findOne.mockResolvedValue({
        height: 1080,
        width: 1920,
      });
      mockServices.fileQueueService.processVideo.mockClear();

      await expect(
        edit({ ...mockUser, allowedBrandIds: [testId('brand', 2)] }),
      ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
      expect(mockServices.fileQueueService.processVideo).not.toHaveBeenCalled();

      await edit({ ...mockUser, allowedBrandIds: [brandId] });
      expect(mockServices.fileQueueService.processVideo).toHaveBeenCalledOnce();
    },
  );
});
