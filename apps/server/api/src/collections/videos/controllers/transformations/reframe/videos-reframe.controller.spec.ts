import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { GenerationQuoteGroupService } from '@api/collections/credits/services/generation-quote-group.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { findMediaWithoutKey } from '@api/services/media-urls/stored-media.testing';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';

vi.mock('@api/helpers/utils/response/response.util', () => ({
  returnBadRequest: vi.fn((response) => {
    throw { response, status: 400 };
  }),
  returnNotFound: vi.fn((_type, _id) => {
    throw { status: 404 };
  }),
  serializeCollection: vi.fn((_req, _serializer, data) => data.docs || data),
  serializeSingle: vi.fn((_req, _serializer, data) => data),
}));

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { ModelsGuard } from '@api/helpers/guards/models/models.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { SubscriptionGuard } from '@api/helpers/guards/subscription/subscription.guard';
import { CreditDeductionQueueService } from '@api/queues/credit-deduction/credit-deduction-queue.service';
import { brandLimitedLookup } from '@api-test/fixtures/brand-limited-lookup.fixture';
import { testId } from '@helpers/testing/test-id.helper';
import { HttpException } from '@nestjs/common';

vi.mock('@api/collections/metadata/services/metadata.service', () => ({
  MetadataService: class {},
}));
vi.mock('@api/collections/models/services/models.service', () => ({
  ModelsService: class {},
}));
vi.mock('@api/collections/prompts/services/prompts.service', () => ({
  PromptsService: class {},
}));
vi.mock(
  '@api/services/integrations/replicate/services/replicate.service',
  () => ({
    ReplicateService: class {},
  }),
);
vi.mock('@api/services/prompt-builder/prompt-builder.service', () => ({
  PromptBuilderService: class {},
}));
vi.mock(
  '@api/shared/services/failed-generation/failed-generation.service',
  () => ({ FailedGenerationService: class {} }),
);
vi.mock('@api/shared/services/shared/shared.service', () => ({
  SharedService: class {},
}));
vi.mock('@api/collections/videos/services/videos.service', () => ({
  VideosService: class {},
}));
vi.mock('@api/collections/credits/services/credits.utils.service', () => ({
  CreditsUtilsService: class {},
}));
vi.mock('@api/services/activity-recording/activity-recorder.service', () => ({
  ActivityRecorderService: class {},
}));
vi.mock(
  '@api/services/notifications/publisher/notifications-publisher.service',
  () => ({ NotificationsPublisherService: class {} }),
);

import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import { VideosReframeController } from '@api/collections/videos/controllers/transformations/reframe/videos-reframe.controller';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { CREDITS_KEY } from '@api/helpers/decorators/credits/credits.decorator';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { ActivityKey, ActivitySource } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

const mockReq = {} as Request;

const videoId = testId('video');
const brandId = testId('brand');
const organizationId = testId('org');
const userId = testId('user');
const ingredientId = testId('ingredient');
const metadataId = testId('metadata');
const promptId = testId('prompt');
const activityId = testId('activity');

const mockVideo = {
  brand: brandId,
  category: 'video',
  id: videoId,
  metadata: { duration: 10, height: 1080, width: 1920 },
  organization: organizationId,
  user: userId,
};

const mockUser = {
  id: 'user_123',
  brandId,
  organizationId,
  userId,
} as unknown as User;

describe('VideosReframeController', () => {
  let controller: VideosReframeController;

  const generationBilling = {
    bindOutput: vi.fn(),
    releaseOutput: vi.fn(),
    rememberAcceptedOutput: vi.fn(),
  };
  const mockServices = {
    activitiesService: {
      record: vi.fn().mockResolvedValue({ id: activityId }),
    },
    configService: { ingredientsEndpoint: 'https://api.example.com' },
    creditsUtilsService: { deductCreditsFromOrganization: vi.fn() },
    failedGenerationService: { handleFailedVideoGeneration: vi.fn() },
    loggerService: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
    metadataService: { patch: vi.fn() },
    modelsService: { findOne: vi.fn().mockResolvedValue({ cost: 10 }) },
    promptBuilderService: {
      buildPrompt: vi.fn().mockResolvedValue({ input: {} }),
    },
    promptsService: {
      create: vi
        .fn()
        .mockResolvedValue({ id: promptId, original: 'test prompt' }),
    },
    replicateService: {
      generateTextToVideo: vi.fn().mockResolvedValue('gen123'),
    },
    sharedService: {
      createMediaDocuments: vi.fn().mockResolvedValue({
        ingredientData: { brand: mockVideo.brand, id: ingredientId },
        metadataData: { id: metadataId },
      }),
    },
    videosService: { findOne: vi.fn(), patch: vi.fn() },
    websocketService: {
      publishBackgroundTaskUpdate: vi.fn(),
      publishMediaFailed: vi.fn(),
      publishVideoComplete: vi.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [VideosReframeController],
      providers: [
        {
          provide: GenerationKindAccessService,
          useValue: generationKindsWithOff(),
        },
        {
          provide: AuthorizedMediaUrlService,
          useValue: {
            findStoredMedia: findMediaWithoutKey,
            issueServerPublish: vi.fn(),
          },
        },
        { provide: GenerationQuoteGroupService, useValue: {} },
        {
          provide: GenerationBillingService,
          useValue: generationBilling,
        },
        {
          provide: CreditDeductionQueueService,
          useValue: { queueByokUsage: vi.fn(), queueDeduction: vi.fn() },
        },
        {
          provide: ActivityRecorderService,
          useValue: mockServices.activitiesService,
        },
        { provide: ConfigService, useValue: mockServices.configService },
        {
          provide: CreditsUtilsService,
          useValue: mockServices.creditsUtilsService,
        },
        {
          provide: FailedGenerationService,
          useValue: mockServices.failedGenerationService,
        },
        { provide: LoggerService, useValue: mockServices.loggerService },
        { provide: MetadataService, useValue: mockServices.metadataService },
        { provide: ModelsService, useValue: mockServices.modelsService },
        { provide: PromptsService, useValue: mockServices.promptsService },
        {
          provide: PromptBuilderService,
          useValue: mockServices.promptBuilderService,
        },
        { provide: ReplicateService, useValue: mockServices.replicateService },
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
      .overrideGuard(SubscriptionGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(CreditsGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(ModelsGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<VideosReframeController>(VideosReframeController);
  });

  afterEach(() => vi.clearAllMocks());

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should reframe video and return ingredient data', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    const result = await controller.reframeVideo(mockReq, videoId, mockUser, {
      format: 'portrait',
      height: 1920,
      width: 1080,
    });
    expect(result).toBeDefined();
    expect(result).toHaveProperty('id', ingredientId);
  });

  it('keeps a key limited to some brands on videos of those brands', async () => {
    mockServices.videosService.findOne.mockImplementation(
      brandLimitedLookup({ ...mockVideo, brandId }),
    );
    const reframe = (allowedBrandIds: string[]) =>
      controller.reframeVideo(
        mockReq,
        videoId,
        { ...mockUser, allowedBrandIds },
        { format: 'portrait' },
      );

    await expect(reframe(['other-brand'])).rejects.toThrow(HttpException);
    await expect(reframe([brandId])).resolves.toHaveProperty(
      'id',
      ingredientId,
    );
  });

  it('should throw NOT_FOUND when parent video does not exist', async () => {
    mockServices.videosService.findOne.mockResolvedValue(null);
    await expect(
      controller.reframeVideo(mockReq, videoId, mockUser, {
        format: 'portrait',
      }),
    ).rejects.toThrow(HttpException);
  });

  it('should create a prompt with the video format text', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    const result = await controller.reframeVideo(mockReq, videoId, mockUser, {
      format: 'square',
    });
    expect(result).toMatchObject({ id: 'cingredient00000000000001' });
    expect(mockServices.promptsService.create).toHaveBeenCalledWith(
      expect.objectContaining({ original: 'Reframe video to square format' }),
    );
  });

  it('should declare reframe credit pricing for the interceptor', () => {
    expect(
      Reflect.getMetadata(
        CREDITS_KEY,
        VideosReframeController.prototype.reframeVideo,
      ),
    ).toEqual({
      description: 'Video reframe',
      settlement: 'completion',
      modelKey: MODEL_KEYS.REPLICATE_LUMA_REFRAME_VIDEO,
      source: ActivitySource.VIDEO_REFRAME,
    });
  });

  it('should leave credit deduction to the interceptor', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    const result = await controller.reframeVideo(mockReq, videoId, mockUser, {
      format: 'portrait',
    });
    expect(result).toMatchObject({ id: 'cingredient00000000000001' });
    expect(
      mockServices.creditsUtilsService.deductCreditsFromOrganization,
    ).not.toHaveBeenCalled();
  });

  it('recovers an accepted reframe identity without releasing its funding after a metadata outage', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    mockServices.metadataService.patch.mockImplementationOnce(
      async (_id, metadata) => {
        if (metadata.externalId) throw new Error('metadata unavailable');
      },
    );
    const result = await controller.reframeVideo(mockReq, videoId, mockUser, {
      format: 'portrait',
    });
    expect(result).toMatchObject({ id: 'cingredient00000000000001' });
    expect(generationBilling.rememberAcceptedOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        ingredientId,
        organizationId: mockUser.organizationId,
        userId: mockUser.userId,
      }),
    );
    expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
    expect(
      mockServices.failedGenerationService.handleFailedVideoGeneration,
    ).not.toHaveBeenCalled();
  });

  it('should handle failed generation when generateTextToVideo returns null', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    mockServices.replicateService.generateTextToVideo.mockResolvedValueOnce(
      null,
    );
    const result = await controller.reframeVideo(mockReq, videoId, mockUser, {
      format: 'landscape',
    });
    expect(result).toMatchObject({ id: 'cingredient00000000000001' });
    const [[, failedId, , , , , activity]] =
      mockServices.failedGenerationService.handleFailedVideoGeneration.mock
        .calls;
    expect(failedId).toBe('cingredient00000000000001');
    expect(activity).toMatchObject({
      key: ActivityKey.VIDEO_REFRAME_FAILED,
      organizationId: mockUser.organizationId,
      value: JSON.stringify({ ingredientId: 'cingredient00000000000001' }),
    });
  });

  it('should handle exception in replicate service gracefully', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    mockServices.replicateService.generateTextToVideo.mockRejectedValueOnce(
      new Error('API down'),
    );
    const result = await controller.reframeVideo(mockReq, videoId, mockUser, {
      format: 'portrait',
    });
    expect(result).toBeDefined();
    expect(
      mockServices.failedGenerationService.handleFailedVideoGeneration,
    ).toHaveBeenCalled();
    expect(mockServices.loggerService.error).toHaveBeenCalled();
  });

  it('should publish background task update on reframe start', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    const result = await controller.reframeVideo(mockReq, videoId, mockUser, {
      format: 'portrait',
    });
    expect(result).toMatchObject({ id: 'cingredient00000000000001' });
    expect(
      mockServices.websocketService.publishBackgroundTaskUpdate,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'Video Reframe',
        status: 'processing',
        userId: 'user_123',
      }),
    );
  });

  it('should cap portrait dimensions to 1080x1920', async () => {
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    const result = await controller.reframeVideo(mockReq, videoId, mockUser, {
      format: 'portrait',
      height: 8000,
      width: 4000,
    });
    expect(result).toMatchObject({ id: 'cingredient00000000000001' });
    expect(
      mockServices.sharedService.createMediaDocuments,
    ).toHaveBeenCalledWith(
      mockUser,
      expect.objectContaining({ height: 1920, width: 1080 }),
    );
  });

  it('hydrates the enabled video reference from the canonical source', async () => {
    const grantedUrl = 'https://cdn.example/random-source.mp4?Signature=fresh';
    const issueServerPublish = vi
      .fn()
      .mockResolvedValue(new Map([[videoId, grantedUrl]]));
    Object.defineProperty(controller, 'configService', {
      value: { isAuthorizedMediaDeliveryEnabled: true },
    });
    Object.defineProperty(controller, 'authorizedMediaUrls', {
      value: { issueServerPublish },
    });
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    const result = await controller.reframeVideo(mockReq, videoId, mockUser, {
      format: 'portrait',
    });
    expect(result).toMatchObject({ id: 'cingredient00000000000001' });
    expect(issueServerPublish).toHaveBeenCalledWith(organizationId, [videoId]);
    expect(mockServices.promptBuilderService.buildPrompt).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ references: [grantedUrl] }),
    );
  });

  it('does not dispatch when the enabled source cannot be authorized', async () => {
    Object.defineProperty(controller, 'configService', {
      value: { isAuthorizedMediaDeliveryEnabled: true },
    });
    Object.defineProperty(controller, 'authorizedMediaUrls', {
      value: {
        issueServerPublish: vi
          .fn()
          .mockRejectedValue(new Error('Source denied')),
      },
    });
    mockServices.videosService.findOne.mockResolvedValue(mockVideo);
    const result = await controller.reframeVideo(mockReq, videoId, mockUser, {
      format: 'portrait',
    });
    expect(result).toMatchObject({ id: 'cingredient00000000000001' });
    expect(
      mockServices.replicateService.generateTextToVideo,
    ).not.toHaveBeenCalled();
    expect(
      mockServices.failedGenerationService.handleFailedVideoGeneration,
    ).toHaveBeenCalled();
  });
});
