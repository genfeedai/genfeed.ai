import {
  ASSET_ORIGIN_GENERATED,
  ASSET_ORIGIN_GENERATION_PENDING,
} from '@api/collections/assets/constants/asset-origin.constant';
import { GENERATION_CANCELLED_BY_USER } from '@api/collections/ingredients/constants/generation-cancellation.constants';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { WebhookGenerationSettlementService } from '@api/endpoints/webhooks/services/webhook-generation-settlement.service';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';

vi.mock('@api/collections/evaluations/services/evaluations.service', () => ({
  EvaluationsService: class {},
}));

import type { AssetDocument } from '@api/collections/assets/schemas/asset.schema';
import { AssetsService } from '@api/collections/assets/services/assets.service';
import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { EvaluationsService } from '@api/collections/evaluations/services/evaluations.service';
import type { IngredientEntity } from '@api/collections/ingredients/entities/ingredient.entity';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { MetadataDocument } from '@api/collections/metadata/schemas/metadata.schema';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { ActivityUpdateService } from '@api/endpoints/webhooks/services/activity-update.service';
import { AutoMergeService } from '@api/endpoints/webhooks/services/auto-merge.service';
import { MediaUploadService } from '@api/endpoints/webhooks/services/media-upload.service';
import { MetadataLookupService } from '@api/endpoints/webhooks/services/metadata-lookup.service';
import { PostProcessingOrchestratorService } from '@api/endpoints/webhooks/services/post-processing-orchestrator.service';
import { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { CacheService } from '@api/services/cache/cache.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { MediaGenerationCostService } from '@api/services/media-vendor-cost/media-generation-cost.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import {
  AssetCategory,
  AssetParent,
  BrandKitSlot,
  IngredientCategory,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import type { IFileMetadata } from '@genfeedai/contracts/interfaces';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, type TestingModule } from '@nestjs/testing';

// Mock setImmediate for testing async callbacks
vi.useFakeTimers();

// Unit specs share workers (`isolate: false`), so fake timers left on here
// would stall any later spec that waits on a real timer.
afterAll(() => {
  vi.useRealTimers();
});

const sharedId = testId('id');

describe('WebhooksService', () => {
  let service: WebhooksService;
  let loggerService: vi.Mocked<LoggerService>;
  let filesClientService: vi.Mocked<FilesClientService>;
  let _notificationsService: vi.Mocked<ActivityRecorderService>;
  let websocketService: vi.Mocked<NotificationsPublisherService>;
  let ingredientsService: vi.Mocked<IngredientsService>;
  let generationBilling: vi.Mocked<GenerationBillingService>;
  let metadataService: vi.Mocked<MetadataService>;
  let cacheService: vi.Mocked<CacheService>;
  let assetsService: vi.Mocked<AssetsService>;
  let metadataLookupService: vi.Mocked<MetadataLookupService>;
  let mediaGenerationCostService: vi.Mocked<MediaGenerationCostService>;
  let mediaUploadService: vi.Mocked<MediaUploadService>;
  let activityUpdateService: vi.Mocked<ActivityUpdateService>;
  let postProcessingOrchestrator: vi.Mocked<PostProcessingOrchestratorService>;
  let autoMergeService: vi.Mocked<AutoMergeService>;

  const mockUserId = sharedId;
  const mockOrgId = sharedId;
  const mockBrandId = sharedId;
  const mockMetadataId = sharedId;
  const mockIngredientId = sharedId;

  const mockMetadata = {
    id: mockMetadataId,
    duration: null,
    error: null,
    extension: MetadataExtension.PNG,
    externalId: 'test-external-id',
    hasAudio: null,
    height: null,
    result: null,
    size: null,
    width: null,
  };

  const mockVideoMetadata = {
    ...mockMetadata,
    duration: 10,
    extension: MetadataExtension.MP4,
    height: 1080,
    width: 1920,
  };

  const mockIngredient = {
    id: mockIngredientId,
    brandId: mockBrandId,
    category: IngredientCategory.IMAGE,
    metadataId: mockMetadataId,
    organizationId: mockOrgId,
    prompt: { original: 'Test prompt' },
    status: IngredientStatus.PROCESSING,
    userId: mockUserId,
  };

  const mockVideoIngredient = {
    ...mockIngredient,
    category: IngredientCategory.VIDEO,
    metadata: { ...mockVideoMetadata },
  };

  const mockMusicIngredient = {
    ...mockIngredient,
    category: IngredientCategory.MUSIC,
  };

  const mockMetadataDoc = mockMetadata as unknown as MetadataDocument;
  const mockVideoMetadataDoc = mockVideoMetadata as unknown as MetadataDocument;
  const mockIngredientDoc = mockIngredient as unknown as IngredientDocument;
  const mockVideoIngredientDoc =
    mockVideoIngredient as unknown as IngredientDocument;
  const mockMusicIngredientDoc =
    mockMusicIngredient as unknown as IngredientDocument;

  const mockUploadMeta = {
    duration: 0,
    hasAudio: false,
    height: 768,
    publicUrl: 'https://cdn.example.com/test.png',
    s3Key: 'ingredients/images/test.png',
    size: 1024000,
    width: 1024,
  };

  const _mockVideoUploadMeta = {
    duration: 10,
    hasAudio: true,
    height: 1080,
    publicUrl: 'https://cdn.example.com/test.mp4',
    size: 5000000,
    width: 1920,
  };

  const mockStoryboardContextFind = vi.fn();
  const mockNotificationOwnerFind = vi.fn();

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WebhooksService,
        WebhookGenerationSettlementService,
        {
          provide: GenerationBillingService,
          useValue: {
            recordProviderFailure: vi.fn().mockResolvedValue(undefined),
            releaseOutput: vi.fn().mockResolvedValue('no-hold'),
            settleOutput: vi.fn().mockResolvedValue('no-hold'),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn().mockReturnValue('http://localhost:3002'),
            ingredientsEndpoint: 'https://cdn.genfeed.ai',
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
        {
          provide: FilesClientService,
          useValue: {
            generateThumbnail: vi.fn(),
            resizeImageFromUrl: vi.fn(),
            uploadToS3: vi.fn(),
          },
        },
        {
          provide: ActivityRecorderService,
          useValue: {
            dispatch: vi.fn(),
          },
        },
        {
          provide: NotificationsPublisherService,
          useValue: {
            emit: vi.fn(),
            publishAssetStatus: vi.fn(),
            publishBackgroundTaskUpdate: vi.fn(),
            publishMediaFailed: vi.fn(),
            publishVideoComplete: vi.fn(),
          },
        },
        {
          provide: IngredientsService,
          useValue: {
            create: vi.fn(),
            findAll: vi.fn(),
            findOne: vi.fn(),
            findOneSelect: delegateFindOneSelect(),
            patch: vi.fn(),
            patchAll: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
          },
        },
        {
          provide: MetadataService,
          useValue: {
            create: vi.fn(),
            findOne: vi.fn(),
            findOneSelect: delegateFindOneSelect(),
            patch: vi.fn(),
          },
        },
        {
          provide: CacheService,
          useValue: {
            del: vi.fn(),
            invalidateByTags: vi.fn(),
          },
        },
        {
          provide: FileQueueService,
          useValue: {
            processVideo: vi.fn(),
            waitForJob: vi.fn(),
          },
        },
        {
          provide: OrganizationSettingsService,
          useValue: {
            findOne: vi.fn(),
            findOneSelect: delegateFindOneSelect(),
          },
        },
        {
          provide: AssetsService,
          useValue: {
            findOne: vi.fn(),
            findOneSelect: delegateFindOneSelect(),
            patch: vi.fn(),
            patchAll: vi.fn(),
          },
        },
        {
          provide: EvaluationsService,
          useValue: {
            evaluateContent: vi.fn(),
          },
        },
        {
          provide: ActivityUpdateService,
          useValue: {
            updateFailureActivity: vi.fn().mockResolvedValue(undefined),
            updateSuccessActivity: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: AutoMergeService,
          useValue: {
            triggerAutoMergeIfReady: vi.fn(),
          },
        },
        {
          provide: MediaGenerationCostService,
          useValue: {
            recordGenerationCost: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: MediaUploadService,
          useValue: {
            uploadAndUpdateMetadata: vi.fn().mockResolvedValue(mockUploadMeta),
          },
        },
        {
          provide: MetadataLookupService,
          useValue: {
            lookupMetadataAndIngredient: vi.fn().mockResolvedValue({
              ingredient: mockIngredientDoc,
              metadata: mockMetadataDoc,
            }),
          },
        },
        {
          provide: PostProcessingOrchestratorService,
          useValue: {
            authorizeProcessingUrl: vi.fn(
              (_organizationId: string, _id: string, url: string) =>
                Promise.resolve(url),
            ),
            notifyBotGatewayFailureIfNeeded: vi.fn(),
            findStoryboardContext: mockStoryboardContextFind,
            findNotificationOwner: mockNotificationOwnerFind,
            notifyBotGatewayIfNeeded: vi.fn(),
            triggerAutoEvaluationIfEnabled: vi.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<WebhooksService>(WebhooksService);
    loggerService = module.get(LoggerService);
    filesClientService = module.get(FilesClientService);
    _notificationsService = module.get(ActivityRecorderService);
    websocketService = module.get(NotificationsPublisherService);
    ingredientsService = module.get(IngredientsService);
    generationBilling = module.get(GenerationBillingService);
    metadataService = module.get(MetadataService);
    cacheService = module.get(CacheService);
    assetsService = module.get(AssetsService);
    metadataLookupService = module.get(MetadataLookupService);
    mediaGenerationCostService = module.get(MediaGenerationCostService);
    mediaUploadService = module.get(MediaUploadService);
    activityUpdateService = module.get(ActivityUpdateService);
    postProcessingOrchestrator = module.get(PostProcessingOrchestratorService);
    autoMergeService = module.get(AutoMergeService);
  });

  afterEach(() => {
    vi.clearAllTimers();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('processMediaFromWebhook', () => {
    const externalId = 'test-external-id';
    const url = 'https://example.com/media.jpg';
    const integration = 'test-integration';

    beforeEach(() => {
      // Default mock: lookup returns ingredient and metadata
      metadataLookupService.lookupMetadataAndIngredient.mockResolvedValue({
        ingredient: mockIngredientDoc,
        metadata: mockMetadataDoc,
      });
      // After patch, findOne returns the ingredient with its canonical user.
      ingredientsService.patch.mockResolvedValue(mockIngredientDoc);
      ingredientsService.findOne.mockResolvedValue(mockIngredientDoc);
      websocketService.publishVideoComplete.mockResolvedValue(undefined);
      websocketService.publishBackgroundTaskUpdate.mockResolvedValue(undefined);
      cacheService.invalidateByTags.mockResolvedValue(0);
      activityUpdateService.updateSuccessActivity.mockResolvedValue(undefined);
    });

    it('should process image from webhook successfully', async () => {
      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.IMAGE,
        externalId,
        url,
      );

      expect(
        metadataLookupService.lookupMetadataAndIngredient,
      ).toHaveBeenCalledWith(
        externalId,
        IngredientCategory.IMAGE,
        url,
        integration,
      );
      expect(mediaUploadService.uploadAndUpdateMetadata).toHaveBeenCalledWith(
        mockIngredientId.toString(),
        IngredientCategory.IMAGE,
        url,
        mockMetadataId.toString(),
        externalId,
      );
      expect(ingredientsService.patchAll).toHaveBeenCalledWith(
        {
          id: mockIngredientId.toString(),
          organizationId: mockOrgId,
          isDeleted: false,
          status: IngredientStatus.PROCESSING,
        },
        {
          generationProviderFinishedAt: expect.any(Date),
          s3Key: mockUploadMeta.s3Key,
          status: IngredientStatus.GENERATED,
        },
      );
      expect(generationBilling.settleOutput).toHaveBeenCalledWith(
        mockIngredientId.toString(),
        mockOrgId,
        {},
      );
      expect(websocketService.publishVideoComplete).toHaveBeenCalled();
      expect(cacheService.invalidateByTags).toHaveBeenCalledWith(['images']);
      expect(
        mediaGenerationCostService.recordGenerationCost,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId: mockBrandId,
          category: IngredientCategory.IMAGE,
          ingredientId: mockIngredientId.toString(),
        }),
      );
    });

    it('stamps the moment the provider answered, not the end of our upload (#11704)', async () => {
      const providerAnswered = new Date('2026-11-29T10:00:00.000Z');
      vi.setSystemTime(providerAnswered);
      mediaUploadService.uploadAndUpdateMetadata.mockImplementationOnce(
        async () => {
          vi.setSystemTime(new Date('2026-11-29T10:00:04.000Z'));
          return mockUploadMeta;
        },
      );

      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.IMAGE,
        externalId,
        url,
      );

      expect(ingredientsService.patchAll).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          generationProviderFinishedAt: providerAnswered,
        }),
      );
    });

    it('does not settle or publish success when expiry wins the completion transition', async () => {
      ingredientsService.patchAll.mockResolvedValueOnce({ modifiedCount: 0 });
      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.IMAGE,
        externalId,
        url,
      );
      expect(generationBilling.settleOutput).not.toHaveBeenCalled();
      expect(websocketService.publishVideoComplete).not.toHaveBeenCalled();
    });

    it('skips finalize when the ingredient is no longer processing', async () => {
      ingredientsService.findOne.mockResolvedValue({
        ...mockIngredientDoc,
        status: IngredientStatus.FAILED,
      });

      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.IMAGE,
        externalId,
        url,
      );

      expect(mediaUploadService.uploadAndUpdateMetadata).not.toHaveBeenCalled();
      expect(ingredientsService.patch).not.toHaveBeenCalledWith(
        mockIngredientId.toString(),
        expect.objectContaining({ status: IngredientStatus.GENERATED }),
      );
      expect(generationBilling.settleOutput).not.toHaveBeenCalled();
    });

    it('recovers an ingredient the timeout cron failed when the provider finishes late', async () => {
      const timedOut = {
        ...mockVideoIngredientDoc,
        generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
        metadataId: mockMetadataId.toString(),
        status: IngredientStatus.FAILED,
      };
      ingredientsService.findOne
        .mockResolvedValueOnce(timedOut)
        .mockResolvedValue(mockVideoIngredientDoc);
      ingredientsService.patchAll.mockResolvedValue({ modifiedCount: 1 });
      metadataService.findOne.mockResolvedValue(mockVideoMetadataDoc);

      await service.processMediaForIngredient(
        mockIngredientId.toString(),
        IngredientCategory.AVATAR,
        'https://example.com/avatar.mp4',
        'provider-video-1',
      );

      expect(ingredientsService.patchAll).toHaveBeenNthCalledWith(
        1,
        {
          generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
          id: mockIngredientId.toString(),
          isDeleted: false,
          organizationId: mockOrgId,
          status: IngredientStatus.FAILED,
        },
        { generationError: null, status: IngredientStatus.PROCESSING },
      );
      expect(mediaUploadService.uploadAndUpdateMetadata).toHaveBeenCalled();
      expect(generationBilling.settleOutput).toHaveBeenCalled();
    });

    it('does not reopen a failed ingredient the provider confirmed failed', async () => {
      ingredientsService.findOne.mockResolvedValue({
        ...mockVideoIngredientDoc,
        generationError: 'Generation failed',
        status: IngredientStatus.FAILED,
      });

      await service.processMediaForIngredient(
        mockIngredientId.toString(),
        IngredientCategory.AVATAR,
        'https://example.com/avatar.mp4',
        'provider-video-1',
      );

      expect(ingredientsService.patchAll).not.toHaveBeenCalled();
      expect(mediaUploadService.uploadAndUpdateMetadata).not.toHaveBeenCalled();
    });

    it('keeps a generation the user cancelled failed when the provider finishes late (#9735)', async () => {
      ingredientsService.findOne.mockResolvedValue({
        ...mockVideoIngredientDoc,
        generationError: GENERATION_CANCELLED_BY_USER,
        status: IngredientStatus.FAILED,
      });

      await service.processMediaForIngredient(
        mockIngredientId.toString(),
        IngredientCategory.AVATAR,
        'https://example.com/avatar.mp4',
        'provider-video-1',
      );

      expect(ingredientsService.patchAll).not.toHaveBeenCalled();
      expect(mediaUploadService.uploadAndUpdateMetadata).not.toHaveBeenCalled();
      expect(generationBilling.settleOutput).not.toHaveBeenCalled();
    });

    it('should process video from webhook successfully', async () => {
      metadataLookupService.lookupMetadataAndIngredient.mockResolvedValue({
        ingredient: mockVideoIngredientDoc,
        metadata: mockVideoMetadataDoc,
      });
      ingredientsService.patch.mockResolvedValue(mockVideoIngredientDoc);
      ingredientsService.findOne.mockResolvedValue(mockVideoIngredientDoc);

      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.VIDEO,
        externalId,
        url,
      );

      expect(mediaUploadService.uploadAndUpdateMetadata).toHaveBeenCalledWith(
        mockIngredientId.toString(),
        IngredientCategory.VIDEO,
        url,
        mockMetadataId.toString(),
        externalId,
      );
      expect(cacheService.invalidateByTags).toHaveBeenCalledWith(['videos']);
    });

    it('should process media directly for an existing ingredient id', async () => {
      ingredientsService.findOne
        .mockResolvedValueOnce({
          ...mockVideoIngredientDoc,
          metadataId: mockMetadataId.toString(),
        })
        .mockResolvedValueOnce(mockVideoIngredientDoc);
      metadataService.findOne.mockResolvedValue(mockVideoMetadataDoc);

      await service.processMediaForIngredient(
        mockIngredientId.toString(),
        'avatar',
        'https://example.com/avatar.mp4',
        'provider-video-1',
      );

      expect(mediaUploadService.uploadAndUpdateMetadata).toHaveBeenCalledWith(
        mockIngredientId.toString(),
        IngredientCategory.AVATAR,
        'https://example.com/avatar.mp4',
        mockMetadataId.toString(),
        'provider-video-1',
      );
      expect(ingredientsService.patchAll).toHaveBeenCalledWith(
        {
          id: mockIngredientId.toString(),
          organizationId: mockOrgId,
          isDeleted: false,
          status: IngredientStatus.PROCESSING,
        },
        {
          generationProviderFinishedAt: expect.any(Date),
          s3Key: mockUploadMeta.s3Key,
          status: IngredientStatus.GENERATED,
        },
      );
    });

    it('verifies the stored file before publishing completion or settling credits', async () => {
      ingredientsService.findOne.mockResolvedValue({
        ...mockVideoIngredientDoc,
        metadataId: mockMetadataId.toString(),
      });
      metadataService.findOne.mockResolvedValue(mockVideoMetadataDoc);
      const beforeFinalize = vi.fn().mockResolvedValue(undefined);
      await service.processMediaForIngredient(
        mockIngredientId.toString(),
        IngredientCategory.VIDEO,
        url,
        externalId,
        { beforeFinalize },
      );
      expect(beforeFinalize).toHaveBeenCalledWith(mockUploadMeta);
      expect(
        mediaUploadService.uploadAndUpdateMetadata.mock.invocationCallOrder[0],
      ).toBeLessThan(beforeFinalize.mock.invocationCallOrder[0]);
      expect(beforeFinalize.mock.invocationCallOrder[0]).toBeLessThan(
        ingredientsService.patchAll.mock.invocationCallOrder[0],
      );
      expect(beforeFinalize.mock.invocationCallOrder[0]).toBeLessThan(
        generationBilling.settleOutput.mock.invocationCallOrder[0],
      );
    });

    it('keeps accepted work pending when the stored-file proof fails', async () => {
      ingredientsService.findOne.mockResolvedValue({
        ...mockVideoIngredientDoc,
        metadataId: mockMetadataId.toString(),
      });
      const beforeFinalize = vi
        .fn()
        .mockRejectedValue(new Error('Stored output changed'));
      await expect(
        service.processMediaForIngredient(
          mockIngredientId.toString(),
          IngredientCategory.VIDEO,
          url,
          externalId,
          { beforeFinalize },
        ),
      ).rejects.toThrow('Stored output changed');
      expect(mediaUploadService.uploadAndUpdateMetadata).toHaveBeenCalled();
      expect(ingredientsService.patchAll).not.toHaveBeenCalled();
      expect(generationBilling.settleOutput).not.toHaveBeenCalled();
      expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
      expect(websocketService.publishVideoComplete).not.toHaveBeenCalled();
    });

    it('should process music from webhook successfully', async () => {
      metadataLookupService.lookupMetadataAndIngredient.mockResolvedValue({
        ingredient: mockMusicIngredientDoc,
        metadata: mockMetadataDoc,
      });
      ingredientsService.patch.mockResolvedValue(mockMusicIngredientDoc);
      ingredientsService.findOne.mockResolvedValue(mockMusicIngredientDoc);

      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.MUSIC,
        externalId,
        url,
      );

      expect(cacheService.invalidateByTags).toHaveBeenCalledWith(['musics']);
    });

    it('should throw error when metadata not found (via lookupMetadataAndIngredient)', async () => {
      metadataLookupService.lookupMetadataAndIngredient.mockRejectedValue(
        new Error('Metadata not found'),
      );

      await expect(
        service.processMediaFromWebhook(
          integration,
          IngredientCategory.IMAGE,
          externalId,
          url,
        ),
      ).rejects.toThrow('Metadata not found');
    });

    it('should throw error when ingredient not found after patch', async () => {
      // First findOne is the PROCESSING guard; second is the re-populate step.
      ingredientsService.patch.mockResolvedValue(mockIngredientDoc);
      ingredientsService.findOne
        .mockResolvedValueOnce(mockIngredientDoc)
        .mockResolvedValueOnce(null);

      await expect(
        service.processMediaFromWebhook(
          integration,
          IngredientCategory.IMAGE,
          externalId,
          url,
        ),
      ).rejects.toThrow('Ingredient not found after patch');

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('ingredient not found after patch'),
        expect.any(Object),
      );
    });

    it('should call activityUpdateService.updateSuccessActivity with correct params', async () => {
      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.IMAGE,
        externalId,
        url,
      );

      expect(activityUpdateService.updateSuccessActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          category: IngredientCategory.IMAGE,
          ingredientId: mockIngredientId.toString(),
        }),
      );
    });

    it('should publish websocket event with correct path for images', async () => {
      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.IMAGE,
        externalId,
        url,
      );

      expect(websocketService.publishVideoComplete).toHaveBeenCalledWith(
        `/images/${mockIngredientId.toString()}`,
        expect.objectContaining({
          id: mockIngredientId.toString(),
          status: 'completed',
        }),
        expect.any(String),
        expect.any(String),
      );
    });

    it('should invalidate cache for correct category', async () => {
      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.IMAGE,
        externalId,
        url,
      );

      expect(cacheService.invalidateByTags).toHaveBeenCalledWith(['images']);
    });

    it('should handle category as string', async () => {
      await service.processMediaFromWebhook(
        integration,
        'image',
        externalId,
        url,
      );

      expect(mediaUploadService.uploadAndUpdateMetadata).toHaveBeenCalledWith(
        expect.any(String),
        IngredientCategory.IMAGE,
        url,
        expect.any(String),
        externalId,
      );
    });

    it('should trigger post-processing orchestrator', async () => {
      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.IMAGE,
        externalId,
        url,
      );

      expect(
        postProcessingOrchestrator.notifyBotGatewayIfNeeded,
      ).toHaveBeenCalledWith(
        mockIngredientId.toString(),
        IngredientCategory.IMAGE,
        expect.anything(),
      );
      expect(
        postProcessingOrchestrator.triggerAutoEvaluationIfEnabled,
      ).toHaveBeenCalled();
    });

    it('should trigger auto-merge service', async () => {
      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.IMAGE,
        externalId,
        url,
      );

      expect(autoMergeService.triggerAutoMergeIfReady).toHaveBeenCalled();
    });

    it('should schedule post-upload notifications', async () => {
      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.IMAGE,
        externalId,
        url,
      );

      // Run setImmediate callbacks
      vi.runAllTimers();

      // The Discord notification should be called asynchronously
      expect(ingredientsService.findOne).toHaveBeenCalled();
    });
  });

  describe('handleFailedGeneration', () => {
    const externalId = 'test-external-id';
    const errorMessage = 'Generation failed due to content policy';

    beforeEach(() => {
      metadataService.findOne.mockResolvedValue(mockMetadataDoc);
      metadataService.patch.mockResolvedValue(mockMetadataDoc);
      ingredientsService.findOne.mockResolvedValue(mockIngredientDoc);
      ingredientsService.patch.mockResolvedValue(mockIngredientDoc);
      websocketService.publishMediaFailed.mockResolvedValue(undefined);
      websocketService.publishBackgroundTaskUpdate.mockResolvedValue(undefined);
      cacheService.invalidateByTags.mockResolvedValue(0);
      activityUpdateService.updateFailureActivity.mockResolvedValue(undefined);
    });

    it('ignores a late failure after completion without releasing the hold', async () => {
      ingredientsService.findOne.mockResolvedValue({
        ...mockIngredientDoc,
        status: IngredientStatus.GENERATED,
      });
      await service.handleFailedGenerationForIngredient(
        mockIngredientId.toString(),
        errorMessage,
      );
      expect(ingredientsService.patchAll).not.toHaveBeenCalled();
      expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
      expect(websocketService.publishMediaFailed).not.toHaveBeenCalled();
    });

    it('does not release when completion wins the failure transition', async () => {
      ingredientsService.patchAll.mockResolvedValueOnce({ modifiedCount: 0 });
      await service.handleFailedGenerationForIngredient(
        mockIngredientId.toString(),
        errorMessage,
      );
      expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
      expect(websocketService.publishMediaFailed).not.toHaveBeenCalled();
    });

    it('makes a timeout failure final once the provider confirms the failure', async () => {
      ingredientsService.findOne.mockResolvedValue({
        ...mockIngredientDoc,
        generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
        status: IngredientStatus.FAILED,
      });

      await service.handleFailedGenerationForIngredient(
        mockIngredientId.toString(),
        errorMessage,
      );

      expect(ingredientsService.patchAll).toHaveBeenCalledWith(
        expect.objectContaining({
          generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
          status: IngredientStatus.FAILED,
        }),
        { generationError: errorMessage },
      );
    });

    it('never stores the timeout marker as a confirmed failure reason', async () => {
      ingredientsService.findOne.mockResolvedValue({
        ...mockIngredientDoc,
        generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
        status: IngredientStatus.FAILED,
      });

      await service.handleFailedGenerationForIngredient(
        mockIngredientId.toString(),
        INGREDIENT_PROCESSING_TIMEOUT_ERROR,
      );

      expect(ingredientsService.patchAll).toHaveBeenCalledWith(
        expect.anything(),
        { generationError: 'Generation failed' },
      );
    });

    it.each(['already-failed', 'lost-failure-CAS'])(
      'repairs definitive provider failure evidence after a %s library transition',
      async (path) => {
        const failed = {
          ...mockIngredientDoc,
          status: IngredientStatus.FAILED,
        };
        if (path === 'already-failed')
          ingredientsService.findOne.mockResolvedValue(failed);
        else {
          ingredientsService.findOne
            .mockResolvedValueOnce(mockIngredientDoc)
            .mockResolvedValueOnce(failed);
          ingredientsService.patchAll.mockResolvedValueOnce({
            modifiedCount: 0,
          });
        }
        await service.handleFailedGenerationForIngredient(
          mockIngredientId.toString(),
          errorMessage,
        );
        expect(generationBilling.releaseOutput).toHaveBeenCalledExactlyOnceWith(
          mockIngredientId.toString(),
          mockOrgId,
        );
        expect(
          generationBilling.recordProviderFailure,
        ).toHaveBeenCalledExactlyOnceWith(
          mockIngredientId.toString(),
          mockOrgId,
        );
        expect(
          generationBilling.recordProviderFailure.mock.invocationCallOrder[0],
        ).toBeLessThan(
          generationBilling.releaseOutput.mock.invocationCallOrder[0],
        );
        expect(websocketService.publishMediaFailed).not.toHaveBeenCalled();
      },
    );

    it('replaces the timeout marker after a lost failure CAS so a late success callback cannot reopen it', async () => {
      ingredientsService.findOne
        .mockResolvedValueOnce(mockIngredientDoc)
        .mockResolvedValueOnce({
          ...mockIngredientDoc,
          generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
          status: IngredientStatus.FAILED,
        });
      ingredientsService.patchAll
        .mockResolvedValueOnce({ modifiedCount: 0 })
        .mockResolvedValueOnce({ modifiedCount: 1 });

      await service.handleFailedGenerationForIngredient(
        mockIngredientId.toString(),
        errorMessage,
      );

      expect(generationBilling.releaseOutput).toHaveBeenCalledExactlyOnceWith(
        mockIngredientId.toString(),
        mockOrgId,
      );
      expect(ingredientsService.patchAll).toHaveBeenCalledWith(
        expect.objectContaining({
          generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
          id: mockIngredientId.toString(),
          isDeleted: false,
          organizationId: mockOrgId,
          status: IngredientStatus.FAILED,
        }),
        { generationError: errorMessage },
      );
    });

    it('replaces the timeout marker before releasing the hold so a concurrent success callback cannot reopen it', async () => {
      let currentRow: Record<string, unknown> = {
        ...mockIngredientDoc,
        generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
        status: IngredientStatus.FAILED,
      };
      const events: string[] = [];

      ingredientsService.findOne.mockImplementation(
        async () => currentRow as never,
      );
      ingredientsService.patchAll.mockImplementation(
        async (
          filter: Record<string, unknown>,
          data: Record<string, unknown>,
        ) => {
          if (
            filter.status === currentRow.status &&
            (filter.generationError === undefined ||
              filter.generationError === currentRow.generationError)
          ) {
            currentRow = { ...currentRow, ...data };
            events.push(
              `patch:${String(data.status ?? currentRow.status)}:${String(data.generationError)}`,
            );
            return { modifiedCount: 1 } as never;
          }
          return { modifiedCount: 0 } as never;
        },
      );
      generationBilling.releaseOutput.mockImplementation(async () => {
        events.push('releaseOutput');
        // Concurrent late success callback arrives while hold is being released.
        await service.processMediaForIngredient(
          mockIngredientId.toString(),
          IngredientCategory.IMAGE,
          'https://cdn.example.com/late.png',
        );
        return 'released' as never;
      });

      await service.handleFailedGenerationForIngredient(
        mockIngredientId.toString(),
        errorMessage,
      );

      expect(events).toEqual([`patch:FAILED:${errorMessage}`, 'releaseOutput']);
      expect(currentRow.status).toBe(IngredientStatus.FAILED);
      expect(currentRow.generationError).toBe(errorMessage);
      expect(mediaUploadService.uploadAndUpdateMetadata).not.toHaveBeenCalled();
    });

    it('does not release the hold if a late success callback reopened the timed-out row before confirmation won', async () => {
      ingredientsService.findOne
        .mockResolvedValueOnce({
          ...mockIngredientDoc,
          generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
          status: IngredientStatus.FAILED,
        })
        .mockResolvedValueOnce({
          ...mockIngredientDoc,
          generationError: null,
          status: IngredientStatus.PROCESSING,
        });
      ingredientsService.patchAll.mockResolvedValueOnce({ modifiedCount: 0 });

      await service.handleFailedGenerationForIngredient(
        mockIngredientId.toString(),
        errorMessage,
      );

      expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
    });

    it('releases the output credit hold when the generation fails', async () => {
      await service.handleFailedGeneration(externalId, errorMessage);

      expect(generationBilling.releaseOutput).toHaveBeenCalledWith(
        mockIngredientId.toString(),
        mockOrgId,
      );
      expect(generationBilling.settleOutput).not.toHaveBeenCalled();
    });

    it('still marks the generation failed when the hold release errors', async () => {
      generationBilling.releaseOutput.mockRejectedValue(new Error('db down'));

      await service.handleFailedGeneration(externalId, errorMessage);

      expect(ingredientsService.patchAll).toHaveBeenCalledWith(
        {
          id: mockIngredientId.toString(),
          organizationId: mockOrgId,
          isDeleted: false,
          status: IngredientStatus.PROCESSING,
        },
        {
          status: IngredientStatus.FAILED,
          isGenerationFailureConfirmed: true,
          generationError: errorMessage,
        },
      );
    });

    it('should handle failed generation successfully', async () => {
      await service.handleFailedGeneration(externalId, errorMessage);

      expect(metadataService.findOne).toHaveBeenCalledWith({
        externalId,
      });
      expect(metadataService.patch).toHaveBeenCalledWith(mockMetadata.id, {
        error: errorMessage,
      });
      expect(ingredientsService.patchAll).toHaveBeenCalledWith(
        {
          id: mockIngredientId.toString(),
          organizationId: mockOrgId,
          isDeleted: false,
          status: IngredientStatus.PROCESSING,
        },
        {
          status: IngredientStatus.FAILED,
          isGenerationFailureConfirmed: true,
          generationError: errorMessage,
        },
      );
      expect(
        postProcessingOrchestrator.notifyBotGatewayFailureIfNeeded,
      ).toHaveBeenCalledWith(mockIngredientId.toString(), errorMessage);
    });

    it('should handle case when metadata not found', async () => {
      metadataService.findOne.mockResolvedValue(null);

      await service.handleFailedGeneration(externalId, errorMessage);

      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('metadata not found'),
        expect.objectContaining({ externalId }),
      );
      expect(ingredientsService.findOne).not.toHaveBeenCalled();
    });

    it('should handle case when ingredient not found', async () => {
      ingredientsService.findOne.mockResolvedValue(null);

      await service.handleFailedGeneration(externalId, errorMessage);

      expect(metadataService.patch).toHaveBeenCalledWith(mockMetadata.id, {
        error: errorMessage,
      });
      expect(ingredientsService.patch).not.toHaveBeenCalled();
    });

    it('should call activityUpdateService.updateFailureActivity', async () => {
      await service.handleFailedGeneration(externalId, errorMessage);

      expect(activityUpdateService.updateFailureActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          category: IngredientCategory.IMAGE,
          errorMessage,
          ingredientId: mockIngredientId.toString(),
        }),
      );
    });

    it('should publish media failed websocket event', async () => {
      await service.handleFailedGeneration(externalId, errorMessage);

      expect(websocketService.publishMediaFailed).toHaveBeenCalledWith(
        `/images/${mockIngredientId.toString()}`,
        errorMessage,
        expect.any(String),
        expect.any(String),
      );
    });

    it('should invalidate cache on failure', async () => {
      await service.handleFailedGeneration(externalId, errorMessage);

      expect(cacheService.invalidateByTags).toHaveBeenCalledWith(['images']);
    });

    it('should handle errors gracefully', async () => {
      metadataService.findOne.mockRejectedValue(new Error('Database error'));

      await service.handleFailedGeneration(externalId, errorMessage);

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('error'),
        expect.any(Error),
      );
    });

    it.each([undefined, '', '  \t', INGREDIENT_PROCESSING_TIMEOUT_ERROR])(
      'persists and publishes the fallback for a PROCESSING failure with reason %j',
      async (reason) => {
        await service.handleFailedGeneration(externalId, reason);

        expect(ingredientsService.patchAll).toHaveBeenCalledExactlyOnceWith(
          {
            id: mockIngredientId.toString(),
            organizationId: mockOrgId,
            isDeleted: false,
            status: IngredientStatus.PROCESSING,
          },
          {
            status: IngredientStatus.FAILED,
            isGenerationFailureConfirmed: true,
            generationError: 'Generation failed',
          },
        );
        expect(websocketService.publishMediaFailed).toHaveBeenCalledWith(
          expect.any(String),
          'Generation failed',
          expect.any(String),
          expect.any(String),
        );
      },
    );

    it('should handle failed image generation activity', async () => {
      await service.handleFailedGeneration(externalId, errorMessage);

      expect(activityUpdateService.updateFailureActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          category: IngredientCategory.IMAGE,
        }),
      );
    });

    it('should handle failed video generation activity', async () => {
      const videoIngredient = {
        ...mockIngredient,
        category: IngredientCategory.VIDEO,
        userId: mockUserId,
      };
      ingredientsService.findOne.mockResolvedValue(
        videoIngredient as unknown as IngredientEntity,
      );

      await service.handleFailedGeneration(externalId, errorMessage);

      expect(activityUpdateService.updateFailureActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          category: IngredientCategory.VIDEO,
        }),
      );
    });

    it('should handle failed music generation activity', async () => {
      ingredientsService.findOne.mockResolvedValue(mockMusicIngredientDoc);

      await service.handleFailedGeneration(externalId, errorMessage);

      expect(activityUpdateService.updateFailureActivity).toHaveBeenCalledWith(
        expect.objectContaining({
          category: IngredientCategory.MUSIC,
        }),
      );
    });
  });

  describe('processAssetFromWebhook', () => {
    const assetId = sharedId;
    const url = 'https://example.com/asset.png';
    const integration = 'test-integration';

    const mockAsset = {
      id: assetId,
      category: AssetCategory.LOGO,
      parentBrandId: sharedId,
      parentType: 'BRAND',
      userId: mockUserId,
    };

    beforeEach(() => {
      assetsService.findOne.mockResolvedValue(
        mockAsset as unknown as AssetDocument,
      );
      filesClientService.uploadToS3.mockResolvedValue(
        mockUploadMeta as unknown as IFileMetadata,
      );
      websocketService.publishAssetStatus.mockResolvedValue(undefined);
    });

    it('should process asset from webhook successfully', async () => {
      await service.processAssetFromWebhook(integration, assetId, url);

      expect(assetsService.findOne).toHaveBeenCalledWith({ id: assetId });
      expect(filesClientService.uploadToS3).toHaveBeenCalledWith(
        assetId,
        'logos',
        { type: 'url', url },
      );
      expect(websocketService.publishAssetStatus).toHaveBeenCalledWith(
        assetId,
        'completed',
        expect.any(String),
        expect.objectContaining({
          assetId: assetId,
          category: AssetCategory.LOGO,
        }),
      );
    });

    it('should throw error when asset not found', async () => {
      assetsService.findOne.mockResolvedValue(null);

      await expect(
        service.processAssetFromWebhook(integration, assetId, url),
      ).rejects.toThrow('Asset not found');

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('asset not found'),
        expect.objectContaining({ assetId }),
      );
    });

    it('should upload to correct folder based on asset category', async () => {
      const bannerAsset = {
        ...mockAsset,
        category: AssetCategory.BANNER,
      };
      assetsService.findOne.mockResolvedValue(
        bannerAsset as unknown as AssetDocument,
      );

      await service.processAssetFromWebhook(integration, assetId, url);

      expect(filesClientService.uploadToS3).toHaveBeenCalledWith(
        assetId,
        'banners',
        { type: 'url', url },
      );
    });

    it('stores a platform banner at its slot size', async () => {
      const resized = Buffer.from('resized');
      assetsService.findOne.mockResolvedValue({
        ...mockAsset,
        category: AssetCategory.BANNER,
        kitSlot: BrandKitSlot.YOUTUBE_BANNER,
        mimeType: 'image/jpeg',
      } as unknown as AssetDocument);
      filesClientService.resizeImageFromUrl.mockResolvedValue(resized);

      await service.processAssetFromWebhook(integration, assetId, url);

      expect(filesClientService.resizeImageFromUrl).toHaveBeenCalledWith(url, {
        height: 1440,
        width: 2560,
      });
      expect(filesClientService.uploadToS3).toHaveBeenCalledWith(
        assetId,
        'banners',
        { contentType: 'image/jpeg', data: resized, type: 'buffer' },
      );
    });

    it('should handle asset with user as string ID', async () => {
      const assetWithStringUser = {
        ...mockAsset,
        userId: mockUserId.toString(),
      };
      assetsService.findOne.mockResolvedValue(
        assetWithStringUser as unknown as AssetDocument,
      );

      await service.processAssetFromWebhook(integration, assetId, url);

      expect(websocketService.publishAssetStatus).toHaveBeenCalledWith(
        assetId,
        'completed',
        mockUserId.toString(),
        expect.any(Object),
      );
    });

    it('should not publish websocket if no userId available', async () => {
      const assetWithoutUser = {
        ...mockAsset,
        userId: undefined,
      };
      assetsService.findOne.mockResolvedValue(
        assetWithoutUser as unknown as AssetDocument,
      );

      await service.processAssetFromWebhook(integration, assetId, url);

      expect(websocketService.publishAssetStatus).not.toHaveBeenCalled();
    });

    it('should include parentId and parentType in websocket metadata', async () => {
      await service.processAssetFromWebhook(integration, assetId, url);

      expect(websocketService.publishAssetStatus).toHaveBeenCalledWith(
        assetId,
        'completed',
        expect.any(String),
        expect.objectContaining({
          parentId: mockAsset.parentBrandId,
          parentType: mockAsset.parentType,
        }),
      );
    });

    it('should handle upload errors', async () => {
      filesClientService.uploadToS3.mockRejectedValue(
        new Error('Upload failed'),
      );

      await expect(
        service.processAssetFromWebhook(integration, assetId, url),
      ).rejects.toThrow('Upload failed');

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('failed'),
        expect.any(Error),
      );
    });

    describe('generated brand logo or banner', () => {
      const pendingBrandAsset = {
        ...mockAsset,
        origin: ASSET_ORIGIN_GENERATION_PENDING,
        parentType: AssetParent.BRAND,
      };

      beforeEach(() => {
        assetsService.findOne.mockResolvedValue(
          pendingBrandAsset as unknown as AssetDocument,
        );
        assetsService.patch.mockResolvedValue(
          pendingBrandAsset as unknown as AssetDocument,
        );
        assetsService.patchAll.mockResolvedValue({ modifiedCount: 1 });
        cacheService.invalidateByTags.mockResolvedValue(0);
      });

      it('publishes the upload, retires the replaced asset and busts the brand caches', async () => {
        await service.processAssetFromWebhook(integration, assetId, url);

        expect(assetsService.patch).toHaveBeenCalledWith(assetId, {
          origin: ASSET_ORIGIN_GENERATED,
        });
        expect(assetsService.patchAll).toHaveBeenCalledWith(
          {
            category: AssetCategory.LOGO,
            id: { not: assetId },
            OR: [{ kitSlot: 'LOGO_PRIMARY' }, { kitSlot: null }],
            parentBrandId: sharedId,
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
        expect(cacheService.del).toHaveBeenCalledWith(`brand:${sharedId}`);
      });

      it('keeps the current asset when the output upload fails', async () => {
        filesClientService.uploadToS3.mockRejectedValue(
          new Error('Upload failed'),
        );

        await expect(
          service.processAssetFromWebhook(integration, assetId, url),
        ).rejects.toThrow('Upload failed');

        expect(assetsService.patchAll).not.toHaveBeenCalled();
        expect(cacheService.del).not.toHaveBeenCalled();
      });
    });

    it('should log completion message', async () => {
      await service.processAssetFromWebhook(integration, assetId, url);

      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('completed'),
        expect.objectContaining({
          assetId,
          category: AssetCategory.LOGO,
        }),
      );
    });
  });

  describe('auto-evaluation trigger (via processMediaFromWebhook)', () => {
    const externalId = 'test-external-id';
    const url = 'https://example.com/media.jpg';
    const integration = 'test-integration';

    beforeEach(() => {
      metadataLookupService.lookupMetadataAndIngredient.mockResolvedValue({
        ingredient: mockIngredientDoc,
        metadata: mockMetadataDoc,
      });
      ingredientsService.patch.mockResolvedValue(mockIngredientDoc);
      ingredientsService.findOne.mockResolvedValue(mockIngredientDoc);
      cacheService.invalidateByTags.mockResolvedValue(0);
      websocketService.publishVideoComplete.mockResolvedValue(undefined);
      activityUpdateService.updateSuccessActivity.mockResolvedValue(undefined);
    });

    it('should call triggerAutoEvaluationIfEnabled from orchestrator', async () => {
      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.IMAGE,
        externalId,
        url,
      );

      expect(
        postProcessingOrchestrator.triggerAutoEvaluationIfEnabled,
      ).toHaveBeenCalledWith(expect.objectContaining({ id: mockIngredientId }));
    });

    it('should call triggerAutoEvaluationIfEnabled for video', async () => {
      metadataLookupService.lookupMetadataAndIngredient.mockResolvedValue({
        ingredient: mockVideoIngredientDoc,
        metadata: mockVideoMetadataDoc,
      });
      ingredientsService.patch.mockResolvedValue(mockVideoIngredientDoc);
      ingredientsService.findOne.mockResolvedValue(mockVideoIngredientDoc);

      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.VIDEO,
        externalId,
        url,
      );

      expect(
        postProcessingOrchestrator.triggerAutoEvaluationIfEnabled,
      ).toHaveBeenCalled();
    });
  });

  describe('auto-merge trigger (via processMediaFromWebhook)', () => {
    const externalId = 'test-external-id';
    const url = 'https://example.com/video.mp4';
    const integration = 'test-integration';

    const mockBatchIngredient = {
      ...mockVideoIngredient,
      groupId: 'batch-group-123',
      groupIndex: 0,
      isMergeEnabled: true,
    };

    beforeEach(() => {
      metadataLookupService.lookupMetadataAndIngredient.mockResolvedValue({
        ingredient: mockBatchIngredient as unknown as IngredientDocument,
        metadata: mockVideoMetadata as unknown as MetadataDocument,
      });
      ingredientsService.patch.mockResolvedValue(
        mockBatchIngredient as unknown as IngredientEntity,
      );
      ingredientsService.findOne.mockResolvedValue(
        mockBatchIngredient as unknown as IngredientEntity,
      );
      cacheService.invalidateByTags.mockResolvedValue(0);
      websocketService.publishVideoComplete.mockResolvedValue(undefined);
      websocketService.publishBackgroundTaskUpdate.mockResolvedValue(undefined);
      activityUpdateService.updateSuccessActivity.mockResolvedValue(undefined);
    });

    it('should call triggerAutoMergeIfReady when processing video', async () => {
      await service.processMediaFromWebhook(
        integration,
        IngredientCategory.VIDEO,
        externalId,
        url,
      );

      expect(autoMergeService.triggerAutoMergeIfReady).toHaveBeenCalledWith(
        expect.objectContaining({ id: mockIngredientId }),
      );
    });
  });
  describe('storyboard Discord notification', () => {
    type DiscordNotifier = {
      sendDiscordNotificationAsync(
        ingredientId: string,
        category: IngredientCategory,
        integration: string,
      ): Promise<void>;
    };
    const notify = () =>
      (service as unknown as DiscordNotifier).sendDiscordNotificationAsync(
        mockIngredientId,
        IngredientCategory.IMAGE,
        'replicate',
      );
    const dispatchedPayload = () => {
      const dispatch = vi.mocked(_notificationsService.dispatch);
      return dispatch.mock.calls[0][0].messages[0].message.payload;
    };

    beforeEach(() => {
      ingredientsService.findOne.mockResolvedValue(
        mockIngredientDoc as unknown as IngredientDocument,
      );
    });

    it('posts a storyboard generation with its storyboard context', async () => {
      const storyboard = {
        layoutPath: '/org/acme/storyboard/run-1',
        runId: 'run-1',
        title: 'Steam shots',
      };
      mockStoryboardContextFind.mockResolvedValue(storyboard);

      await notify();

      expect(mockStoryboardContextFind).toHaveBeenCalledWith(
        expect.objectContaining({ id: mockIngredientId }),
      );
      expect(dispatchedPayload()).toMatchObject({ storyboard });
    });

    it('names the account and its credits left on the notification', async () => {
      mockStoryboardContextFind.mockResolvedValue(null);
      const owner = {
        creditBalance: 13,
        organizationLabel: 'Acme',
        userEmail: 'owner@example.com',
      };
      mockNotificationOwnerFind.mockResolvedValue(owner);

      await notify();

      expect(dispatchedPayload()).toMatchObject({ ingredient: { owner } });
    });

    it('keeps the ordinary channel path for other generations', async () => {
      mockStoryboardContextFind.mockResolvedValue(null);

      await notify();

      expect(dispatchedPayload()).not.toHaveProperty('storyboard');
    });
  });
});
