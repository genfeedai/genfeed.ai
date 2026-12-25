import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import { BeatApiVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/beatapi-video-generation-provider.adapter';
import { FalVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/fal-video-generation-provider.adapter';
import { FliqVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/fliq-video-generation-provider.adapter';
import { HeyGenVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/heygen-video-generation-provider.adapter';
import { HiggsFieldVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/higgsfield-video-generation-provider.adapter';
import { KlingAiVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/klingai-video-generation-provider.adapter';
import { ReplicateVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/replicate-video-generation-provider.adapter';
import { VoyagerVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/voyager-video-generation-provider.adapter';
import { bindSeedanceVideoReferences } from '@api/collections/videos/services/seedance-reference-evidence.util';
import { VideoGenerationService } from '@api/collections/videos/services/video-generation.service';
import { VideoGenerationCompletionService } from '@api/collections/videos/services/video-generation-completion.service';
import { VideoGenerationCreditsService } from '@api/collections/videos/services/video-generation-credits.service';
import { videoDispatchClaimsFixture } from '@api/collections/videos/services/video-generation-dispatch-claim.fixture';
import { VideoGenerationExecutionService } from '@api/collections/videos/services/video-generation-execution.service';
import { VideoGenerationPreparationService } from '@api/collections/videos/services/video-generation-preparation.service';
import { VideoGenerationProviderDispatchService } from '@api/collections/videos/services/video-generation-provider-dispatch.service';
import { VideoReferenceUrlService } from '@api/collections/videos/services/video-reference-url.service';
import type { RequestWithContext as ExpressRequest } from '@api/common/middleware/request-context.middleware';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import { assertRedactedVideoGenerationBriefEvidence } from '@api/services/generation-brief/redact-generation-brief-evidence';
import inputSchema from '@api/services/prompt-builder/builders/replicate/fixtures/kling-v4.5-preview.input.json';
import { buildGenericVideoPrompt } from '@api/services/prompt-builder/builders/replicate/replicate-generic-video.util';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { personasServiceStub } from '@api/shared/testing/personas-service.stub';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
  ModelCategory,
  ModelProvider,
} from '@genfeedai/contracts';
import {
  buildMinimaxH3GenerationSource,
  buildPrunaaiPVideoGenerationSource,
} from '@genfeedai/contracts/api-types/contracts/video-generation-brief-compiler.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import {
  AD_PRESETS,
  adPresetId,
} from '@genfeedai/contracts/constants/ad-presets.constant';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { HttpException, HttpStatus } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Focused regression tests for the seven CodeRabbit findings tracked in #853.
 * Each finding is exercised through the public generateVideo() entry point with
 * the collaborators mocked, so the new contracts are pinned without standing up
 * the full NestJS module.
 */
describe('VideoGenerationService', () => {
  const ORG = 'org-1';
  const FOREIGN_ORG = 'org-foreign';
  const RESOLVED_BRAND = 'brand-resolved';
  const REFERENCE_CDN = 'https://cdn.genfeed.ai';
  const REFERENCE_INGREDIENTS_ENDPOINT = `${REFERENCE_CDN}/ingredients`;
  const FAL_SELECTION_KEY = 'fal/minimax/h3/text-to-video';
  const FAL_ENDPOINT = 'minimax/h3/text-to-video';
  const BATCH_MODEL = MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_4_5;
  const NON_BATCH_MODEL = MODEL_KEYS.KLINGAI_V2;
  const COMPILED_MODEL_MINIMAX = MODEL_KEYS.REPLICATE_MINIMAX_H3;
  const COMPILED_MODEL_PRUNAAI = MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO;
  const promptId = testId('prompt');
  const missingPromptId = testId('prompt', 2);

  const buildUser = (organizationId: string = ORG): User =>
    ({
      id: 'auth-user-1',
      brandId: 'brand-from-token',
      organizationId,
      userId: 'user-1',
    }) as unknown as User;

  const buildRequest = (
    overrides: Record<string, unknown> = {},
  ): ExpressRequest =>
    ({
      originalUrl: '/api/videos',
      params: {},
      query: {},
      ...overrides,
    }) as unknown as ExpressRequest;

  const createService = () => {
    let savedDocCount = 0;
    const sharedService = {
      createMediaDocuments: vi.fn().mockImplementation(() => {
        const n = savedDocCount++;
        return Promise.resolve({
          ingredientData: {
            id: `ing-${n}`,
            toString: () => `ing-${n}`,
          },
          metadataData: { id: `meta-${n}` },
        });
      }),
    };

    const brandsService = {
      findOne: vi.fn().mockResolvedValue({
        defaultVideoModel: NON_BATCH_MODEL,
        description: 'desc',
        id: RESOLVED_BRAND,
        label: 'Brand',
        organizationId: ORG,
        primaryColor: '#fff',
        secondaryColor: '#000',
        text: 'text',
      }),
    };
    const modelRegistrationService = {
      validateModelForOrg: vi
        .fn<
          (
            model: string,
            organizationId: string,
          ) => Promise<
            | {
                category?: ModelCategory;
                endpoint: string;
                provider: ModelProvider;
              }
            | undefined
          >
        >()
        .mockResolvedValue(undefined),
    };
    const modelsService = {
      findOne: vi.fn().mockResolvedValue({ cost: 10 }),
    };
    const creditsUtilsService = {
      checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true),
      deductCreditsFromOrganization: vi.fn().mockResolvedValue(undefined),
      getOrganizationCreditsBalance: vi.fn().mockResolvedValue(1000),
    };
    const promptsService = {
      create: vi.fn().mockResolvedValue({ id: 'prompt-doc' }),
      findOne: vi.fn(),
    };
    const enhancementService = {
      enhance: vi
        .fn()
        .mockImplementation(
          async (input: {
            prompt: string;
            brandId: string;
            harness?: boolean;
          }) => ({
            originalPrompt: input.prompt,
            enhancedPrompt: input.prompt,
            brandId: input.brandId,
            status: input.harness === false ? 'skipped' : 'applied',
            source: input.harness === undefined ? 'default' : 'request',
            appliedPacks: [],
          }),
        ),
    };
    const promptBuilderService = {
      buildPrompt: vi.fn().mockResolvedValue({
        input: { prompt: 'built-prompt' },
        templateUsed: 'template',
        templateVersion: '1.0.0',
      }),
    };
    const klingAIService = {
      queueGenerateTextToVideo: vi.fn().mockResolvedValue('kling-gen'),
    };
    const replicateService = {
      generateTextToVideo: vi.fn().mockResolvedValue('replicate-gen'),
    };
    const falService = {
      submitQueuedMedia: vi
        .fn()
        .mockResolvedValue('fal-request:fal-ai/video:request-1'),
    };
    const higgsFieldService = {
      generateImageToVideo: vi.fn(),
      generateMotionTransfer: vi.fn(),
      waitForCompletion: vi.fn(),
    };
    const heyGenService = {
      submitModelVideo: vi.fn(),
    };
    const providerDispatchService = new VideoGenerationProviderDispatchService(
      new KlingAiVideoGenerationProviderAdapter(klingAIService as never),
      new FalVideoGenerationProviderAdapter(falService as never),
      new ReplicateVideoGenerationProviderAdapter(replicateService as never),
      new HiggsFieldVideoGenerationProviderAdapter(higgsFieldService as never),
      new HeyGenVideoGenerationProviderAdapter(heyGenService as never),
      new BeatApiVideoGenerationProviderAdapter({
        submitVideo: vi.fn(),
      } as never),
      new FliqVideoGenerationProviderAdapter({
        submitVideo: vi.fn(),
      } as never),
      new VoyagerVideoGenerationProviderAdapter({
        submitJob: vi.fn(),
      } as never),
    );
    const metadataService = { patch: vi.fn().mockResolvedValue(undefined) };
    const videosService = {
      findOne: vi.fn(),
      patch: vi.fn().mockResolvedValue(undefined),
    };
    const activitiesService = {
      record: vi.fn().mockResolvedValue({ id: { toString: () => 'act' } }),
    };
    const websocketService = {
      publishBackgroundTaskUpdate: vi.fn().mockResolvedValue(undefined),
    };
    const cacheService = {
      invalidateByTags: vi.fn().mockResolvedValue(0),
    };
    const failedGenerationService = {
      handleFailedVideoGeneration: vi.fn().mockResolvedValue(undefined),
    };
    const replicatePollQueueService = {
      schedule: vi.fn().mockResolvedValue('poll-job-1'),
    };
    const routerService = {
      getDefaultModel: vi.fn().mockResolvedValue(NON_BATCH_MODEL),
      selectModel: vi.fn(),
    };
    const bookmarksService = { addGeneratedIngredient: vi.fn() };
    const pollingService = {
      waitForMultipleIngredientsCompletion: vi.fn(),
    };
    // Registered-compiler models (MiniMax H3 / PrunaAI P-Video) resolve
    // reference/end-frame ids through this pair before dispatch. Default to a
    // resolvable image ingredient so existing reference-free tests are
    // unaffected; individual brief-compilation tests override these to
    // simulate an unresolvable reference. Tenant-isolation tests override
    // via mockTenantIngredients.
    const assetsService = {
      findOne: vi.fn().mockResolvedValue(null),
    };
    const ingredientsService = {
      prisma: {
        preset: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ config: { adPreset: AD_PRESETS[0] } }),
        },
      },
      findOne: vi
        .fn()
        .mockImplementation(
          ({ category, id }: { category: string; id: string }) =>
            Promise.resolve(
              category === IngredientCategory.IMAGE ? { id } : null,
            ),
        ),
    };
    const configService = {
      cdnUrl: REFERENCE_CDN,
      ingredientsEndpoint: REFERENCE_INGREDIENTS_ENDPOINT,
    };
    const filesClientService = {
      copyInS3: vi.fn().mockResolvedValue(undefined),
      getPresignedDownloadUrlForObjectKey: vi
        .fn()
        .mockResolvedValue('https://media.example/synthetic-voice.mp3'),
      getPresignedDownloadUrl: vi
        .fn()
        .mockImplementation((id: string) =>
          Promise.resolve(`https://s3.example.com/videos/${id}?signed=true`),
        ),
    };
    const loggerService = createMockLogger();
    const personas = personasServiceStub();
    const preparationService = new VideoGenerationPreparationService(
      new VideoReferenceUrlService(
        assetsService as never,
        configService as never,
        ingredientsService as never,
        loggerService as never,
      ),
      brandsService as never,
      configService as never,
      filesClientService as never,
      ingredientsService as never,
      loggerService,
      modelRegistrationService as never,
      testMediaTaskModel(),
      personas,
      promptBuilderService as never,
      promptsService as never,
      routerService as never,
      sharedService as never,
      enhancementService as never,
    );
    const creditsService = new VideoGenerationCreditsService(
      creditsUtilsService as never,
      modelsService as never,
      {
        isByokActiveForProvider: vi.fn().mockResolvedValue(false),
        resolveApiKey: vi.fn().mockResolvedValue(undefined),
      } as never,
      testModelCreditQuote(modelsService as never, 'replicate'),
    );
    const executionService = new VideoGenerationExecutionService(
      activitiesService as never,
      failedGenerationService as never,
      {
        bindOutput: vi.fn().mockResolvedValue(undefined),
        hasPool: vi.fn().mockReturnValue(false),
        releaseOutput: vi.fn().mockResolvedValue('no-hold'),
        releasePool: vi.fn().mockResolvedValue(undefined),
      } as never,
      loggerService,
      metadataService as never,
      providerDispatchService,
      new VideoGenerationPollSchedulerService(
        replicatePollQueueService as never,
        { schedule: vi.fn() } as never,
        { schedule: vi.fn() } as never,
        { schedule: vi.fn() } as never,
        loggerService,
      ),
      sharedService as never,
      videosService as never,
      websocketService as never,
      {
        processMediaForIngredient: vi.fn().mockResolvedValue(undefined),
      } as never,
      {
        open: vi.fn().mockResolvedValue(undefined),
        recordAccepted: vi.fn().mockResolvedValue(undefined),
      } as never,
      videoDispatchClaimsFixture() as never,
    );
    const completionService = new VideoGenerationCompletionService(
      bookmarksService as never,
      cacheService as never,
      pollingService as never,
      loggerService,
      videosService as never,
      {
        bindCancelOnAbort: vi.fn(),
      } as never,
    );
    const crun = {
      generate: vi.fn().mockResolvedValue({ data: { id: 'crun-video' } }),
    };
    const dispatchClaims = videoDispatchClaimsFixture();
    dispatchClaims.findReplay.mockImplementation(async () => {
      const existing = await videosService.findOne();
      return existing ? { ingredientIds: [existing.id] } : null;
    });
    const service = new VideoGenerationService(
      completionService,
      creditsService,
      executionService,
      preparationService,
      videosService as never,
      crun as never,
      dispatchClaims as never,
    );

    return {
      dispatchClaims,
      personas,
      crun,
      assetsService,
      brandsService,
      cacheService,
      creditsUtilsService,
      failedGenerationService,
      falService,
      filesClientService,
      ingredientsService,
      klingAIService,
      metadataService,
      modelRegistrationService,
      promptBuilderService,
      promptsService,
      replicateService,
      replicatePollQueueService,
      routerService,
      service,
      creditsService,
      sharedService,
      enhancementService,
      videosService,
    };
  };

  it('routes only explicit Crun video through quoted generation before incumbent preparation', async () => {
    const f = createService();
    const dto = {
      model: 'crun/kling/v2-5-turbo-pro',
      text: 'bird',
    } as CreateVideoDto;
    const user = buildUser();
    const request = buildRequest();
    await f.service.generateVideo(user, dto, request);
    expect(f.crun.generate).toHaveBeenCalledWith(user, dto, request);
    expect(f.sharedService.createMediaDocuments).not.toHaveBeenCalled();
    expect(f.promptBuilderService.buildPrompt).not.toHaveBeenCalled();
    await expect(
      f.service.generateVideo(user, dto, request, async () => undefined),
    ).rejects.toMatchObject({ response: { code: 'CRUN_INVALID_INPUT' } });
    expect(f.crun.generate).toHaveBeenCalledTimes(1);
    await expect(
      f.service.generateVideo(
        user,
        {
          ...dto,
          adPreset: {
            presetId: adPresetId(AD_PRESETS[0].key),
            params: {
              aspectRatio: '9:16',
              lensMm: 24,
              qualityLook: 'Phone selfie',
              dialogue: 'Synthetic',
              referenceRoles: [],
            },
          },
        },
        request,
      ),
    ).rejects.toMatchObject({ response: { code: 'UNSUPPORTED_MODEL' } });
    expect(f.crun.generate).toHaveBeenCalledTimes(1);
  });

  function mockTenantIngredients(
    ingredientsService: { findOne: ReturnType<typeof vi.fn> },
    rows: Array<{ id: string; isDeleted?: boolean; organizationId: string }>,
  ) {
    ingredientsService.findOne.mockImplementation(
      (query: {
        id?: string;
        isDeleted?: boolean;
        organizationId?: string;
      }) => {
        const row = rows.find((candidate) => candidate.id === query.id);
        if (!row) {
          return Promise.resolve(null);
        }
        if (
          query.organizationId !== undefined &&
          row.organizationId !== query.organizationId
        ) {
          return Promise.resolve(null);
        }
        if (query.isDeleted === false && row.isDeleted === true) {
          return Promise.resolve(null);
        }
        return Promise.resolve({ id: row.id });
      },
    );
  }

  const baseDto = (overrides: Partial<CreateVideoDto> = {}): CreateVideoDto =>
    ({
      height: 1080,
      model: NON_BATCH_MODEL,
      text: 'a sunset over the ocean',
      width: 1920,
      ...overrides,
    }) as CreateVideoDto;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([true, false])(
    'keeps sound and both frames in the logical Kling request with harness %s',
    async (harness) => {
      const { service, modelRegistrationService, falService } = createService();
      const model = 'fal/kling/v4.5-preview/text-to-video';
      modelRegistrationService.validateModelForOrg.mockResolvedValue({
        provider: ModelProvider.FAL,
        category: ModelCategory.VIDEO,
        endpoint: model.slice(4),
      });
      await service.generateVideo(
        buildUser(),
        baseDto({
          model,
          harness,
          duration: 10,
          resolution: '1080p',
          references: ['start'],
          endFrame: 'end',
          sounds: ['waves'],
          speech: 'Come aboard.',
        }),
        buildRequest(),
      );
      const [endpoint, input] = falService.submitQueuedMedia.mock.calls[0];
      expect(endpoint).toBe('kling/v4.5-preview/image-to-video');
      expect(input).toMatchObject({
        duration: 10,
        resolution: '1080p',
        start_image_url: expect.stringContaining('start'),
        end_image_url: expect.stringContaining('end'),
      });
      expect(input.prompt).toContain('waves');
      expect(input.prompt).toContain('Come aboard.');
    },
  );
  it('refuses silent Kling 4.5 on the logical model before admission', async () => {
    const { service, modelRegistrationService } = createService();
    const model = 'fal/kling/v4.5-preview/text-to-video';
    modelRegistrationService.validateModelForOrg.mockResolvedValue({
      category: ModelCategory.VIDEO,
      provider: ModelProvider.FAL,
      endpoint: model.slice(4),
    });
    await expect(
      service.generateVideo(
        buildUser(),
        baseDto({ model, isAudioEnabled: false }),
        buildRequest(),
      ),
    ).rejects.toThrow('always generates sound');
  });
  describe('registry video with native sound and no audio switch', () => {
    const model = 'kwaivgi/kling-v4.5-preview';
    function approvedVideo() {
      const fixture = createService();
      const row = {
        endpoint: model,
        provider: ModelProvider.REPLICATE,
        category: ModelCategory.VIDEO,
        hasSpeech: true,
        hasAudioToggle: false,
        providerInputSchema: inputSchema,
      };
      fixture.modelRegistrationService.validateModelForOrg.mockResolvedValue(
        row,
      );
      fixture.promptBuilderService.buildPrompt.mockImplementation(
        async (_, params) => ({
          input: buildGenericVideoPrompt(params, params.prompt),
        }),
      );
      return fixture;
    }

    it.each([
      { isAudioEnabled: false },
      { duration: 46 },
      { resolution: '720p' },
      { aspectRatio: '4:3' },
      { endFrame: 'end' },
    ])('refuses %j before holding credits', async (settings) => {
      const { service, creditsService, replicateService } = approvedVideo();
      const admission = vi.spyOn(creditsService, 'ensureDeferredCredits');
      await expect(
        service.generateVideo(
          buildUser(),
          baseDto({ model, ...settings }),
          buildRequest(),
        ),
      ).rejects.toMatchObject({ status: 400 });
      expect(admission).not.toHaveBeenCalled();
      expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
    });

    it('sends the selected frames and native sound direction with the harness off', async () => {
      const { service, replicateService } = approvedVideo();
      await service.generateVideo(
        buildUser(),
        baseDto({
          model,
          harness: false,
          references: ['start'],
          endFrame: 'end',
          duration: 10,
          resolution: '1080p',
          aspectRatio: '21:9',
          sounds: ['waves'],
          speech: 'Come aboard.',
        }),
        buildRequest(),
      );
      expect(replicateService.generateTextToVideo.mock.calls[0]?.[1]).toEqual({
        start_image: `${REFERENCE_INGREDIENTS_ENDPOINT}/images/start`,
        end_image: `${REFERENCE_INGREDIENTS_ENDPOINT}/images/end`,
        duration: 10,
        resolution: '1080p',
        aspect_ratio: '21:9',
        prompt: 'a sunset over the ocean\nSound: waves\nDialogue: Come aboard.',
      });
    });
  });

  it('compiles an ad preset before admission and sends exact dialogue with attached audio', async () => {
    const {
      service,
      ingredientsService,
      replicateService,
      enhancementService,
    } = createService();
    ingredientsService.findOne.mockImplementation(({ id }) =>
      Promise.resolve({
        id,
        s3Key: `stored/${id}`,
        metadata: { duration: 6.2 },
      }),
    );
    const dialogue = 'SYNTHETIC dialogue.\nKeep "every" word!';
    await service.generateVideo(
      buildUser(),
      baseDto({
        text: undefined,
        model: COMPILED_MODEL_MINIMAX,
        references: ['person', 'location'],
        videoReferences: ['driver'],
        audioReferences: ['voice'],
        adPreset: {
          presetId: adPresetId(AD_PRESETS[0].key),
          params: {
            aspectRatio: '9:16',
            lensMm: 24,
            qualityLook: 'Phone selfie',
            dialogue,
            referenceRoles: [
              { token: '@Image1', role: 'person' },
              { token: '@Image2', role: 'location' },
              { token: '@Video1', role: 'facial_driver' },
              { token: '@Audio1', role: 'voiceover' },
            ],
          },
        },
      }),
      buildRequest(),
    );
    const dispatch = replicateService.generateTextToVideo.mock.calls[0][1];
    expect(dispatch.duration).toBe(7);
    expect(dispatch.prompt.split(dialogue)).toHaveLength(2);
    expect(dispatch.prompt).toContain('no unchanged-audio guarantee');
    expect(dispatch.reference_audio_urls).toEqual([
      'https://media.example/synthetic-voice.mp3',
    ]);
    expect(dispatch.reference_video_urls).toEqual([
      'https://s3.example.com/videos/driver?signed=true',
    ]);
    expect(dispatch.reference_image_urls).toEqual([
      `${REFERENCE_INGREDIENTS_ENDPOINT}/images/person`,
      `${REFERENCE_INGREDIENTS_ENDPOINT}/images/location`,
    ]);
    expect(dispatch).not.toHaveProperty('first_frame_image');
    expect(dispatch).not.toHaveProperty('last_frame_image');
    expect(dispatch).not.toHaveProperty('generate_audio');
    expect(enhancementService.enhance).toHaveBeenCalledWith(
      expect.objectContaining({ harness: false, brandMode: 'raw' }),
    );
  });

  describe('source-video edit', () => {
    const KLING_FLASH = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH;
    const sourceRow = {
      brandId: RESOLVED_BRAND,
      category: IngredientCategory.VIDEO,
      id: 'source',
      isDeleted: false,
      metadata: {
        duration: 5,
        extension: MetadataExtension.MP4,
        height: 1280,
        size: 1_000_000,
        width: 720,
      },
      organizationId: ORG,
      s3Key: 'video/source',
      status: IngredientStatus.GENERATED,
    };

    it('refuses an edit on a model without the Kling edit contract before any output exists', async () => {
      const { service, replicateService, sharedService } = createService();
      await expect(
        service.generateVideo(
          buildUser(),
          baseDto({ model: COMPILED_MODEL_MINIMAX, sourceVideoId: 'source' }),
          buildRequest(),
        ),
      ).rejects.toThrow('Source-video editing requires a supported edit model');
      expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
      expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
    });

    it('takes length and size from the owned clip and bills its seconds next to the output', async () => {
      const {
        creditsService,
        ingredientsService,
        modelRegistrationService,
        replicateService,
        service,
      } = createService();
      modelRegistrationService.validateModelForOrg.mockResolvedValue({
        endpoint: KLING_FLASH,
        provider: ModelProvider.REPLICATE,
      });
      ingredientsService.findOne.mockResolvedValue(sourceRow);
      const ensureDeferredCredits = vi.spyOn(
        creditsService,
        'ensureDeferredCredits',
      );

      await service.generateVideo(
        buildUser(),
        baseDto({
          duration: 12,
          model: KLING_FLASH,
          sourceVideoId: 'source',
        }),
        buildRequest(),
      );

      expect(ensureDeferredCredits.mock.calls[0]?.[0]).toMatchObject({
        duration: 5,
        height: 1280,
        referenceUse: 'identity',
        width: 720,
      });
      expect(ensureDeferredCredits.mock.calls[0]?.[5]).toEqual({
        inputDuration: 5,
      });
      expect(replicateService.generateTextToVideo).toHaveBeenCalledTimes(1);
    });
  });

  it('blocks invalid ad dialogue before output creation or provider submission', async () => {
    const { service, ingredientsService, replicateService, sharedService } =
      createService();
    ingredientsService.findOne.mockResolvedValue({ metadata: { duration: 5 } });
    await expect(
      service.generateVideo(
        buildUser(),
        baseDto({
          model: COMPILED_MODEL_MINIMAX,
          references: ['person'],
          audioReferences: ['voice'],
          adPreset: {
            presetId: adPresetId(AD_PRESETS[0].key),
            params: {
              aspectRatio: '9:16',
              lensMm: 24,
              qualityLook: 'Phone selfie',
              dialogue: '',
              referenceRoles: [
                { token: '@Image1', role: 'person' },
                { token: '@Audio1', role: 'voiceover' },
              ],
            },
          },
        }),
        buildRequest(),
      ),
    ).rejects.toMatchObject({ response: { code: 'MISSING_DIALOGUE' } });
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
  });

  it('stores why Auto chose the model, and nothing when the request named it', async () => {
    const { routerService, service, sharedService } = createService();
    const autoModel = { prioritize: 'balanced', reasons: ['past_results'] };
    routerService.selectModel.mockResolvedValue({
      autoModel,
      reason: 'better recent results',
      selectedModel: NON_BATCH_MODEL,
    });

    await service.generateVideo(
      buildUser(),
      baseDto({ autoSelectModel: true, model: undefined }),
      buildRequest(),
    );
    await service.generateVideo(
      buildUser(),
      baseDto({ model: NON_BATCH_MODEL }),
      buildRequest(),
    );

    const receipts = sharedService.createMediaDocuments.mock.calls.map(
      ([, input]) => input.generationHarness,
    );
    expect(receipts.map((receipt) => receipt.autoModel)).toEqual([
      autoModel,
      undefined,
    ]);
  });

  it('holds and generates at the resolution Auto chose', async () => {
    const {
      creditsService,
      modelRegistrationService,
      replicateService,
      routerService,
      service,
    } = createService();
    const model = MODEL_KEYS.REPLICATE_ALIBABA_WAN_3;
    modelRegistrationService.validateModelForOrg.mockResolvedValue({
      endpoint: model,
      provider: ModelProvider.REPLICATE,
    });
    routerService.selectModel.mockResolvedValue({
      reason: 'best match',
      resolution: '720p',
      selectedModel: model,
    });
    const ensureDeferredCredits = vi.spyOn(
      creditsService,
      'ensureDeferredCredits',
    );

    await service.generateVideo(
      buildUser(),
      baseDto({ autoSelectModel: true, duration: 30, model: undefined }),
      buildRequest(),
    );

    expect(ensureDeferredCredits.mock.calls[0]?.[0]).toMatchObject({
      duration: 30,
      resolution: '720p',
    });
    expect(
      JSON.stringify(replicateService.generateTextToVideo.mock.calls[0]),
    ).toContain('"resolution":"720p"');
  });

  it.each([
    ['a first picture', { references: ['frame'] }],
    ['a named resolution', { resolution: '768p' }],
  ])('lets Auto pick a model that fits %s', async (_label, asked) => {
    const { ingredientsService, routerService, service, sharedService } =
      createService();
    mockTenantIngredients(ingredientsService, [
      { id: 'frame', organizationId: ORG },
    ]);
    routerService.selectModel.mockImplementation(
      async (input: { hasImageInput?: boolean; resolution?: string }) => ({
        reason: 'best match',
        selectedModel:
          input.hasImageInput || input.resolution === '768p'
            ? COMPILED_MODEL_MINIMAX
            : NON_BATCH_MODEL,
      }),
    );

    for (const settings of [asked, {}]) {
      await service.generateVideo(
        buildUser(),
        baseDto({ autoSelectModel: true, model: undefined, ...settings }),
        buildRequest(),
      );
    }

    expect(
      sharedService.createMediaDocuments.mock.calls.map(
        ([, input]) => input.model,
      ),
    ).toEqual([COMPILED_MODEL_MINIMAX, NON_BATCH_MODEL]);
  });

  it('enhances once and stores the exact prompt sent to the video provider', async () => {
    const { service, enhancementService, klingAIService, sharedService } =
      createService();
    enhancementService.enhance.mockResolvedValue({
      originalPrompt: 'A bicycle',
      enhancedPrompt: 'Track a red bicycle at dusk',
      brandId: RESOLVED_BRAND,
      status: 'applied',
      source: 'brand',
      appliedPacks: [],
    });
    await service.generateVideo(
      buildUser(),
      baseDto({ text: 'A bicycle' }),
      buildRequest(),
    );
    expect(enhancementService.enhance).toHaveBeenCalledTimes(1);
    const providerPrompt =
      klingAIService.queueGenerateTextToVideo.mock.calls[0][0];
    expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        generationPrompt: providerPrompt,
        generationHarness: expect.objectContaining({
          originalPrompt: 'A bicycle',
          enhancedPrompt: providerPrompt,
          status: 'applied',
        }),
      }),
    );
  });

  it('preserves caller bytes through video compilation when disabled', async () => {
    const { service, klingAIService, sharedService } = createService();
    const prompt = '  Track THIS bicycle.\n';
    await service.generateVideo(
      buildUser(),
      baseDto({ text: prompt, harness: false, style: 'cinematic' }),
      buildRequest(),
    );
    expect(klingAIService.queueGenerateTextToVideo.mock.calls[0][0]).toBe(
      prompt,
    );
    expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        generationHarness: expect.objectContaining({
          originalPrompt: prompt,
          enhancedPrompt: prompt,
          status: 'skipped',
          appliedPacks: [],
        }),
        generationSource: 'generation-brief-exemption:raw_prompt_requested',
        providerData: expect.objectContaining({
          status: 'exempted',
          reason: 'raw_prompt_requested',
        }),
      }),
    );
  });

  it('forwards the explicit raw opt-out to enhancement', async () => {
    const { service, enhancementService, klingAIService } = createService();
    await service.generateVideo(
      buildUser(),
      baseDto({ text: 'A bicycle', brandMode: 'raw' }),
      buildRequest(),
    );
    expect(enhancementService.enhance).toHaveBeenCalledWith(
      expect.objectContaining({ brandMode: 'raw', prompt: 'A bicycle' }),
    );
    expect(klingAIService.queueGenerateTextToVideo).toHaveBeenCalled();
  });

  it('returns the accepted source-action asset without dispatching the provider again', async () => {
    const {
      klingAIService,
      service,
      sharedService,
      videosService,
      enhancementService,
    } = createService();
    videosService.findOne.mockResolvedValue({
      id: 'video-accepted',
      metadata: { externalId: 'provider-job-1' },
      status: IngredientStatus.PROCESSING,
    });

    const response = await service.generateVideo(
      buildUser(),
      baseDto({
        sourceActionId: 'generation-card-1',
        waitForCompletion: false,
      }),
      buildRequest(),
    );

    expect(response).toMatchObject({ data: { id: 'video-accepted' } });
    expect(enhancementService.enhance).not.toHaveBeenCalled();
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    expect(klingAIService.queueGenerateTextToVideo).not.toHaveBeenCalled();
  });

  it('refuses an aged source action without provider acceptance without creating another billable job', async () => {
    const { klingAIService, service, sharedService, videosService } =
      createService();
    videosService.findOne.mockResolvedValue({
      createdAt: new Date(Date.now() - 10 * 60 * 1000),
      id: 'video-orphaned',
      metadata: { externalId: null },
      status: IngredientStatus.PROCESSING,
    });

    await expect(
      service.generateVideo(
        buildUser(),
        baseDto({
          sourceActionId: 'generation-card-orphaned',
          waitForCompletion: false,
        }),
        buildRequest(),
      ),
    ).rejects.toMatchObject({
      response: { code: 'VIDEO_SUBMISSION_UNRESOLVED' },
    });
    expect(videosService.patch).not.toHaveBeenCalled();
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    expect(klingAIService.queueGenerateTextToVideo).not.toHaveBeenCalled();
  });

  it.each([
    { status: IngredientStatus.FAILED, isDeleted: false },
    { status: IngredientStatus.PROCESSING, isDeleted: true },
  ])(
    'refuses an unresolved source action after its placeholder changes: %j',
    async (asset) => {
      const { service, sharedService, klingAIService, videosService } =
        createService();
      videosService.findOne.mockResolvedValue({
        ...asset,
        id: 'video-uncertain',
        createdAt: new Date(Date.now() - 10 * 60 * 1000),
        metadata: { externalId: null },
        isGenerationFailureConfirmed: false,
      });
      await expect(
        service.generateVideo(
          buildUser(),
          baseDto({
            sourceActionId: 'generation-card-uncertain',
            waitForCompletion: false,
          }),
          buildRequest(),
        ),
      ).rejects.toMatchObject({
        response: { code: 'VIDEO_SUBMISSION_UNRESOLVED' },
      });
      expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
      expect(klingAIService.queueGenerateTextToVideo).not.toHaveBeenCalled();
    },
  );

  it('preserves the winning admission when a concurrent request loses its dispatch claim', async () => {
    const { service, dispatchClaims, sharedService, klingAIService } =
      createService();
    dispatchClaims.claim.mockResolvedValue(false);
    const request = buildRequest({
      creditsConfig: {
        reservationId: 'winning-hold',
        settlement: 'completion',
      },
    });
    await expect(
      service.generateVideo(
        buildUser(),
        baseDto({
          sourceActionId: 'concurrent-card',
          waitForCompletion: false,
        }),
        request,
      ),
    ).rejects.toMatchObject({
      response: { code: 'VIDEO_SUBMISSION_UNRESOLVED' },
    });
    expect(request).toMatchObject({
      creditsConfig: {
        reservationId: 'winning-hold',
        isPoolReleaseDeferred: true,
      },
    });
    expect(sharedService.createMediaDocuments).toHaveBeenCalled();
    expect(klingAIService.queueGenerateTextToVideo).not.toHaveBeenCalled();
  });

  it('keeps a fresh unresolved source-action credit hold open without claiming provider acceptance', async () => {
    const { klingAIService, service, sharedService, videosService } =
      createService();
    videosService.findOne.mockResolvedValue({
      createdAt: new Date(),
      id: 'video-in-flight',
      metadata: { externalId: null },
      status: IngredientStatus.PROCESSING,
    });
    const request = buildRequest({
      creditsConfig: {
        deferred: true,
        reservationId: 'hold-in-flight',
        settlement: 'completion',
      },
    });

    await expect(
      service.generateVideo(
        buildUser(),
        baseDto({
          sourceActionId: 'generation-card-in-flight',
          waitForCompletion: false,
        }),
        request,
      ),
    ).rejects.toMatchObject({
      response: { code: 'VIDEO_SUBMISSION_UNRESOLVED' },
    });
    expect(
      (
        request as unknown as {
          creditsConfig?: { isPoolReleaseDeferred?: boolean };
        }
      ).creditsConfig?.isPoolReleaseDeferred,
    ).toBe(true);
    expect(videosService.patch).not.toHaveBeenCalled();
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    expect(klingAIService.queueGenerateTextToVideo).not.toHaveBeenCalled();
  });

  it('awaits durable placeholder linkage before provider dispatch', async () => {
    const { klingAIService, service, sharedService } = createService();
    const order: string[] = [];
    sharedService.createMediaDocuments.mockImplementation(async () => {
      order.push('placeholder');
      return {
        ingredientData: { id: 'ing-linked' },
        metadataData: { id: 'meta-linked' },
      };
    });
    klingAIService.queueGenerateTextToVideo.mockImplementation(async () => {
      order.push('provider');
      return 'kling-gen';
    });

    await service.generateVideo(
      buildUser(),
      baseDto(),
      buildRequest(),
      async (ingredientId) => {
        order.push(`linked:${ingredientId}`);
      },
    );

    expect(order.slice(0, 3)).toEqual([
      'placeholder',
      'linked:ing-linked',
      'provider',
    ]);
  });

  it('fails the placeholder and skips provider dispatch when linkage rejects', async () => {
    const { failedGenerationService, klingAIService, service } =
      createService();

    await expect(
      service.generateVideo(
        buildUser(),
        baseDto(),
        buildRequest(),
        async () => {
          throw new Error('run linkage failed');
        },
      ),
    ).rejects.toMatchObject({
      cause: { message: 'run linkage failed' },
      persistedVideoIngredientIds: ['ing-0'],
    });

    expect(
      failedGenerationService.handleFailedVideoGeneration,
    ).toHaveBeenCalled();
    expect(klingAIService.queueGenerateTextToVideo).not.toHaveBeenCalled();
  });

  // Finding 1 — org model validation must run even without request context.
  describe('model org validation (finding 1)', () => {
    it('validates the resolved model against the token org when request context is absent', async () => {
      const { service, modelRegistrationService } = createService();

      await service.generateVideo(buildUser(), baseDto(), buildRequest());

      expect(modelRegistrationService.validateModelForOrg).toHaveBeenCalledWith(
        NON_BATCH_MODEL,
        ORG,
      );
    });

    it('skips validation for single-tenant deployments without an organization', async () => {
      const { service, modelRegistrationService } = createService();

      await service.generateVideo(buildUser(''), baseDto(), buildRequest());

      expect(
        modelRegistrationService.validateModelForOrg,
      ).not.toHaveBeenCalled();
    });

    it('refuses a registered model of another category before anything is created', async () => {
      const {
        service,
        modelRegistrationService,
        replicateService,
        sharedService,
      } = createService();
      modelRegistrationService.validateModelForOrg.mockResolvedValue({
        category: ModelCategory.IMAGE,
        endpoint: NON_BATCH_MODEL,
        provider: ModelProvider.REPLICATE,
      });

      await expect(
        service.generateVideo(buildUser(), baseDto(), buildRequest()),
      ).rejects.toMatchObject({ status: 400 });
      expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
      expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
    });

    it('dispatches a Fal partner selection key to its exact registered endpoint', async () => {
      const {
        service,
        falService,
        modelRegistrationService,
        replicateService,
      } = createService();
      modelRegistrationService.validateModelForOrg.mockResolvedValue({
        endpoint: FAL_ENDPOINT,
        provider: ModelProvider.FAL,
      });

      await service.generateVideo(
        buildUser(),
        baseDto({ model: FAL_SELECTION_KEY }),
        buildRequest(),
      );

      expect(falService.submitQueuedMedia).toHaveBeenCalledWith(
        FAL_ENDPOINT,
        expect.any(Object),
        undefined,
        expect.any(Function),
      );
      expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
    });
  });

  // Finding 2 — prompt lookup is org-scoped and fails closed.
  describe('saved-prompt lookup (finding 2)', () => {
    it('scopes the prompt lookup to the caller organization', async () => {
      const { service, promptsService } = createService();
      promptsService.findOne.mockResolvedValue({
        id: 'prompt-id',
        original: 'stored prompt',
      });

      await service.generateVideo(
        buildUser(),
        baseDto({ promptId }),
        buildRequest(),
      );

      expect(promptsService.findOne).toHaveBeenCalledWith({
        id: promptId,
        organizationId: ORG,
      });
    });

    it('throws 404 and does not dispatch when the referenced prompt is missing', async () => {
      const { service, promptsService, klingAIService } = createService();
      promptsService.findOne.mockResolvedValue(null);

      const error = await service
        .generateVideo(
          buildUser(),
          baseDto({ promptId: missingPromptId }),
          buildRequest(),
        )
        .catch((e) => e);

      expect(error).toBeInstanceOf(HttpException);
      expect(error.getStatus()).toBe(HttpStatus.NOT_FOUND);
      expect(klingAIService.queueGenerateTextToVideo).not.toHaveBeenCalled();
    });

    it('omits the org filter for single-tenant deployments', async () => {
      const { service, promptsService } = createService();
      promptsService.findOne.mockResolvedValue({
        id: 'prompt-id',
        original: 'stored prompt',
      });

      await service.generateVideo(
        buildUser(''),
        baseDto({ promptId }),
        buildRequest(),
      );

      expect(promptsService.findOne).toHaveBeenCalledWith({
        id: promptId,
      });
    });
  });

  // Finding 3 — persist the prompt against the resolved brand.
  describe('character admission (#6040)', () => {
    it('refuses a character the brand lost before any output, prompt or dispatch exists', async () => {
      const { personas, promptsService, sharedService, service } =
        createService();
      vi.mocked(personas.resolveCharacterReferences).mockRejectedValueOnce(
        new NotFoundException('Reference image'),
      );

      await expect(
        service.generateVideo(
          buildUser(),
          baseDto({ endFrame: 'frame-2', references: ['avatar-1'] }),
          buildRequest(),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(personas.resolveCharacterReferences).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId: RESOLVED_BRAND,
          ingredientIds: ['avatar-1', 'frame-2'],
          path: 'video',
        }),
      );
      expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
      expect(promptsService.create).not.toHaveBeenCalled();
    });

    it('checks the brand grant of an edit source before any output or dispatch exists', async () => {
      const { personas, sharedService, service } = createService();
      vi.mocked(personas.resolveCharacterReferences).mockRejectedValueOnce(
        new NotFoundException('Reference image'),
      );

      await expect(
        service.generateVideo(
          buildUser(),
          baseDto({
            model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
            sourceVideoId: 'source',
          }),
          buildRequest(),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(personas.resolveCharacterReferences).toHaveBeenCalledWith(
        expect.objectContaining({ ingredientIds: ['source'], path: 'video' }),
      );
      expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    });

    it('reads a granted character reference from its owning organization and bills the caller (#6037)', async () => {
      const { ingredientsService, personas, sharedService, service } =
        createService();
      vi.mocked(personas.resolveCharacterReferences).mockResolvedValueOnce({
        availableAvatarIds: new Set(['avatar-g']),
        grantedAvatarOwners: new Map([['avatar-g', 'org-owner']]),
        personaId: 'persona-g',
        personaIdByAssetId: new Map(),
      });
      const user = buildUser();

      await service.generateVideo(
        user,
        baseDto({ references: ['avatar-g'] }),
        buildRequest(),
      );

      const lookups = ingredientsService.findOne.mock.calls.map(
        ([query]) => query as { id?: string; organizationId?: string },
      );
      expect(
        lookups.find((query) => query.id === 'avatar-g')?.organizationId,
      ).toBe('org-owner');
      // The output is created for the generating organization and linked.
      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: user.organizationId }),
        expect.objectContaining({ personaId: 'persona-g' }),
      );
    });

    it('records the admitted character on the output', async () => {
      const { personas, sharedService, service } = createService();
      vi.mocked(personas.resolveCharacterReferences).mockResolvedValueOnce({
        availableAvatarIds: new Set(['avatar-1']),
        grantedAvatarOwners: new Map(),
        personaId: 'persona-1',
        personaIdByAssetId: new Map(),
      });

      await service.generateVideo(
        buildUser(),
        baseDto({ references: ['avatar-1'] }),
        buildRequest(),
      );

      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ personaId: 'persona-1' }),
      );
    });
  });

  it('persists the prompt against the resolved brand id (finding 3)', async () => {
    const { service, promptsService } = createService();

    await service.generateVideo(
      buildUser(),
      baseDto({ brandId: 'brand-from-token' }),
      buildRequest(),
    );

    expect(promptsService.create).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: RESOLVED_BRAND }),
    );
  });

  it('stores the structured slots and the text the model was sent on the prompt', async () => {
    const { service, promptsService } = createService();

    await service.generateVideo(
      buildUser(),
      baseDto({
        action: 'walking through rain',
        cameraMovement: 'slow push in',
        lighting: 'neon glow',
        subject: 'a courier',
      }),
      buildRequest(),
    );

    expect(promptsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'walking through rain',
        cameraMovement: 'slow push in',
        lighting: 'neon glow',
        renderTarget: 'prose',
        renderedPrompt: expect.any(String),
        subject: 'a courier',
      }),
    );
  });

  // Finding 4 — a single credit calculation feeds authorization and deduction.
  describe('credit accounting (finding 4)', () => {
    it('never deducts directly — deduction is owned by CreditsInterceptor', async () => {
      const { service, creditsUtilsService } = createService();

      await service.generateVideo(buildUser(), baseDto(), buildRequest());

      expect(
        creditsUtilsService.deductCreditsFromOrganization,
      ).not.toHaveBeenCalled();
    });

    it.each([
      {
        model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO,
        outputs: 2,
        resolution: 'pro',
      },
      { model: BATCH_MODEL, outputs: 3, resolution: 'standard' },
    ])(
      'blocks a selected variant without reviewed pricing before provider execution',
      async (selection) => {
        const { service, creditsUtilsService, replicateService } =
          createService();
        await expect(
          service.generateVideo(
            buildUser(),
            baseDto(selection),
            buildRequest({ creditsConfig: { deferred: true } }),
          ),
        ).rejects.toMatchObject({ response: { code: 'PRICING_UNAVAILABLE' } });
        expect(
          creditsUtilsService.checkOrganizationCreditsAvailable,
        ).not.toHaveBeenCalled();
        expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
      },
    );

    it('throws 502 and cleans up when the first output never starts (no charge)', async () => {
      const { service, klingAIService, failedGenerationService, cacheService } =
        createService();
      klingAIService.queueGenerateTextToVideo.mockResolvedValue(
        null as unknown as string,
      );

      const error = await service
        .generateVideo(buildUser(), baseDto(), buildRequest())
        .catch((e) => e);

      expect(error).toBeInstanceOf(HttpException);
      expect(error.getStatus()).toBe(HttpStatus.BAD_GATEWAY);
      // The single placeholder is torn down and the success-only cache bust
      // (which the CreditsInterceptor keys deduction off) is never reached.
      expect(
        failedGenerationService.handleFailedVideoGeneration,
      ).toHaveBeenCalled();
      expect(cacheService.invalidateByTags).not.toHaveBeenCalled();
    });
  });

  it('persists the selected provider before the external generation call', async () => {
    const { service, klingAIService, metadataService } = createService();
    klingAIService.queueGenerateTextToVideo.mockImplementation(async () => {
      expect(metadataService.patch).toHaveBeenCalledWith(
        'meta-0',
        expect.objectContaining({ externalProvider: 'klingai' }),
      );
      return 'kling-job';
    });

    await service.generateVideo(buildUser(), baseDto(), buildRequest());
  });

  // Finding 5 — every batch placeholder gets its own indexed external id.
  it('patches an indexed external id onto every batch placeholder (finding 5)', async () => {
    const {
      service,
      replicateService,
      replicatePollQueueService,
      metadataService,
    } = createService();
    replicateService.generateTextToVideo.mockResolvedValue('gen');

    await service.generateVideo(
      buildUser(),
      baseDto({ model: BATCH_MODEL, outputs: 3 }),
      buildRequest(),
    );

    const externalIds = metadataService.patch.mock.calls.map(
      ([, entity]) => (entity as { externalId?: string }).externalId,
    );
    expect(externalIds).toContain('gen_0');
    expect(externalIds).toContain('gen_1');
    expect(externalIds).toContain('gen_2');
    expect(replicatePollQueueService.schedule).toHaveBeenCalledTimes(3);
    expect(replicatePollQueueService.schedule).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        externalId: 'gen',
        ingredientId: 'ing-0',
        outputIndex: 0,
      }),
    );
  });

  // Finding 6 — non-batch outputs are tracked before the call and fail on null.
  describe('non-batch multi-output (finding 6)', () => {
    it('tracks the placeholder before dispatch and cleans it up when the id is null', async () => {
      const { service, klingAIService, failedGenerationService } =
        createService();
      klingAIService.queueGenerateTextToVideo
        .mockResolvedValueOnce('kling-gen-0')
        .mockResolvedValueOnce(null);

      const error = await service
        .generateVideo(buildUser(), baseDto({ outputs: 2 }), buildRequest())
        .catch((e) => e);

      expect(error).toBeInstanceOf(HttpException);
      expect(error.getStatus()).toBe(HttpStatus.BAD_GATEWAY);

      const cleanedIds =
        failedGenerationService.handleFailedVideoGeneration.mock.calls.map(
          (call) => call[1],
        );
      // Preserve the accepted primary; only the unaccepted output fails.
      expect(cleanedIds).not.toContain('ing-0');
      expect(cleanedIds).toContain('ing-1');
    });

    it('persists the real external id for additional non-batch outputs', async () => {
      const { service, klingAIService, metadataService } = createService();
      klingAIService.queueGenerateTextToVideo
        .mockResolvedValueOnce('kling-gen-0')
        .mockResolvedValueOnce('kling-gen-1');

      await service.generateVideo(
        buildUser(),
        baseDto({ outputs: 2 }),
        buildRequest(),
      );

      const externalIds = metadataService.patch.mock.calls.map(
        ([, entity]) => (entity as { externalId?: string }).externalId,
      );
      expect(externalIds).toContain('kling-gen-1');
      expect(externalIds).not.toContain('');
    });

    it('preserves every reference role on additional output lineage', async () => {
      const { ingredientsService, service, sharedService } = createService();
      ingredientsService.findOne.mockImplementation(
        ({ category, id }: { category: string; id: string }) =>
          Promise.resolve(
            category === IngredientCategory.IMAGE || id === 'video-reference-1'
              ? {
                  id,
                  ...(id === 'video-reference-1'
                    ? { metadata: { duration: 5 } }
                    : {}),
                }
              : null,
          ),
      );

      await service.generateVideo(
        buildUser(),
        baseDto({
          endFrame: 'end-frame-1',
          model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO,
          outputs: 2,
          references: ['start-frame-1'],
          videoReferences: ['video-reference-1'],
        }),
        buildRequest(),
      );

      expect(sharedService.createMediaDocuments).toHaveBeenCalledTimes(2);
      for (const [, payload] of sharedService.createMediaDocuments.mock.calls) {
        expect(payload.origin).toBe(IngredientOrigin.GENERATED);
        expect(payload.sourceIds).toEqual([
          'start-frame-1',
          'end-frame-1',
          'video-reference-1',
        ]);
      }
    });
  });

  // Finding 7 — bust the shared video cache tag after the write.
  it('invalidates the video cache tag (finding 7)', async () => {
    const { service, cacheService } = createService();

    await service.generateVideo(buildUser(), baseDto(), buildRequest());

    expect(cacheService.invalidateByTags).toHaveBeenCalledWith(['videos']);
  });

  // #3468 — model-aware video briefs: assemble + compile a canonical brief
  // for registered model families before provider dispatch, and persist a
  // redacted evidence/generation-source pair alongside every document.
  describe('video brief compilation (#3468)', () => {
    it('dispatches image/video/audio together from scoped stored ingredients', async () => {
      const {
        creditsService,
        service,
        ingredientsService,
        replicateService,
        sharedService,
      } = createService();
      const ensureDeferredCredits = vi.spyOn(
        creditsService,
        'ensureDeferredCredits',
      );
      ingredientsService.findOne.mockImplementation(
        ({ id }: Pick<IIngredient, 'id'>) =>
          Promise.resolve({
            id,
            s3Key: `stored/${id}`,
            metadata: { duration: 5 },
          }),
      );
      await service.generateVideo(
        buildUser(),
        baseDto({
          model: COMPILED_MODEL_MINIMAX,
          references: ['frame', 'person'],
          videoReferences: ['driver'],
          audioReferences: ['voice'],
        }),
        buildRequest(),
      );
      expect(replicateService.generateTextToVideo).toHaveBeenCalledWith(
        COMPILED_MODEL_MINIMAX,
        expect.objectContaining({
          reference_audio_urls: ['https://media.example/synthetic-voice.mp3'],
          reference_video_urls: [
            'https://s3.example.com/videos/driver?signed=true',
          ],
          // The provider rejects a first frame next to audio (E006), so the
          // frame rides as a reference image.
          reference_image_urls: [
            expect.stringContaining('frame'),
            expect.stringContaining('person'),
          ],
        }),
        undefined,
        expect.any(Function),
      );
      expect(ingredientsService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'voice',
          organizationId: ORG,
          isDeleted: false,
        }),
        expect.any(Array),
      );
      expect(
        sharedService.createMediaDocuments.mock.calls[0][1].sourceIds,
      ).toContain('voice');
      // The stored duration of the one reference video (5 s) is what the quote
      // bills next to the output seconds.
      expect(ensureDeferredCredits.mock.calls[0]?.[5]).toEqual({
        inputDuration: 5,
      });
    });
    it('rejects unsupported audio before creating outputs or dispatching', async () => {
      const { service, sharedService, replicateService } = createService();
      await expect(
        service.generateVideo(
          buildUser(),
          baseDto({
            model: COMPILED_MODEL_PRUNAAI,
            audioReferences: ['voice'],
          }),
          buildRequest(),
        ),
      ).rejects.toThrow('does not support audio references');
      expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
      expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
    });
    it('rejects missing or foreign audio without dispatch', async () => {
      const {
        service,
        ingredientsService,
        replicateService,
        sharedService,
        enhancementService,
      } = createService();
      ingredientsService.findOne.mockImplementation(
        ({ id }: Pick<IIngredient, 'id'>) =>
          Promise.resolve(id === 'voice' ? null : { id }),
      );
      await expect(
        service.generateVideo(
          buildUser(),
          baseDto({
            model: COMPILED_MODEL_MINIMAX,
            references: ['frame'],
            audioReferences: ['voice'],
          }),
          buildRequest(),
        ),
      ).rejects.toThrow('known duration from this organization');
      expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
      expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
      expect(enhancementService.enhance).not.toHaveBeenCalled();
    });
    it('compiles a brief for a registered model family and persists redacted evidence', async () => {
      const { service, sharedService } = createService();

      await service.generateVideo(
        buildUser(),
        baseDto({ model: COMPILED_MODEL_MINIMAX }),
        buildRequest(),
      );

      const [, payload] = sharedService.createMediaDocuments.mock.calls[0];
      expect(payload.generationSource).toBe(buildMinimaxH3GenerationSource());
      expect(payload.providerData).toMatchObject({
        compilerId: 'minimax-h3-compiler',
        mediaKind: 'video',
        modelKey: COMPILED_MODEL_MINIMAX,
        profileId: 'minimax-h3-capability',
        status: 'compiled',
      });
      expect(payload.providerData).not.toHaveProperty('prompt');
      expect(payload.providerData).not.toHaveProperty('dispatch');
      expect(JSON.stringify(payload.providerData)).not.toMatch(/https?:\/\//);
    });

    it('compiles a brief for the PrunaAI P-Video family with its own evidence shape', async () => {
      const { service, sharedService } = createService();

      await service.generateVideo(
        buildUser(),
        baseDto({ model: COMPILED_MODEL_PRUNAAI }),
        buildRequest(),
      );

      const [, payload] = sharedService.createMediaDocuments.mock.calls[0];
      expect(payload.generationSource).toBe(
        buildPrunaaiPVideoGenerationSource(),
      );
      expect(payload.providerData).toMatchObject({
        compilerId: 'prunaai-p-video-compiler',
        mediaKind: 'video',
        modelKey: COMPILED_MODEL_PRUNAAI,
        profileId: 'prunaai-p-video-capability',
        status: 'compiled',
        surface: 'studio',
      });
    });

    it('bypasses brief compilation for a model without a registered compiler', async () => {
      const { service, sharedService } = createService();

      await service.generateVideo(
        buildUser(),
        baseDto({ model: 'unknown-provider/unknown-video' }),
        buildRequest(),
      );

      const [, payload] = sharedService.createMediaDocuments.mock.calls[0];
      expect(payload.generationSource).toBe(
        'generation-brief-exemption:unregistered_model',
      );
      expect(payload.providerData).toMatchObject({
        compilerId: null,
        profileId: null,
        reason: 'unregistered_model',
        status: 'exempted',
        surface: 'studio',
      });
    });

    it('resolves first-frame and last-frame references into the compiled provider dispatch', async () => {
      const { service, replicateService } = createService();

      await service.generateVideo(
        buildUser(),
        baseDto({
          endFrame: 'ref-end',
          model: COMPILED_MODEL_MINIMAX,
          references: ['ref-first'],
        }),
        buildRequest(),
      );

      expect(replicateService.generateTextToVideo).toHaveBeenCalledWith(
        COMPILED_MODEL_MINIMAX,
        expect.objectContaining({
          first_frame_image: `${REFERENCE_INGREDIENTS_ENDPOINT}/images/ref-first`,
          last_frame_image: `${REFERENCE_INGREDIENTS_ENDPOINT}/images/ref-end`,
        }),
        undefined,
        expect.any(Function),
      );
    });

    it('dispatches a tenant-scoped video reference through a provider-readable signed URL', async () => {
      const {
        filesClientService,
        ingredientsService,
        replicateService,
        service,
      } = createService();
      ingredientsService.findOne.mockResolvedValue({
        id: 'video-reference-1',
        metadata: { duration: 8 },
      });

      await service.generateVideo(
        buildUser(),
        baseDto({
          model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
          videoReferences: ['video-reference-1'],
        }),
        buildRequest(),
      );

      expect(filesClientService.getPresignedDownloadUrl).toHaveBeenCalledWith(
        'video-reference-1',
        'videos',
      );
      expect(replicateService.generateTextToVideo).toHaveBeenCalledWith(
        MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
        expect.objectContaining({
          reference_videos: [
            'https://s3.example.com/videos/video-reference-1?signed=true',
          ],
        }),
        undefined,
        expect.any(Function),
      );
    });

    it('records an omitted signal when Guided fidelity cannot honor a constraint', async () => {
      const { service, sharedService } = createService();

      await service.generateVideo(
        buildUser(),
        baseDto({
          blacklist: ['no watermark'],
          isBrandingEnabled: true,
          model: COMPILED_MODEL_MINIMAX,
        }),
        buildRequest(),
      );

      const [, payload] = sharedService.createMediaDocuments.mock.calls[0];
      expect(payload.providerData.fidelityMode).toBe('guided');
      expect(payload.providerData.omittedSignals).toEqual(
        expect.arrayContaining([
          {
            field: 'constraints.avoid',
            reason: 'MiniMax H3 has no native negative-prompt field.',
          },
        ]),
      );
    });

    // #11030: tone, audience and values are copy concepts; a video model
    // renders them as scene content, so nothing about writing voice reaches it.
    it('adds no brand voice text to a compiled video prompt', async () => {
      const { replicateService, service } = createService();

      await service.generateVideo(
        buildUser(),
        baseDto({ brandingMode: 'brand', model: COMPILED_MODEL_MINIMAX }),
        buildRequest(),
      );

      const dispatch = replicateService.generateTextToVideo.mock
        .calls[0]?.[1] as { prompt: string };
      expect(dispatch.prompt).not.toContain('Brand voice');
    });

    // A Strict-fidelity brief can only be constructed today by calling the
    // compiler directly (see compile-minimax-h3-generation-brief.spec.ts /
    // compile-prunaai-p-video-generation-brief.spec.ts, both of which assert
    // GenerationBriefCompileError on an unsupported required signal) — no
    // CreateVideoDto field currently drives resolveVideoGenerationFidelityMode
    // to 'strict' (it only ever yields 'off' or 'guided'). That DTO-trigger
    // gap is shared with the parallel image-brief lane (#3467) and is
    // expected to close alongside the cross-surface wiring in #3469. Until
    // then, this test proves the reachable half of the ordering guarantee:
    // a compiled-dispatch reference that cannot be resolved to a source URL
    // blocks inside prepare() — before ensureDeferredCredits() is ever
    // reached — exactly the ordering Strict-fidelity blocking depends on.
    it('blocks before any credit-bearing dispatch when a required reference cannot be resolved', async () => {
      const {
        assetsService,
        creditsUtilsService,
        ingredientsService,
        service,
        sharedService,
      } = createService();
      ingredientsService.findOne.mockResolvedValue(null);
      assetsService.findOne.mockResolvedValue(null);

      const error = await service
        .generateVideo(
          buildUser(),
          baseDto({
            model: COMPILED_MODEL_MINIMAX,
            references: ['ref-missing'],
          }),
          buildRequest(),
        )
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
      expect(
        creditsUtilsService.checkOrganizationCreditsAvailable,
      ).not.toHaveBeenCalled();
      expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    });

    it('requires a reviewed tariff for the compiled MiniMax resolution before provider execution', async () => {
      const { service, creditsUtilsService, replicateService } =
        createService();
      await expect(
        service.generateVideo(
          buildUser(),
          baseDto({ model: COMPILED_MODEL_MINIMAX, resolution: '2K' }),
          buildRequest({ creditsConfig: { deferred: true } }),
        ),
      ).rejects.toMatchObject({ response: { code: 'PRICING_UNAVAILABLE' } });
      expect(
        creditsUtilsService.checkOrganizationCreditsAvailable,
      ).not.toHaveBeenCalled();
      expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
    });

    // Security: the persisted snapshot is the only durable record of what was
    // dispatched, so it must independently pass the same redaction assertion
    // the compiler evidence itself is built from — not just the ad hoc
    // pattern checks above. toRedactedVideoGenerationBriefProviderData()
    // already throws before persistence if a forbidden key/value slips
    // through (see redact-generation-brief-evidence.ts); this test proves
    // the exact object handed to createMediaDocuments() still satisfies that
    // assertion end to end, for both the primary and an additional output.
    it('persists a provider-data snapshot that independently satisfies the shared redaction assertion', async () => {
      const { service, sharedService } = createService();

      await service.generateVideo(
        buildUser(),
        baseDto({
          model: COMPILED_MODEL_MINIMAX,
          outputs: 2,
          references: ['ref-first'],
        }),
        buildRequest(),
      );

      for (const call of sharedService.createMediaDocuments.mock.calls) {
        const [, payload] = call;
        expect(() =>
          assertRedactedVideoGenerationBriefEvidence(payload.providerData),
        ).not.toThrow();
      }
    });
  });

  describe('reference image tenant isolation (#3501)', () => {
    const sameTenantId = testId('reference', 1);
    const foreignId = testId('reference', 2);
    const deletedId = testId('reference', 3);
    const sameTenantUrl = `${REFERENCE_INGREDIENTS_ENDPOINT}/images/${sameTenantId}`;

    async function generateFalVideo(
      references: string[],
      rows: Array<{ id: string; isDeleted?: boolean; organizationId: string }>,
    ) {
      const created = createService();
      created.modelRegistrationService.validateModelForOrg.mockResolvedValue({
        endpoint: FAL_ENDPOINT,
        provider: ModelProvider.FAL,
      });
      mockTenantIngredients(created.ingredientsService, rows);
      await created.service.generateVideo(
        buildUser(),
        baseDto({ model: FAL_SELECTION_KEY, references }),
        buildRequest(),
      );
      return created;
    }

    it('dispatches a same-tenant reference URL to the provider', async () => {
      const { falService, ingredientsService, promptBuilderService } =
        await generateFalVideo(
          [sameTenantId],
          [
            { id: sameTenantId, organizationId: ORG },
            { id: foreignId, organizationId: FOREIGN_ORG },
          ],
        );

      expect(ingredientsService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          id: sameTenantId,
          isDeleted: false,
          organizationId: ORG,
        }),
      );
      expect(promptBuilderService.buildPrompt).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ references: [sameTenantUrl] }),
        ORG,
      );
      expect(JSON.stringify(falService.submitQueuedMedia.mock.calls)).toContain(
        sameTenantUrl,
      );
    });

    it('hands the subject and action to the prompt builder', async () => {
      const created = createService();
      created.modelRegistrationService.validateModelForOrg.mockResolvedValue({
        endpoint: FAL_ENDPOINT,
        provider: ModelProvider.FAL,
      });

      await created.service.generateVideo(
        buildUser(),
        baseDto({
          action: 'walking toward the camera',
          model: FAL_SELECTION_KEY,
          subject: 'a courier',
        }),
        buildRequest(),
      );

      expect(created.promptBuilderService.buildPrompt).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          action: 'walking toward the camera',
          subject: 'a courier',
        }),
        ORG,
      );
    });

    it('does not dispatch a foreign-organization reference id to the provider', async () => {
      const { falService, ingredientsService, promptBuilderService } =
        await generateFalVideo(
          [foreignId],
          [
            { id: sameTenantId, organizationId: ORG },
            { id: foreignId, organizationId: FOREIGN_ORG },
          ],
        );

      expect(ingredientsService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          id: foreignId,
          isDeleted: false,
          organizationId: ORG,
        }),
      );
      expect(promptBuilderService.buildPrompt).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ references: [] }),
        ORG,
      );
      expect(falService.submitQueuedMedia).toHaveBeenCalled();
      expect(
        JSON.stringify(falService.submitQueuedMedia.mock.calls),
      ).not.toContain(foreignId);
    });

    it('does not dispatch a soft-deleted same-tenant reference id', async () => {
      const { falService, promptBuilderService } = await generateFalVideo(
        [deletedId],
        [{ id: deletedId, isDeleted: true, organizationId: ORG }],
      );

      expect(promptBuilderService.buildPrompt).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ references: [] }),
        ORG,
      );
      expect(falService.submitQueuedMedia).toHaveBeenCalled();
      expect(
        JSON.stringify(falService.submitQueuedMedia.mock.calls),
      ).not.toContain(deletedId);
    });
  });
});

describe('persisted video error identity', () => {
  it('keeps persisted IDs on post-prepare dispatch rejection', async () => {
    const original = new HttpException(
      { code: 'PRICING_UNAVAILABLE', detail: 'Unavailable' },
      422,
    );
    const context = {
      ingredientData: { id: 'persisted-video' },
      pendingIngredientIds: ['persisted-video', 'pending-output'],
    };
    const preparation = {
      resolve: vi
        .fn()
        .mockResolvedValue({ model: 'model', user: { organizationId: 'org' } }),
      prepare: vi.fn().mockResolvedValue(context),
    };
    const execution = {
      prepareProviderDispatch: vi.fn(() => {
        throw original;
      }),
      failPlaceholderBeforeDispatch: vi.fn().mockRejectedValue(original),
    };
    const service = new VideoGenerationService(
      {} as never,
      {} as never,
      execution as never,
      preparation as never,
      {} as never,
      {} as never,
      videoDispatchClaimsFixture() as never,
    );
    const error = await service
      .generateVideo({} as never, {} as never, {} as never)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      persistedVideoIngredientIds: context.pendingIngredientIds,
    });
    expect((error as HttpException).getStatus()).toBe(422);
    expect((error as HttpException).getResponse()).toEqual(
      original.getResponse(),
    );
    expect(execution.failPlaceholderBeforeDispatch).toHaveBeenCalledWith(
      context,
      original,
    );
  });

  it.each(['resolve', 'prepare', 'cleanup', 'execute', 'complete'])(
    'preserves the %s boundary without inventing identity before context',
    async (stage) => {
      const original = new HttpException(
        { code: 'ORIGINAL', detail: 'Original error' },
        409,
      );
      const context = {
        ingredientData: { id: 'persisted' },
        pendingIngredientIds: ['persisted'],
      };
      const preparation = {
        resolve: vi.fn().mockResolvedValue({
          model: 'model',
          user: { organizationId: 'org' },
        }),
        prepare: vi.fn().mockResolvedValue(context),
      };
      const execution = {
        prepareProviderDispatch: vi.fn(),
        execute: vi.fn().mockResolvedValue(undefined),
        failPlaceholderBeforeDispatch: vi.fn().mockRejectedValue(original),
      };
      const completion = { complete: vi.fn().mockResolvedValue({}) };
      const credits = {
        ensureDeferredCredits: vi.fn().mockResolvedValue(undefined),
      };
      if (stage === 'resolve' || stage === 'prepare')
        preparation[stage].mockRejectedValue(original);
      if (stage === 'cleanup') {
        execution.prepareProviderDispatch.mockImplementation(() => {
          throw new Error('dispatch');
        });
      }
      if (stage === 'execute')
        execution.execute.mockImplementation(async () => {
          context.pendingIngredientIds.push('second-output');
          throw original;
        });
      if (stage === 'complete') completion.complete.mockRejectedValue(original);
      const service = new VideoGenerationService(
        completion as never,
        credits as never,
        execution as never,
        preparation as never,
        {} as never,
        {} as never,
        videoDispatchClaimsFixture() as never,
      );
      const error = await service
        .generateVideo({} as never, {} as never, {} as never)
        .catch((caught: unknown) => caught);
      if (stage === 'resolve' || stage === 'prepare')
        expect(error).toBe(original);
      else
        expect(error).toMatchObject({
          persistedVideoIngredientIds: context.pendingIngredientIds,
          cause: original,
        });
      expect((error as HttpException).getStatus()).toBe(409);
    },
  );
});

describe('native reference proof at the manual dispatch boundary', () => {
  it.each([
    'unchanged',
    'missing-proof',
    'swapped-url',
    'swapped-asset',
    'removed-proof',
    'stale-bytes',
  ])(
    'preserves credits preparation and stops invalid dispatch: %s',
    async (change) => {
      const reference = {
        assetId: 'video-1',
        organizationId: 'org-1',
        sourceKey: 'videos/stored.mp4',
        sourceVersion: 'a'.repeat(64),
        duration: 4,
        width: 1280,
        height: 720,
        framesPerSecond: 24,
        sizeBytes: 1_000_000,
        url: 'https://storage.test/signed',
      };
      const endpoint = 'bytedance/seedance-2.5/reference-to-video';
      const context = {
        modelEndpoint: endpoint,
        user: { organizationId: 'org-1' },
        ingredientData: { id: 'persisted' },
        pendingIngredientIds: ['persisted'],
        nativeVideoReferences:
          change === 'missing-proof' ? undefined : [reference],
        preparedFalDispatch: {
          endpoint,
          input: { video_urls: [reference.url] },
        },
      };
      const failure = new Error('Native reference validation failed');
      const preparation = {
        resolve: vi.fn().mockResolvedValue({
          createVideoDto: {},
          model: `fal/${endpoint}`,
          user: context.user,
        }),
        prepare: vi.fn().mockResolvedValue(context),
        assertFreshNativeVideoReferences:
          change === 'stale-bytes'
            ? vi.fn().mockRejectedValue(failure)
            : vi.fn().mockResolvedValue(undefined),
      };
      const execution = {
        prepareProviderDispatch: vi.fn(),
        execute: vi.fn().mockResolvedValue(undefined),
        failPlaceholderBeforeDispatch: vi.fn().mockRejectedValue(failure),
      };
      const completion = { complete: vi.fn().mockResolvedValue({}) };
      const credits = {
        ensureDeferredCredits: vi.fn().mockResolvedValue(undefined),
      };
      const service = new VideoGenerationService(
        completion as never,
        credits as never,
        execution as never,
        preparation as never,
        {} as never,
        {} as never,
        videoDispatchClaimsFixture() as never,
      );
      const onCreditsPrepared = async () => {
        if (change === 'swapped-url')
          context.preparedFalDispatch.input.video_urls = [
            'https://caller.test/replacement',
          ];
        if (change === 'swapped-asset')
          context.nativeVideoReferences = [
            { ...reference, assetId: 'video-2' },
          ];
        if (change === 'removed-proof')
          context.nativeVideoReferences = undefined;
      };
      const result = service.generateVideo(
        {} as never,
        {} as never,
        {} as never,
        undefined,
        undefined,
        onCreditsPrepared,
      );
      if (change === 'unchanged') {
        await expect(result).resolves.toEqual({});
        expect(execution.execute).toHaveBeenCalledTimes(1);
        expect(execution.execute).toHaveBeenCalledWith(context);
        expect(
          preparation.assertFreshNativeVideoReferences,
        ).toHaveBeenCalledTimes(1);
        expect(
          preparation.assertFreshNativeVideoReferences,
        ).toHaveBeenCalledWith(context);
        const evidence = bindSeedanceVideoReferences(endpoint, 'org-1', [
          reference,
        ]);
        expect(credits.ensureDeferredCredits).toHaveBeenCalledWith(
          {},
          `fal/${endpoint}`,
          'org-1',
          {},
          context.preparedFalDispatch.input,
          evidence,
        );
      } else {
        await expect(result).rejects.toThrow();
        expect(execution.execute).not.toHaveBeenCalled();
        expect(execution.failPlaceholderBeforeDispatch).toHaveBeenCalledTimes(
          1,
        );
      }
      if (change === 'missing-proof')
        expect(credits.ensureDeferredCredits).not.toHaveBeenCalled();
    },
  );
});

describe('VideoGenerationService reference video seconds on MiniMax H3', () => {
  const run = async (model: string, referenceVideoSeconds?: number) => {
    const context = {
      ingredientData: { id: 'ingredient-1' },
      model,
      pendingIngredientIds: ['ingredient-1'],
      promptParams: {
        duration: 4,
        reference_video_urls: ['https://example.test/ref.mp4'],
      },
      referenceVideoSeconds,
      user: { organizationId: 'org-1' },
    };
    const credits = {
      ensureDeferredCredits: vi.fn().mockResolvedValue(undefined),
    };
    const service = new VideoGenerationService(
      { complete: vi.fn().mockResolvedValue({}) } as never,
      credits as never,
      {
        execute: vi.fn().mockResolvedValue(undefined),
        failPlaceholderBeforeDispatch: vi.fn(),
        prepareProviderDispatch: vi.fn(),
      } as never,
      {
        assertFreshNativeVideoReferences: vi.fn(),
        prepare: vi.fn().mockResolvedValue(context),
        resolve: vi.fn().mockResolvedValue({ model, user: context.user }),
      } as never,
      {} as never,
      {} as never,
      videoDispatchClaimsFixture() as never,
    );
    await service.generateVideo({} as never, {} as never, {} as never);
    return credits.ensureDeferredCredits.mock.calls[0]?.[5];
  };

  it.each([
    MODEL_KEYS.REPLICATE_MINIMAX_H3,
    MODEL_KEYS.REPLICATE_MINIMAX_H3_LITE,
    MODEL_KEYS.REPLICATE_MINIMAX_H3_HIGHSPEED,
  ])('quotes the measured reference seconds for %s', async (model) => {
    await expect(run(model, 15)).resolves.toEqual({ inputDuration: 15 });
  });

  it('quotes no reference seconds when the request has none', async () => {
    await expect(
      run(MODEL_KEYS.REPLICATE_MINIMAX_H3, undefined),
    ).resolves.toEqual({ inputDuration: 0 });
  });

  it('sends no reference evidence for other models', async () => {
    await expect(
      run(MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_4_5, 15),
    ).resolves.toBeUndefined();
  });
});

it.each([true, undefined])(
  'tells the caller whether the saved jobs can still finish (%s)',
  async (isFailureConfirmed) => {
    const context = {
      ingredientData: { id: 'persisted-video' },
      isFailureConfirmed,
      pendingIngredientIds: ['persisted-video'],
    };
    const service = new VideoGenerationService(
      {} as never,
      {} as never,
      {
        execute: vi.fn().mockRejectedValue(new Error('refused')),
        failPlaceholderBeforeDispatch: vi
          .fn()
          .mockRejectedValue(new Error('refused')),
      } as never,
      {
        prepare: vi.fn().mockResolvedValue(context),
        resolve: vi.fn().mockResolvedValue({
          model: 'model',
          user: { organizationId: 'org' },
        }),
      } as never,
      {} as never,
      {} as never,
      videoDispatchClaimsFixture() as never,
    );

    await expect(
      service.generateVideo({} as never, {} as never, {} as never),
    ).rejects.toMatchObject({
      isFailureConfirmed: isFailureConfirmed ?? false,
      persistedVideoIngredientIds: ['persisted-video'],
    });
  },
);
