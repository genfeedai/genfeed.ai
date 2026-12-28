import { ImageGenerationReceiptsService } from '@api/collections/images/services/image-generation-receipts.service';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import {
  type MediaPromptEnhancementInput,
  MediaPromptEnhancementService,
} from '@api/services/harness/media-prompt-enhancement.service';
import { MediaGenerationReceiptsService } from '@api/services/media-generation-receipts/media-generation-receipts.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';

vi.mock('@api/services/integrations/klingai/services/klingai.service', () => ({
  KlingAIService: class {},
}));

vi.mock('@api/services/integrations/fal/services/fal.service', () => ({
  FalService: class {},
}));

vi.mock('@api/services/integrations/fliq/fliq.service', () => ({
  FliqService: class {},
}));

vi.mock('@api/services/integrations/higgsfield/higgsfield.service', () => ({
  HiggsFieldService: class {},
}));

vi.mock('@api/helpers/utils/response/response.util', () => ({
  returnBadRequest: vi.fn((response) => {
    throw new HttpException(response, 400);
  }),
  returnForbidden: vi.fn(),
  returnNotFound: vi.fn((type, id) => ({
    errors: [
      { detail: `${type} ${id} not found`, status: '404', title: 'Not Found' },
    ],
    statusCode: 404,
  })),
  serializeCollection: vi.fn((_req, _serializer, data) => ({
    data: data.docs || data,
  })),
  serializeSingle: vi.fn((_req, _serializer, data) => ({ data })),
}));

vi.mock('@api/collections/templates/services/templates.service', () => ({
  TemplatesService: class {},
}));

import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AssetsService } from '@api/collections/assets/services/assets.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { ImagesOperationsController } from '@api/collections/images/controllers/operations/images-operations.controller';
import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import type { SplitImageDto } from '@api/collections/images/dto/split-image.dto';
import { ImageGenerationService } from '@api/collections/images/services/image-generation.service';
import { ImageGenerationAdmissionService } from '@api/collections/images/services/image-generation-admission.service';
import { ImageGenerationCreditsService } from '@api/collections/images/services/image-generation-credits.service';
import { imageDispatchClaimsFixture } from '@api/collections/images/services/image-generation-dispatch-claim.fixture';
import { ImageGenerationDispatchClaimService } from '@api/collections/images/services/image-generation-dispatch-claim.service';
import { ImageGenerationFailureEventsService } from '@api/collections/images/services/image-generation-failure-events.service';
import { ImageGenerationProviderDispatchService } from '@api/collections/images/services/image-generation-provider-dispatch.service';
import { ImageGenerationProviderRegistryService } from '@api/collections/images/services/image-generation-provider-registry.service';
import { ImagesService } from '@api/collections/images/services/images.service';
import { FalImageGenerationProviderAdapter } from '@api/collections/images/services/providers/fal-image-generation-provider.adapter';
import { FliqImageGenerationProviderAdapter } from '@api/collections/images/services/providers/fliq-image-generation-provider.adapter';
import { HiggsFieldImageGenerationProviderAdapter } from '@api/collections/images/services/providers/higgsfield-image-generation-provider.adapter';
import { KlingAiImageGenerationProviderAdapter } from '@api/collections/images/services/providers/klingai-image-generation-provider.adapter';
import { LeonardoImageGenerationProviderAdapter } from '@api/collections/images/services/providers/leonardo-image-generation-provider.adapter';
import { ReplicateImageGenerationProviderAdapter } from '@api/collections/images/services/providers/replicate-image-generation-provider.adapter';
import { SdxlImageGenerationProviderAdapter } from '@api/collections/images/services/providers/sdxl-image-generation-provider.adapter';
import type { IngredientEntity } from '@api/collections/ingredients/entities/ingredient.entity';
import { IngredientGenerationCancellationService } from '@api/collections/ingredients/services/ingredient-generation-cancellation.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import type { TagDocument } from '@api/collections/tags/schemas/tag.schema';
import { TagsService } from '@api/collections/tags/services/tags.service';
import { TemplatesService } from '@api/collections/templates/services/templates.service';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { ModelsGuard } from '@api/helpers/guards/models/models.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ByokService } from '@api/services/byok/byok.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { FliqService } from '@api/services/integrations/fliq/fliq.service';
import { HiggsFieldService } from '@api/services/integrations/higgsfield/higgsfield.service';
import { KlingAIService } from '@api/services/integrations/klingai/services/klingai.service';
import { LeonardoAIService } from '@api/services/integrations/leonardoai/services/leonardoai.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { MediaGenerationCostService } from '@api/services/media-vendor-cost/media-generation-cost.service';
import { NotificationsService } from '@api/services/notifications/notifications.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { RouterService } from '@api/services/router/router.service';
import { GenerationEventWebhookService } from '@api/services/webhook-client/generation-event-webhook.service';
import { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import { IngredientCompletionService } from '@api/shared/services/poll-until/ingredient-completion.service';
import { PollTimeoutException } from '@api/shared/services/poll-until/poll-until.exception';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { brandLimitedLookup } from '@api-test/fixtures/brand-limited-lookup.fixture';
import { createModelDocumentFixture } from '@api-test/fixtures/model-document.fixture';
import {
  IngredientCategory,
  IngredientStatus,
  ModelCategory,
  TagCategory,
  TagKey,
} from '@genfeedai/contracts';
import {
  MODEL_KEYS,
  UNIFIED_MODEL_CATALOG,
} from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';

describe('ImagesOperationsController', () => {
  let controller: ImagesOperationsController;
  let brandsService: vi.Mocked<BrandsService>;
  let imagesService: vi.Mocked<ImagesService>;
  let _promptsService: vi.Mocked<PromptsService>;
  let sharedService: vi.Mocked<SharedService>;
  let metadataService: vi.Mocked<MetadataService>;
  let activitiesService: vi.Mocked<ActivityRecorderService>;
  let klingAIService: vi.Mocked<KlingAIService>;
  let leonardoaiService: vi.Mocked<LeonardoAIService>;
  let replicateService: vi.Mocked<ReplicateService>;
  let routerService: vi.Mocked<RouterService>;
  let pollingService: vi.Mocked<IngredientCompletionService>;
  let filesClientService: vi.Mocked<FilesClientService>;
  let tagsService: vi.Mocked<TagsService>;
  let _websocketService: vi.Mocked<NotificationsPublisherService>;
  let failedGenerationService: vi.Mocked<FailedGenerationService>;
  let creditsUtilsService: vi.Mocked<CreditsUtilsService>;
  let modelsService: vi.Mocked<ModelsService>;

  const mockUserId = 'cmuser0000000000000000001';
  const mockOrgId = 'cmorganization000000000000001';
  const mockBrandId = 'cmbrand000000000000000001';
  const mockImageId = 'cmimage0000000000000000001';
  const mockMetadataId = 'cmmetadata0000000000000001';
  const mockPromptId = 'cmprompt000000000000000001';
  const mockActivityId = 'cmactivity00000000000000001';
  const mockTagId = 'cmtag000000000000000000001';

  const mockUser = {
    id: 'authProvider_user_123',
    brandId: mockBrandId.toString(),
    organizationId: mockOrgId.toString(),
    userId: mockUserId.toString(),
  } as unknown as User;

  const mockRequest = {
    originalUrl: '/api/images',
    params: {},
    query: {},
    user: mockUser,
  } as unknown as Request;

  const mockBrand = {
    id: mockBrandId,
    agentConfig: {
      voice: {
        audience: ['tech professionals'],
        hashtags: ['#tech', '#innovation'],
        style: 'authoritative',
        taglines: ['Innovation at scale'],
        tone: 'professional',
        values: ['excellence'],
      },
    },
    defaultImageModel: MODEL_KEYS.LEONARDOAI,
    description: 'Test brand description',
    label: 'Test Brand',
    organizationId: mockOrgId,
    primaryColor: '#ff0000',
    secondaryColor: '#00ff00',
    text: 'Brand text',
  };

  const mockImage = {
    id: mockImageId,
    brandId: mockBrandId,
    category: IngredientCategory.IMAGE,
    isDeleted: false,
    metadata: {
      id: mockMetadataId,
      height: 1080,
      model: MODEL_KEYS.LEONARDOAI,
      width: 1920,
    },
    organizationId: mockOrgId,
    status: IngredientStatus.GENERATED,
    userId: mockUserId,
  };

  const mockActivity = {
    id: mockActivityId,
    toString: () => mockActivityId.toString(),
  };

  const mockSavedDocuments = {
    ingredientData: {
      id: mockImageId,
      toString: () => mockImageId.toString(),
    },
    metadataData: {
      id: mockMetadataId,
    },
  };

  const mockMembersService = {
    findOne: vi.fn(),
  };

  const mockPromptBuilderResult = {
    input: {
      prompt: 'built prompt text',
    },
    templateUsed: 'default',
    templateVersion: '1.0.0',
  };

  const mockTag = {
    id: mockTagId,
    category: TagCategory.INGREDIENT,
    key: TagKey.SPLITTED,
    label: 'Splitted',
    organizationId: mockOrgId,
  };

  const mockFrameBuffer = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAn8B9rNwSAAAAABJRU5ErkJggg==',
    'base64',
  );

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ImagesOperationsController],
      providers: [
        {
          provide: GenerationKindAccessService,
          useValue: generationKindsWithOff(),
        },
        {
          provide: AuthorizedMediaUrlService,
          useValue: { issueServerPublish: vi.fn() },
        },
        {
          provide: ModelCreditQuoteService,
          inject: [ModelsService],
          useFactory: (models: ModelsService) =>
            testModelCreditQuote(models, 'leonardo'),
        },
        {
          provide: MediaPromptEnhancementService,
          useValue: {
            enhance: vi
              .fn()
              .mockImplementation(
                async (input: MediaPromptEnhancementInput) => ({
                  originalPrompt: input.prompt,
                  enhancedPrompt: input.prompt,
                  brandId: input.brandId,
                  status: 'applied',
                  source: 'default',
                  appliedPacks: [],
                }),
              ),
          },
        },
        // Real service resolved from the mocks below; the controller delegates
        // create() to it, so the DI graph must be able to construct it.
        FalImageGenerationProviderAdapter,
        FliqImageGenerationProviderAdapter,
        { provide: FliqService, useValue: { generateImage: vi.fn() } },
        ImageGenerationAdmissionService,
        {
          provide: ImageGenerationDispatchClaimService,
          useValue: imageDispatchClaimsFixture(),
        },
        {
          provide: PersonasService,
          useValue: {
            resolveCharacterReferences: vi.fn().mockResolvedValue({
              availableAvatarIds: new Set(),
              personaId: null,
            }),
          },
        },
        ImageGenerationCreditsService,
        ImageGenerationFailureEventsService,
        ImageGenerationProviderDispatchService,
        {
          provide: GenerationBillingService,
          useValue: {
            bindOutput: vi.fn().mockResolvedValue(undefined),
            deferPoolRelease: vi.fn(),
            hasPool: vi.fn().mockReturnValue(false),
            releaseOutput: vi.fn().mockResolvedValue('no-hold'),
            releasePool: vi.fn().mockResolvedValue(undefined),
            settleOutput: vi.fn().mockResolvedValue('no-hold'),
          },
        },
        ImageGenerationProviderRegistryService,
        ImageGenerationReceiptsService,
        {
          provide: MediaGenerationReceiptsService,
          useValue: {
            open: vi.fn().mockResolvedValue(undefined),
            recordAccepted: vi.fn().mockResolvedValue(undefined),
            syncTerminal: vi.fn().mockResolvedValue(undefined),
          },
        },
        ImageGenerationService,
        {
          inject: [HiggsFieldService],
          provide: HiggsFieldImageGenerationProviderAdapter,
          useFactory: (higgsFieldService: HiggsFieldService) =>
            new HiggsFieldImageGenerationProviderAdapter(higgsFieldService),
        },
        KlingAiImageGenerationProviderAdapter,
        LeonardoImageGenerationProviderAdapter,
        ReplicateImageGenerationProviderAdapter,
        SdxlImageGenerationProviderAdapter,
        {
          provide: ConfigService,
          useValue: {
            ingredientsEndpoint: 'https://cdn.genfeed.ai',
          },
        },
        {
          provide: ActivityRecorderService,
          useValue: {
            record: vi.fn().mockResolvedValue(mockActivity),
          },
        },
        {
          provide: AssetsService,
          useValue: {
            findOne: vi.fn().mockResolvedValue(null),
          },
        },
        {
          provide: BrandsService,
          useValue: {
            findOne: vi.fn().mockResolvedValue(mockBrand),
            resolveBrandKitAssets: vi
              .fn()
              .mockResolvedValue({ references: [] }),
          },
        },
        {
          provide: ByokService,
          useValue: {
            isByokActiveForProvider: vi.fn().mockResolvedValue(false),
            resolveApiKey: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: CreditsUtilsService,
          useValue: {
            checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true),
            getOrganizationCreditsBalance: vi.fn().mockResolvedValue(100),
            reserveCredits: vi.fn().mockImplementation(async (input) => ({
              id: 'image-controller-reservation',
              amount: input.amount,
              metadata: input.metadata,
              status: 'RESERVED',
            })),
          },
        },
        {
          provide: FailedGenerationService,
          useValue: {
            notifyFailedImageGeneration: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: GenerationEventWebhookService,
          useValue: {
            emitGenerationCompleted: vi.fn().mockResolvedValue(undefined),
            emitGenerationFailed: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: MediaGenerationCostService,
          useValue: {
            recordGenerationCost: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: FilesClientService,
          useValue: {
            splitImage: vi.fn().mockResolvedValue({
              frames: [mockFrameBuffer, mockFrameBuffer],
            }),
            splitImageAndUpload: vi.fn().mockResolvedValue({
              frames: [
                {
                  col: 0,
                  height: 480,
                  index: 0,
                  row: 0,
                  s3Key: 'ingredients/images/frame-0.jpg',
                  size: 4096,
                  url: 'https://cdn.genfeed.ai/ingredients/images/frame-0.jpg',
                  width: 640,
                },
                {
                  col: 1,
                  height: 480,
                  index: 1,
                  row: 0,
                  s3Key: 'ingredients/images/frame-1.jpg',
                  size: 4096,
                  url: 'https://cdn.genfeed.ai/ingredients/images/frame-1.jpg',
                  width: 640,
                },
              ],
            }),
            uploadToS3: vi.fn().mockResolvedValue({
              height: 1080,
              publicUrl: 'https://cdn.genfeed.ai/images/test.png',
              s3Key: 'ingredients/images/test',
              size: 1024 * 1024,
              width: 1920,
            }),
          },
        },
        {
          provide: FalService,
          useValue: {
            generateImage: vi.fn().mockResolvedValue({
              imageBuffer: mockFrameBuffer,
            }),
          },
        },
        {
          provide: HiggsFieldService,
          useValue: {
            generateTextToImage: vi.fn(),
            waitForImageCompletion: vi.fn(),
          },
        },
        {
          provide: IngredientCompletionService,
          useValue: {
            waitForIngredientCompletion: vi.fn(),
            waitForMultipleIngredientsCompletion: vi.fn(),
          },
        },
        {
          provide: ImagesService,
          useValue: {
            findOne: vi.fn().mockResolvedValue(mockImage),
            patch: vi.fn().mockResolvedValue(mockImage),
            patchAll: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
          },
        },
        {
          provide: IngredientsService,
          useValue: {
            findOne: vi.fn().mockResolvedValue(null),
          },
        },
        {
          provide: IngredientGenerationCancellationService,
          useValue: {
            bindCancelOnAbort: vi.fn(),
            cancelProcessingIngredient: vi.fn(),
          },
        },
        {
          provide: OrganizationSettingsService,
          useValue: {
            findOne: vi.fn().mockResolvedValue({
              defaultImageModel: MODEL_KEYS.LEONARDOAI,
            }),
          },
        },
        {
          provide: KlingAIService,
          useValue: {
            queueGenerateImage: vi
              .fn()
              .mockResolvedValue('kling-generation-id'),
          },
        },
        {
          provide: LeonardoAIService,
          useValue: {
            generateImage: vi.fn().mockResolvedValue('leonardo-generation-id'),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            verbose: vi.fn(),
            warn: vi.fn(),
          },
        },
        { provide: MembersService, useValue: mockMembersService },
        {
          provide: ModelRegistrationService,
          useValue: {
            validateModelForOrg: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: ModelsService,
          useValue: {
            findOne: vi.fn().mockResolvedValue({ cost: 5, key: 'leonardoai' }),
          },
        },
        {
          provide: MetadataService,
          useValue: {
            patch: vi.fn().mockResolvedValue({}),
          },
        },
        {
          provide: NotificationsService,
          useValue: {
            sendIngredientNotification: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: PromptBuilderService,
          useValue: {
            buildPrompt: vi.fn().mockResolvedValue(mockPromptBuilderResult),
          },
        },
        {
          provide: PromptsService,
          useValue: {
            create: vi.fn().mockResolvedValue({
              id: mockPromptId,
              original: 'Test prompt',
            }),
            patch: vi.fn().mockResolvedValue({
              id: mockPromptId,
              original: 'Test prompt',
            }),
          },
        },
        {
          provide: ReplicateService,
          useValue: {
            generateTextToImage: vi
              .fn()
              .mockResolvedValue('replicate-generation-id'),
            getPrediction: vi.fn().mockResolvedValue({
              output: ['https://replicate.example.com/generated.png'],
              status: 'succeeded',
            }),
          },
        },
        {
          provide: MediaTaskModelService,
          useValue: testMediaTaskModel({ image: MODEL_KEYS.LEONARDOAI }),
        },
        {
          provide: RouterService,
          useValue: {
            getDefaultModel: vi.fn().mockResolvedValue(MODEL_KEYS.LEONARDOAI),
            // Stands in for the registry policy: a key the registry does not
            // carry falls through to the category default (#2422 Phase C).
            resolveModelKey: vi
              .fn()
              .mockImplementation(
                ({
                  candidates,
                }: {
                  candidates?: Array<string | null | undefined>;
                }) => {
                  const registryKeys = Object.values(MODEL_KEYS) as string[];
                  const key = candidates?.find(
                    (candidate): candidate is string =>
                      typeof candidate === 'string' &&
                      registryKeys.includes(candidate),
                  );

                  return Promise.resolve(
                    key
                      ? { key, source: 'candidate' }
                      : {
                          key: MODEL_KEYS.LEONARDOAI,
                          source: 'registry-default',
                        },
                  );
                },
              ),
            selectModel: vi.fn().mockResolvedValue({
              reason: 'Best model for image generation',
              selectedModel: MODEL_KEYS.LEONARDOAI,
            }),
          },
        },
        {
          provide: SharedService,
          useValue: {
            createMediaDocuments: vi.fn().mockResolvedValue(mockSavedDocuments),
            updateDocuments: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: TagsService,
          useValue: {
            create: vi.fn().mockResolvedValue(mockTag),
            findOne: vi.fn().mockResolvedValue(mockTag),
          },
        },
        {
          provide: TemplatesService,
          useValue: {
            getPromptByKey: vi.fn().mockResolvedValue(null),
            renderPrompt: vi.fn(),
          },
        },
        {
          provide: NotificationsPublisherService,
          useValue: {
            publishBackgroundTaskUpdate: vi.fn().mockResolvedValue(undefined),
            publishVideoComplete: vi.fn().mockResolvedValue(undefined),
          },
        },
      ],
    })
      .overrideGuard(BetterAuthGuard)
      .useValue({ canActivate: vi.fn().mockResolvedValue(true) })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: vi.fn().mockResolvedValue(true) })
      .overrideGuard(CreditsGuard)
      .useValue({ canActivate: vi.fn().mockResolvedValue(true) })
      .overrideGuard(ModelsGuard)
      .useValue({ canActivate: vi.fn().mockResolvedValue(true) })
      .overrideInterceptor(CreditsInterceptor)
      .useValue({
        intercept: vi.fn().mockImplementation((_context, next) => {
          return next.handle();
        }),
      })
      .compile();

    // Resolve the same DI graph as ImagesModule so constructor changes cannot
    // drift from this controller integration test.
    const imageGenerationService = module.get(ImageGenerationService);

    controller = new ImagesOperationsController(
      module.get(ConfigService),
      module.get(ActivityRecorderService),
      module.get(FilesClientService),
      module.get(ImagesService),
      module.get(LoggerService),
      module.get(SharedService),
      module.get(TagsService),
      imageGenerationService,
      module.get(AuthorizedMediaUrlService),
      testMediaTaskModel(),
    );
    brandsService = module.get(BrandsService);
    imagesService = module.get(ImagesService);
    _promptsService = module.get(PromptsService);
    sharedService = module.get(SharedService);
    metadataService = module.get(MetadataService);
    activitiesService = module.get(ActivityRecorderService);
    klingAIService = module.get(KlingAIService);
    leonardoaiService = module.get(LeonardoAIService);
    replicateService = module.get(ReplicateService);
    routerService = module.get(RouterService);
    pollingService = module.get(IngredientCompletionService);
    filesClientService = module.get(FilesClientService);
    tagsService = module.get(TagsService);
    _websocketService = module.get(NotificationsPublisherService);
    failedGenerationService = module.get(FailedGenerationService);
    creditsUtilsService = module.get(CreditsUtilsService);
    modelsService = module.get(ModelsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('create', () => {
    const baseCreateDto: CreateImageDto = {
      height: 1080,
      text: 'Generate a beautiful sunset image',
      width: 1920,
    };

    it('should throw HttpException for unsupported model', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: MODEL_KEYS.RUNWAYML,
      };

      await expect(
        controller.create(mockRequest, dto, mockUser),
      ).rejects.toThrow(HttpException);
    });

    it('should create an image with KlingAI model', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: MODEL_KEYS.KLINGAI_V2,
      };

      const result = await controller.create(mockRequest, dto, mockUser);

      expect(klingAIService.queueGenerateImage).toHaveBeenCalled();
      expect(metadataService.patch).toHaveBeenCalledWith(
        mockMetadataId,
        expect.any(MetadataEntity),
      );
      expect(result).toBeDefined();
    });

    it('should create an image with LeonardoAI model', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: MODEL_KEYS.LEONARDOAI,
      };

      const result = await controller.create(mockRequest, dto, mockUser);

      expect(leonardoaiService.generateImage).toHaveBeenCalled();
      expect(metadataService.patch).toHaveBeenCalledWith(
        mockMetadataId,
        expect.any(MetadataEntity),
      );
      expect(result).toBeDefined();
    });

    it('should create an image with Replicate model', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
      };

      const result = await controller.create(mockRequest, dto, mockUser);

      expect(replicateService.generateTextToImage).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should handle Replicate model by destination string', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: 'black-forest-labs/flux-2-pro' as string,
      };

      const result = await controller.create(mockRequest, dto, mockUser);

      expect(replicateService.generateTextToImage).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should throw error when prompt is missing', async () => {
      // A request without its required prompt text, as an untrusted client could send.
      const dto = {
        height: 1080,
        width: 1920,
      } as CreateImageDto;

      await expect(
        controller.create(mockRequest, dto, mockUser),
      ).rejects.toThrow(HttpException);
    });

    it('should throw error when brand not found', async () => {
      brandsService.findOne.mockResolvedValue(null);

      await expect(
        controller.create(mockRequest, baseCreateDto, mockUser),
      ).rejects.toThrow(HttpException);
    });

    it('should fall back to default model when model is invalid', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: 'invalid-model' as string,
      };

      const result = await controller.create(mockRequest, dto, mockUser);

      expect(result).toBeDefined();
    });

    it('should handle auto model selection', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        autoSelectModel: true,
        model: undefined,
      };

      const result = await controller.create(mockRequest, dto, mockUser);

      expect(routerService.selectModel).toHaveBeenCalledWith(
        expect.objectContaining({
          category: ModelCategory.IMAGE,
        }),
      );
      expect(result).toBeDefined();
    });

    it('should use brand default model when no model specified', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: undefined,
      };

      const result = await controller.create(mockRequest, dto, mockUser);

      expect(result).toBeDefined();
    });

    it('should handle multiple outputs for Replicate models', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
        outputs: 3,
      };

      const result = await controller.create(mockRequest, dto, mockUser);

      expect(replicateService.generateTextToImage).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should handle waitForCompletion for LeonardoAI', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: MODEL_KEYS.LEONARDOAI,
        waitForCompletion: true,
      };

      pollingService.waitForIngredientCompletion.mockResolvedValue(
        mockImage as unknown as IngredientEntity,
      );

      const result = await controller.create(mockRequest, dto, mockUser);

      expect(pollingService.waitForIngredientCompletion).toHaveBeenCalledWith(
        mockImageId.toString(),
        180000,
        2000,
        expect.any(Array),
        expect.any(AbortSignal),
      );
      expect(result).toBeDefined();
    });

    it('should handle waitForCompletion timeout', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: MODEL_KEYS.LEONARDOAI,
        waitForCompletion: true,
      };

      const timeoutError = new PollTimeoutException('Polling timeout', 180_000);
      pollingService.waitForIngredientCompletion.mockRejectedValue(
        timeoutError,
      );
      imagesService.findOne.mockResolvedValue({
        ...mockImage,
        status: IngredientStatus.PROCESSING,
      } as unknown as IngredientEntity);

      await expect(
        controller.create(mockRequest, dto, mockUser),
      ).rejects.toThrow(HttpException);
    });

    it('should handle KlingAI generation failure', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: MODEL_KEYS.KLINGAI_V2,
        waitForCompletion: true,
      };

      klingAIService.queueGenerateImage.mockRejectedValue(
        new Error('Generation failed'),
      );

      await expect(
        controller.create(mockRequest, dto, mockUser),
      ).rejects.toThrow('Generation failed');

      expect(
        failedGenerationService.notifyFailedImageGeneration,
      ).toHaveBeenCalled();
    });

    it('should handle LeonardoAI generation failure', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: MODEL_KEYS.LEONARDOAI,
        waitForCompletion: true,
      };

      leonardoaiService.generateImage.mockRejectedValue(
        new Error('Generation failed'),
      );

      await expect(
        controller.create(mockRequest, dto, mockUser),
      ).rejects.toThrow('Generation failed');

      expect(
        failedGenerationService.notifyFailedImageGeneration,
      ).toHaveBeenCalled();
    });

    it('should handle null generation ID from KlingAI', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: MODEL_KEYS.KLINGAI_V2,
        waitForCompletion: true,
      };

      klingAIService.queueGenerateImage.mockResolvedValue(
        null as unknown as string,
      );

      await expect(
        controller.create(mockRequest, dto, mockUser),
      ).rejects.toThrow();

      expect(
        failedGenerationService.notifyFailedImageGeneration,
      ).toHaveBeenCalled();
    });

    it('should pass style and camera options', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        camera: 'wide angle',
        lens: 'fish eye',
        lighting: 'natural',
        model: MODEL_KEYS.LEONARDOAI,
        mood: 'dramatic',
        scene: 'outdoor',
        style: 'cinematic',
      };

      const result = await controller.create(mockRequest, dto, mockUser);

      expect(result).toBeDefined();
    });

    it('should handle prompt template option', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: MODEL_KEYS.LEONARDOAI,
        promptTemplate: 'image.product.default',
        useTemplate: true,
      };

      const result = await controller.create(mockRequest, dto, mockUser);

      expect(result).toBeDefined();
    });

    it('should use default dimensions if not provided', async () => {
      const dto: CreateImageDto = {
        model: MODEL_KEYS.LEONARDOAI,
        text: 'Test prompt',
      };

      const result = await controller.create(mockRequest, dto, mockUser);

      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        mockUser,
        expect.objectContaining({
          height: 1080,
          width: 1920,
        }),
      );
      expect(result).toBeDefined();
    });

    it('should handle waitForCompletion for Replicate', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        model: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
        waitForCompletion: true,
      };

      pollingService.waitForMultipleIngredientsCompletion.mockResolvedValue([
        mockImage,
      ] as unknown as IngredientEntity[]);

      const result = await controller.create(mockRequest, dto, mockUser);

      expect(
        pollingService.waitForMultipleIngredientsCompletion,
      ).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should validate credits after model resolution when creditsConfig is deferred', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        autoSelectModel: true,
        model: undefined,
      };

      const requestWithDeferred = {
        ...mockRequest,
        creditsConfig: {
          amount: 0,
          deferred: true,
          description: 'Image generation',
        },
      } as unknown as Request;

      modelsService.findOne.mockResolvedValue(
        createModelDocumentFixture({ cost: 10, key: 'leonardoai' }),
      );
      creditsUtilsService.checkOrganizationCreditsAvailable.mockResolvedValue(
        true,
      );

      const result = await controller.create(
        requestWithDeferred,
        dto,
        mockUser,
      );

      expect(modelsService.findOne).toHaveBeenCalled();
      expect(
        creditsUtilsService.checkOrganizationCreditsAvailable,
      ).toHaveBeenCalledWith(mockOrgId.toString(), expect.any(Number));
      expect(result).toBeDefined();
    });

    it('should throw when deferred credit check finds insufficient credits', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        autoSelectModel: true,
        model: undefined,
      };

      const requestWithDeferred = {
        ...mockRequest,
        creditsConfig: {
          amount: 0,
          deferred: true,
          description: 'Image generation',
        },
      } as unknown as Request;

      modelsService.findOne.mockResolvedValue(
        createModelDocumentFixture({ cost: 10, key: 'leonardoai' }),
      );
      creditsUtilsService.checkOrganizationCreditsAvailable.mockResolvedValue(
        false,
      );
      creditsUtilsService.getOrganizationCreditsBalance.mockResolvedValue(3);

      await expect(
        controller.create(requestWithDeferred, dto, mockUser),
      ).rejects.toThrow(HttpException);
    });

    it('rejects a missing exact model tariff before reserving deferred funding', async () => {
      const dto: CreateImageDto = {
        ...baseCreateDto,
        autoSelectModel: true,
        model: undefined,
      };

      const requestWithDeferred = {
        ...mockRequest,
        creditsConfig: {
          amount: 0,
          deferred: true,
          description: 'Image generation',
        },
      } as unknown as Request;

      modelsService.findOne.mockResolvedValue(null);
      creditsUtilsService.checkOrganizationCreditsAvailable.mockResolvedValue(
        true,
      );

      await expect(
        controller.create(requestWithDeferred, dto, mockUser),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'PRICING_UNAVAILABLE' }),
      });
      expect(
        creditsUtilsService.checkOrganizationCreditsAvailable,
      ).not.toHaveBeenCalled();
    });

    it('rejects the seeded Leonardo catalog row before charging or dispatching', async () => {
      const row = UNIFIED_MODEL_CATALOG.find(
        (entry) => entry.key === MODEL_KEYS.LEONARDOAI,
      );
      if (!row) throw new Error('The catalog must seed the Leonardo row');
      const dto: CreateImageDto = {
        ...baseCreateDto,
        autoSelectModel: true,
        model: undefined,
      };
      const requestWithDeferred = {
        ...mockRequest,
        creditsConfig: {
          amount: 0,
          deferred: true,
          description: 'Image generation',
        },
      } as unknown as Request;
      // The row as seeded, not the FAL-defaulted fixture the tests above use
      // with a synthetic tariff: it prices nothing for the Leonardo provider.
      modelsService.findOne.mockResolvedValue(
        createModelDocumentFixture({
          cost: row.cost,
          isActive: row.isActive,
          isPublic: row.isPublic,
          key: row.key,
          provider: row.provider,
        }),
      );
      creditsUtilsService.checkOrganizationCreditsAvailable.mockResolvedValue(
        true,
      );

      await expect(
        controller.create(requestWithDeferred, dto, mockUser),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'PRICING_UNAVAILABLE',
          modelKey: MODEL_KEYS.LEONARDOAI,
        }),
      });
      expect(
        creditsUtilsService.checkOrganizationCreditsAvailable,
      ).not.toHaveBeenCalled();
      expect(leonardoaiService.generateImage).not.toHaveBeenCalled();
    });
  });

  describe('splitContactSheet', () => {
    const splitDto: SplitImageDto = {
      borderInset: 0,
      gridCols: 2,
      gridRows: 2,
    };

    const uploadedFrame = (index: number, cols = 2) => ({
      col: index % cols,
      height: 480,
      index,
      row: Math.floor(index / cols),
      s3Key: `ingredients/images/frame-${index}.jpg`,
      size: 4096,
      url: `https://cdn.genfeed.ai/ingredients/images/frame-${index}.jpg`,
      width: 640,
    });

    it('should split a contact sheet directly into storage without bouncing frame buffers back through uploadToS3', async () => {
      const result = await controller.splitContactSheet(
        mockRequest,
        mockImageId.toString(),
        splitDto,
        mockUser,
      );

      expect(imagesService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          id: mockImageId,
        }),
        expect.any(Array),
      );
      expect(filesClientService.splitImageAndUpload).toHaveBeenCalled();
      expect(filesClientService.uploadToS3).not.toHaveBeenCalled();
      expect(result).toBeDefined();
      expect(result.data.frames).toEqual([
        {
          id: mockImageId,
          index: 0,
          ingredientId: mockImageId,
          url: 'https://cdn.genfeed.ai/ingredients/images/frame-0.jpg',
        },
        {
          id: mockImageId,
          index: 1,
          ingredientId: mockImageId,
          url: 'https://cdn.genfeed.ai/ingredients/images/frame-1.jpg',
        },
      ]);
    });

    it('keeps a key limited to some brands on images of those brands', async () => {
      imagesService.findOne.mockImplementation(
        brandLimitedLookup(mockImage) as never,
      );
      const split = (allowedBrandIds: string[]) =>
        controller.splitContactSheet(
          mockRequest,
          mockImageId.toString(),
          splitDto,
          {
            ...mockUser,
            allowedBrandIds,
          },
        );

      await expect(split(['other-brand'])).rejects.toThrow(HttpException);
      expect(filesClientService.splitImageAndUpload).not.toHaveBeenCalled();

      await split([mockBrandId]);
      expect(filesClientService.splitImageAndUpload).toHaveBeenCalledOnce();
    });

    it('should throw error for an invalid entity ID', async () => {
      await expect(
        controller.splitContactSheet(
          mockRequest,
          'invalid-id',
          splitDto,
          mockUser,
        ),
      ).rejects.toThrow(HttpException);
    });

    it('should throw error when image not found', async () => {
      imagesService.findOne.mockResolvedValue(null);

      await expect(
        controller.splitContactSheet(
          mockRequest,
          mockImageId.toString(),
          splitDto,
          mockUser,
        ),
      ).rejects.toThrow(HttpException);
    });

    it('should create splitted tag if not exists', async () => {
      tagsService.findOne.mockResolvedValue(null);
      tagsService.create.mockResolvedValue(mockTag as unknown as TagDocument);

      await controller.splitContactSheet(
        mockRequest,
        mockImageId.toString(),
        splitDto,
        mockUser,
      );

      expect(tagsService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          category: TagCategory.INGREDIENT,
          key: TagKey.SPLITTED,
          label: 'Splitted',
        }),
      );
    });

    it('should use existing splitted tag if exists', async () => {
      tagsService.findOne.mockResolvedValue(mockTag as unknown as TagDocument);

      await controller.splitContactSheet(
        mockRequest,
        mockImageId.toString(),
        splitDto,
        mockUser,
      );

      expect(tagsService.create).not.toHaveBeenCalled();
    });

    it('should create activity for split operation', async () => {
      await controller.splitContactSheet(
        mockRequest,
        mockImageId.toString(),
        splitDto,
        mockUser,
      );

      expect(activitiesService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          value: expect.stringContaining('contact-sheet-split'),
        }),
      );
    });

    it('persists split frame documents concurrently in bounded batches while preserving order', async () => {
      filesClientService.splitImageAndUpload.mockResolvedValue({
        frames: Array.from({ length: 4 }, (_, i) => uploadedFrame(i)),
      });

      let inFlight = 0;
      let maxConcurrent = 0;
      let releaseBatch!: () => void;
      const batchGate = new Promise<void>((resolve) => {
        releaseBatch = resolve;
      });
      let fourthStarted!: () => void;
      const fourthStartedPromise = new Promise<void>((resolve) => {
        fourthStarted = resolve;
      });

      sharedService.createMediaDocuments.mockImplementation(
        async (_user, input) => {
          inFlight += 1;
          maxConcurrent = Math.max(maxConcurrent, inFlight);
          const frameNumber = Number(String(input.label).replace('Frame ', ''));
          if (frameNumber < 4) {
            await batchGate;
          } else {
            fourthStarted();
          }
          inFlight -= 1;
          return {
            ingredientData: {
              id: `cmframe00000000000000000${frameNumber}`,
              toString: () => `cmframe00000000000000000${frameNumber}`,
            },
            metadataData: { id: mockMetadataId },
          } as never;
        },
      );

      const splitPromise = controller.splitContactSheet(
        mockRequest,
        mockImageId.toString(),
        splitDto,
        mockUser,
      );

      await fourthStartedPromise;
      expect(maxConcurrent).toBe(4);
      releaseBatch();

      const result = await splitPromise;
      expect(result.data.frames.map((frame) => frame.index)).toEqual([
        0, 1, 2, 3,
      ]);
      expect(result.data.frames.map((frame) => frame.id)).toEqual([
        'cmframe000000000000000001',
        'cmframe000000000000000002',
        'cmframe000000000000000003',
        'cmframe000000000000000004',
      ]);
      expect(filesClientService.uploadToS3).not.toHaveBeenCalled();
    });

    it('should handle custom border inset', async () => {
      const dtoWithInset: SplitImageDto = {
        borderInset: 10,
        gridCols: 2,
        gridRows: 2,
      };

      await controller.splitContactSheet(
        mockRequest,
        mockImageId.toString(),
        dtoWithInset,
        mockUser,
      );

      expect(filesClientService.splitImageAndUpload).toHaveBeenCalledWith(
        expect.any(String),
        2,
        2,
        10,
      );
    });

    it('should handle different grid configurations', async () => {
      const largeGridDto: SplitImageDto = {
        borderInset: 0,
        gridCols: 4,
        gridRows: 3,
      };

      filesClientService.splitImageAndUpload.mockResolvedValue({
        frames: Array.from({ length: 12 }, (_, i) => uploadedFrame(i, 4)),
      });

      const result = await controller.splitContactSheet(
        mockRequest,
        mockImageId.toString(),
        largeGridDto,
        mockUser,
      );

      expect(filesClientService.splitImageAndUpload).toHaveBeenCalledWith(
        expect.any(String),
        3,
        4,
        0,
      );
      expect(result.data.frames.length).toBe(12);
    });

    it('should set parent reference and reported frame dimensions on split frames', async () => {
      await controller.splitContactSheet(
        mockRequest,
        mockImageId.toString(),
        splitDto,
        mockUser,
      );

      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        mockUser,
        expect.objectContaining({
          height: 480,
          parentId: mockImageId,
          width: 640,
        }),
      );
    });

    it('should update s3Key and status to GENERATED for each frame', async () => {
      filesClientService.splitImageAndUpload.mockResolvedValue({
        frames: [uploadedFrame(0), uploadedFrame(1)],
      });

      await controller.splitContactSheet(
        mockRequest,
        mockImageId.toString(),
        splitDto,
        mockUser,
      );

      expect(imagesService.patch).toHaveBeenCalledWith(expect.any(String), {
        s3Key: 'ingredients/images/frame-0.jpg',
        status: IngredientStatus.GENERATED,
      });
      expect(imagesService.patch).toHaveBeenCalledWith(expect.any(String), {
        s3Key: 'ingredients/images/frame-1.jpg',
        status: IngredientStatus.GENERATED,
      });
    });
  });

  describe('error handling', () => {
    it('should handle service errors gracefully', async () => {
      brandsService.findOne.mockRejectedValue(new Error('Database error'));

      await expect(
        controller.create(mockRequest, { text: 'test' }, mockUser),
      ).rejects.toThrow('Database error');
    });

    it('should handle Replicate generation failure gracefully', async () => {
      const dto: CreateImageDto = {
        height: 1080,
        model: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
        text: 'Test',
        waitForCompletion: true,
        width: 1920,
      };

      replicateService.generateTextToImage.mockRejectedValue(
        new Error('Replicate error'),
      );

      await expect(
        controller.create(mockRequest, dto, mockUser),
      ).rejects.toThrow('Replicate error');

      expect(
        failedGenerationService.notifyFailedImageGeneration,
      ).toHaveBeenCalled();
    });
  });
});
