import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { ImageEditDto } from '@api/collections/images/dto/image-edit.dto';
import { ImageUpscaleService } from '@api/collections/images/services/image-upscale.service';
import { ImagesService } from '@api/collections/images/services/images.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import { brandLimitedLookup } from '@api-test/fixtures/brand-limited-lookup.fixture';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
  ImageFormat,
  IngredientCategory,
  IngredientOrigin,
  IngredientRelationKind,
  IngredientStatus,
  MetadataExtension,
  ModelCategory,
  TransformationCategory,
  UpscaleFactor,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { Request } from 'express';

describe('ImageUpscaleService', () => {
  const imageId = testId('image');
  const upscaledImageId = testId('upscaled');
  const metadataId = testId('metadata');
  const activityId = testId('activity');
  const generationId = 'replicate-generation-id';
  const user = {
    brandId: testId('user-brand'),
    id: testId('session-user'),
    organizationId: testId('org'),
    userId: testId('user'),
  } as unknown as User;
  const parent = {
    brandId: testId('parent-brand'),
    id: imageId,
    organizationId: testId('parent-org'),
  };
  const ingredientData = {
    id: upscaledImageId,
    status: IngredientStatus.PROCESSING,
  };
  const request = {
    selectedModel: { category: ModelCategory.IMAGE_UPSCALE },
  } as unknown as Request;
  const body: ImageEditDto = {
    enhanceModel: 'Standard V2',
    faceEnhancement: false,
    faceEnhancementCreativity: 0.25,
    faceEnhancementStrength: 0.6,
    model: MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
    outputFormat: ImageFormat.PNG,
    subjectDetection: 'All',
    upscaleFactor: UpscaleFactor._2X,
  };

  let generationBilling: {
    bindOutput: ReturnType<typeof vi.fn>;
    releaseOutput: ReturnType<typeof vi.fn>;
    rememberAcceptedOutput: ReturnType<typeof vi.fn>;
  };
  let service: ImageUpscaleService;
  let activitiesService: { record: ReturnType<typeof vi.fn> };
  let failedGenerationService: {
    handleFailedImageGeneration: ReturnType<typeof vi.fn>;
  };
  let imagesService: {
    findOne: ReturnType<typeof vi.fn>;
  };
  let loggerService: MockLogger;
  let metadataService: { patch: ReturnType<typeof vi.fn> };
  let promptBuilderService: { buildPrompt: ReturnType<typeof vi.fn> };
  let replicateService: { runModel: ReturnType<typeof vi.fn> };
  let sharedService: { createMediaDocuments: ReturnType<typeof vi.fn> };
  let websocketService: {
    publishBackgroundTaskUpdate: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    generationBilling = {
      bindOutput: vi.fn(),
      releaseOutput: vi.fn(),
      rememberAcceptedOutput: vi.fn(),
    };
    activitiesService = {
      record: vi.fn().mockResolvedValue({ id: activityId }),
    };
    failedGenerationService = {
      handleFailedImageGeneration: vi.fn(),
    };
    imagesService = {
      findOne: vi.fn().mockResolvedValue(parent),
    };
    loggerService = createMockLogger();
    metadataService = { patch: vi.fn() };
    promptBuilderService = {
      buildPrompt: vi.fn().mockResolvedValue({
        input: { prompt: 'provider input' },
      }),
    };
    replicateService = {
      runModel: vi.fn().mockResolvedValue(generationId),
    };
    sharedService = {
      createMediaDocuments: vi.fn().mockResolvedValue({
        ingredientData,
        metadataData: { id: metadataId },
      }),
    };
    websocketService = {
      publishBackgroundTaskUpdate: vi.fn(),
    };

    service = new ImageUpscaleService(
      generationKindsWithOff(),
      activitiesService as unknown as ActivityRecorderService,
      {
        ingredientsEndpoint: 'https://api.example.com/ingredients',
      } as ConfigService,
      failedGenerationService as unknown as FailedGenerationService,
      imagesService as unknown as ImagesService,
      loggerService,
      metadataService as unknown as MetadataService,
      promptBuilderService as unknown as PromptBuilderService,
      replicateService as unknown as ReplicateService,
      sharedService as unknown as SharedService,
      websocketService as unknown as NotificationsPublisherService,
      generationBilling as never,
    );
  });

  it('keeps an accepted transformation funded when its provider ID cannot be persisted', async () => {
    metadataService.patch.mockRejectedValueOnce(
      new Error('metadata unavailable'),
    );
    await expect(
      service.upscaleImage(request, imageId, user, body),
    ).resolves.toBe(ingredientData);
    expect(generationBilling.rememberAcceptedOutput).toHaveBeenCalledWith({
      ingredientId: upscaledImageId,
      externalId: generationId,
      organizationId: user.organizationId,
      userId: user.userId,
    });
    expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
    expect(
      failedGenerationService.handleFailedImageGeneration,
    ).not.toHaveBeenCalled();
  });

  it('records the executed Topaz model throughout upscale orchestration and returns the processing ingredient', async () => {
    await expect(
      service.upscaleImage(request, imageId, user, body),
    ).resolves.toBe(ingredientData);

    expect(loggerService.log).toHaveBeenCalledWith(
      'ImagesTransformationsController upscaleImage',
      { body, params: { imageId } },
    );
    expect(imagesService.findOne).toHaveBeenCalledWith(
      {
        OR: [{ userId: user.userId }, { organizationId: user.organizationId }],
        category: IngredientCategory.IMAGE,
        id: imageId,
        isDeleted: false,
        organizationId: user.organizationId,
      },
      [PopulatePatterns.metadataFull],
    );
    expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(user, {
      origin: IngredientOrigin.GENERATED,
      brandId: parent.brandId,
      category: IngredientCategory.IMAGE,
      extension: body.outputFormat,
      model: MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
      organizationId: parent.organizationId,
      parentId: parent.id,
      relationKind: IngredientRelationKind.TRANSFORMATION,
      status: IngredientStatus.PROCESSING,
      transformations: [TransformationCategory.UPSCALED],
    });
    expect(activitiesService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: parent.brandId,
        entityId: upscaledImageId,
        entityModel: ActivityEntityModel.INGREDIENT,
        key: ActivityKey.IMAGE_UPSCALE_PROCESSING,
        organizationId: user.organizationId,
        source: ActivitySource.IMAGE_UPSCALE,
        userId: user.userId,
        value: JSON.stringify({
          ingredientId: upscaledImageId,
          model: MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
          sourceId: imageId,
          type: 'transformation',
        }),
      }),
    );
    expect(websocketService.publishBackgroundTaskUpdate).toHaveBeenCalledWith({
      activityId,
      label: 'Image Upscale',
      progress: 0,
      room: getUserRoomName(user.id),
      status: 'processing',
      taskId: upscaledImageId,
      userId: user.id,
    });
    expect(promptBuilderService.buildPrompt).toHaveBeenCalledWith(
      MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
      {
        enhance_model: body.enhanceModel,
        face_enhancement: false,
        face_enhancement_creativity: body.faceEnhancementCreativity,
        face_enhancement_strength: body.faceEnhancementStrength,
        modelCategory: ModelCategory.IMAGE_UPSCALE,
        output_format: body.outputFormat,
        prompt: '',
        references: [`https://api.example.com/ingredients/images/${imageId}`],
        subject_detection: body.subjectDetection,
        upscale_factor: body.upscaleFactor,
      },
      user.organizationId,
    );
    expect(replicateService.runModel).toHaveBeenCalledWith(
      MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
      { prompt: 'provider input' },
    );
    expect(metadataService.patch).toHaveBeenCalledWith(
      metadataId,
      expect.objectContaining({ externalId: generationId }),
    );
    expect(
      failedGenerationService.handleFailedImageGeneration,
    ).not.toHaveBeenCalled();
  });

  it('uses the fixed Topaz model and defaults when optional settings are absent', async () => {
    const defaultedBody = {
      enhanceModel: '',
      subjectDetection: '',
    } as unknown as ImageEditDto;

    await expect(
      service.upscaleImage({} as Request, imageId, user, defaultedBody),
    ).resolves.toBe(ingredientData);

    expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
      user,
      expect.objectContaining({
        extension: MetadataExtension.JPG,
        model: MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
      }),
    );
    expect(promptBuilderService.buildPrompt).toHaveBeenCalledWith(
      MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
      {
        enhance_model: 'Low Resolution V2',
        face_enhancement: true,
        face_enhancement_creativity: 0.5,
        face_enhancement_strength: 0.8,
        modelCategory: ModelCategory.IMAGE_UPSCALE,
        output_format: 'jpg',
        prompt: '',
        references: [`https://api.example.com/ingredients/images/${imageId}`],
        subject_detection: 'Foreground',
        upscale_factor: '4x',
      },
      user.organizationId,
    );
  });

  it.each([
    'caller-selected-upscale-model',
    'owner/model:provider-version',
    'fal-ai/other-model',
    '',
  ])(
    'rejects unsupported model %j before creating or dispatching output',
    async (model) => {
      await expect(
        service.upscaleImage(request, imageId, user, { ...body, model }),
      ).rejects.toMatchObject({
        response: {
          detail: 'This operation supports Topaz image upscaling only.',
          title: 'Unsupported image upscale model',
        },
        status: HttpStatus.BAD_REQUEST,
      });
      expect(imagesService.findOne).not.toHaveBeenCalled();
      expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
      expect(activitiesService.record).not.toHaveBeenCalled();
      expect(promptBuilderService.buildPrompt).not.toHaveBeenCalled();
      expect(replicateService.runModel).not.toHaveBeenCalled();
      expect(generationBilling.bindOutput).not.toHaveBeenCalled();
    },
  );

  it('retains explicitly requested zero enhancement strength and creativity', async () => {
    await service.upscaleImage(request, imageId, user, {
      ...body,
      faceEnhancementCreativity: 0,
      faceEnhancementStrength: 0,
    });
    expect(promptBuilderService.buildPrompt).toHaveBeenCalledWith(
      MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
      expect.objectContaining({
        face_enhancement_creativity: 0,
        face_enhancement_strength: 0,
        modelCategory: ModelCategory.IMAGE_UPSCALE,
      }),
      user.organizationId,
    );
  });

  it('keeps a key limited to some brands on images of those brands', async () => {
    imagesService.findOne.mockImplementation(brandLimitedLookup(parent));
    const run = (allowedBrandIds: string[]) =>
      service.upscaleImage(
        request,
        imageId,
        { ...user, allowedBrandIds },
        body,
      );

    await expect(run([user.brandId])).rejects.toBeInstanceOf(HttpException);
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();

    await run([parent.brandId]);
    expect(sharedService.createMediaDocuments).toHaveBeenCalledOnce();
  });

  it('uses the canonical session id fallback and preserves the exact 400 response', async () => {
    const legacyUser = { ...user, userId: undefined } as unknown as User;
    imagesService.findOne.mockResolvedValue(null);

    await expect(
      service.upscaleImage(request, imageId, legacyUser, body),
    ).rejects.toMatchObject({
      response: {
        detail: 'Parent image is required',
        title: 'Invalid parent ingredient',
      },
      status: HttpStatus.BAD_REQUEST,
    });
    expect(imagesService.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        OR: [
          { userId: legacyUser.id },
          { organizationId: legacyUser.organizationId },
        ],
      }),
      [PopulatePatterns.metadataFull],
    );
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
  });

  it('marks a generation that fails to start and still returns the processing ingredient', async () => {
    replicateService.runModel.mockResolvedValue(null);

    await expect(
      service.upscaleImage(request, imageId, user, body),
    ).resolves.toBe(ingredientData);

    expect(metadataService.patch).not.toHaveBeenCalled();
    expect(
      failedGenerationService.handleFailedImageGeneration,
    ).toHaveBeenCalledWith(
      imagesService,
      upscaledImageId,
      `/images/${upscaledImageId}`,
      user,
      getUserRoomName(user.id),
    );
  });

  it('logs provider errors, records the failed generation, and returns the processing ingredient', async () => {
    const error = new Error('provider failed');
    promptBuilderService.buildPrompt.mockRejectedValue(error);

    await expect(
      service.upscaleImage(request, imageId, user, body),
    ).resolves.toBe(ingredientData);

    expect(loggerService.error).toHaveBeenCalledWith(
      'ImagesTransformationsController upscaleImage failed',
      error,
    );
    expect(
      failedGenerationService.handleFailedImageGeneration,
    ).toHaveBeenCalledWith(
      imagesService,
      upscaledImageId,
      `/images/${upscaledImageId}`,
      user,
      getUserRoomName(user.id),
      'provider failed',
    );
    expect(replicateService.runModel).not.toHaveBeenCalled();
  });

  it('resolves a fresh canonical source URL for enabled processing', async () => {
    const grantedUrl =
      'https://cdn.example/ingredients/images/random-source.png?Signature=fresh';
    const issueServerPublish = vi
      .fn()
      .mockResolvedValue(new Map([[imageId, grantedUrl]]));
    Object.defineProperty(service, 'configService', {
      value: {
        ingredientsEndpoint: 'https://legacy.example',
        isAuthorizedMediaDeliveryEnabled: true,
      },
    });
    Object.defineProperty(service, 'authorizedMediaUrls', {
      value: { issueServerPublish },
    });
    await service.upscaleImage(request, imageId, user, body);
    expect(issueServerPublish).toHaveBeenCalledWith(user.organizationId, [
      imageId,
    ]);
    expect(promptBuilderService.buildPrompt).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ references: [grantedUrl] }),
      user.organizationId,
    );
  });

  it('never dispatches an ID fallback when enabled source authorization fails', async () => {
    Object.defineProperty(service, 'configService', {
      value: {
        ingredientsEndpoint: 'https://legacy.example',
        isAuthorizedMediaDeliveryEnabled: true,
      },
    });
    Object.defineProperty(service, 'authorizedMediaUrls', {
      value: {
        issueServerPublish: vi
          .fn()
          .mockRejectedValue(new Error('Source denied')),
      },
    });
    await expect(
      service.upscaleImage(request, imageId, user, body),
    ).rejects.toThrow('Source denied');
    expect(replicateService.runModel).not.toHaveBeenCalled();
  });
});
