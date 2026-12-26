import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeSingle: vi.fn((_request, _serializer, data) => ({ data })),
}));

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { CreateMusicDto } from '@api/collections/musics/dto/create-music.dto';
import { MusicGenerationService } from '@api/collections/musics/services/music-generation.service';
import { MusicGenerationCreditsService } from '@api/collections/musics/services/music-generation-credits.service';
import { MusicGenerationNotificationsService } from '@api/collections/musics/services/music-generation-notifications.service';
import { MusicGenerationProviderRegistryService } from '@api/collections/musics/services/music-generation-provider-registry.service';
import { MusicPromptService } from '@api/collections/musics/services/music-prompt.service';
import { FalMusicGenerationProviderAdapter } from '@api/collections/musics/services/providers/fal-music-generation-provider.adapter';
import { MurekaMusicGenerationProviderAdapter } from '@api/collections/musics/services/providers/mureka-music-generation-provider.adapter';
import { ReplicateMusicGenerationProviderAdapter } from '@api/collections/musics/services/providers/replicate-music-generation-provider.adapter';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { MurekaService } from '@api/services/integrations/mureka/services/mureka.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { SkillRuntimeService } from '@api/services/skill-runtime/skill-runtime.service';
import { PollTimeoutException } from '@api/shared/services/poll-until/poll-until.exception';
import {
  ActivityKey,
  IngredientStatus,
  ModelCategory,
  ModelProvider,
  PromptCategory,
  RouterPriority,
} from '@genfeedai/contracts';
import type { ContentHarnessBrief } from '@genfeedai/harness';
import { buildMediaPromptFromHarness } from '@genfeedai/harness';
import { MusicSerializer } from '@genfeedai/serializers';
import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import type { Request } from 'express';

describe('MusicGenerationService', () => {
  const user = {
    brandId: 'brand-from-user',
    id: 'auth-user-1',
    organizationId: 'org-1',
    userId: 'user-1',
  } as unknown as User;
  const request = {
    originalUrl: '/api/musics',
    selectedModel: { category: ModelCategory.MUSIC },
  } as unknown as Request;

  const activeMusicModel = {
    category: ModelCategory.MUSIC,
    cost: 7,
    endpoint: 'meta/musicgen',
    isActive: true,
    provider: ModelProvider.REPLICATE,
  };

  const buildDto = (overrides: Partial<CreateMusicDto> = {}): CreateMusicDto =>
    Object.assign(new CreateMusicDto(), {
      duration: 10,
      model: 'explicit-model',
      outputs: 1,
      seed: 42,
      text: 'Generate happy background music',
      ...overrides,
    });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const createService = (skillsAvailable = false) => {
    const harnessGenerationService = vi.mockObject(
      HarnessGenerationService.prototype,
    );
    harnessGenerationService.resolveBrief.mockResolvedValue(null);
    const skillRuntime = vi.mockObject(SkillRuntimeService.prototype);
    skillRuntime.applyAuthorizedSkillPrompt.mockImplementation(
      async ({ prompt }) => `${prompt}\nSKILL`,
    );
    let mediaCount = 0;
    let generationCount = 0;
    const activitiesService = {
      record: vi.fn().mockResolvedValue({ id: 'activity-1' }),
    };
    const brandsService = {
      findOne: vi.fn().mockResolvedValue({
        defaultMusicModel: 'brand-model',
        id: 'brand-from-user',
      }),
      findOneSelect: delegateFindOneSelect(),
    };
    const boundHolds = new Map<
      string,
      { amount: number; id: string; organizationId: string; status: string }
    >();
    const creditsUtilsService = {
      bindReservationOutput: vi
        .fn()
        .mockImplementation(async ({ amount, organizationId, workloadId }) => {
          const hold = {
            amount,
            id: `hold-${workloadId}`,
            organizationId: organizationId ?? user.organizationId,
            status: 'RESERVED',
          };
          boundHolds.set(workloadId, hold);
          return hold;
        }),
      checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true),
      deductCreditsFromOrganization: vi.fn().mockResolvedValue(undefined),
      getOrganizationCreditsBalance: vi.fn().mockResolvedValue(3),
      findReservationForWorkload: vi
        .fn()
        .mockImplementation(async ({ organizationId, workloadId }) => {
          const hold = boundHolds.get(workloadId);
          if (!hold || hold.organizationId !== organizationId) {
            return null;
          }
          return hold;
        }),
      releaseReservation: vi
        .fn()
        .mockImplementation(async ({ reservationId }) => {
          for (const hold of boundHolds.values()) {
            if (hold.id === reservationId) {
              hold.status = 'RELEASED';
            }
          }
        }),
    };
    const creditDeductionQueueService = {
      queueByokUsage: vi.fn().mockResolvedValue(undefined),
      queueDeduction: vi.fn().mockResolvedValue(undefined),
    };
    const failedGenerationService = {
      handleFailedMusicGeneration: vi.fn().mockResolvedValue(undefined),
    };
    const webhooksService = {
      processMediaForIngredient: vi.fn().mockResolvedValue(undefined),
    };
    const ingredientCompletionService = {
      waitForMultipleIngredientsCompletion: vi.fn(),
    };
    const loggerService = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };
    const metadataService = {
      patch: vi.fn().mockResolvedValue(undefined),
    };
    const modelsService = {
      findOne: vi.fn().mockResolvedValue(activeMusicModel),
      findOneSelect: delegateFindOneSelect(),
    };
    const musicProviderRegistry = {
      assertSupported: vi.fn(),
      generate: vi.fn().mockImplementation(() => {
        generationCount += 1;
        return Promise.resolve({ externalId: `generation-${generationCount}` });
      }),
      providerFor: vi.fn().mockReturnValue('replicate'),
      supports: vi.fn().mockReturnValue(true),
    };
    const musicsService = {
      patch: vi.fn().mockResolvedValue(undefined),
    };
    const organizationSettingsService = {
      findOne: vi
        .fn()
        .mockResolvedValue({ defaultMusicModel: 'organization-model' }),
      findOneSelect: delegateFindOneSelect(),
    };
    const promptsService = {
      create: vi.fn().mockImplementation((prompt) =>
        Promise.resolve({
          ...prompt,
          id: 'prompt-1',
        }),
      ),
    };
    const routerService = {
      // Mirrors RouterService.resolveModelKey: the first configured candidate
      // wins, otherwise the registry default.
      resolveModelKey: vi
        .fn()
        .mockImplementation(
          async ({
            candidates = [],
          }: {
            candidates?: Array<string | null | undefined>;
          }) => {
            const candidate = candidates.find(Boolean);
            return candidate
              ? { key: candidate, source: 'candidate' }
              : { key: 'system-model', source: 'registry-default' };
          },
        ),
      selectModel: vi.fn().mockResolvedValue({
        reason: 'best match',
        selectedModel: 'auto-model',
      }),
    };
    const sharedService = {
      createMediaDocuments: vi.fn().mockImplementation(() => {
        mediaCount += 1;
        return Promise.resolve({
          ingredientData: {
            id: `music-${mediaCount}`,
            status: IngredientStatus.PROCESSING,
          },
          metadataData: { id: `metadata-${mediaCount}` },
        });
      }),
    };
    const websocketService = {
      publishBackgroundTaskUpdate: vi.fn().mockResolvedValue(undefined),
    };

    const creditsInterceptor = new CreditsInterceptor(
      creditDeductionQueueService as never,
      creditsUtilsService as never,
      loggerService as never,
      { closeDispatch: vi.fn() } as never,
    );
    // Real facade wired onto the same mocks — MusicGenerationService no
    // longer injects activitiesService/failedGenerationService/musicsService/
    // websocketService directly (folded here to stay under the
    // runtime-complexity ratchet's constructor-dependency limit), but every
    // assertion below still reads those same mock instances.
    const musicGenerationNotificationsService =
      new MusicGenerationNotificationsService(
        activitiesService as never,
        failedGenerationService as never,
        musicsService as never,
        websocketService as never,
      );
    const prisma = {
      creditReservation: {
        findFirst: vi.fn().mockImplementation(async ({ where }) => {
          const hold = boundHolds.get(where?.workloadId);
          if (!hold || hold.organizationId !== where?.organizationId) {
            return null;
          }
          return hold;
        }),
      },
      crunGenerationTask: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const generationBilling = new GenerationBillingService(
      creditsUtilsService as never,
      creditDeductionQueueService as never,
      prisma as never,
      loggerService as never,
      {
        reconcileOutput: vi.fn().mockResolvedValue(false),
        reconcile: vi.fn().mockResolvedValue(0),
        closeDispatch: vi.fn(),
        bindOutput: vi.fn(),
      } as never,
    );
    const modelCreditQuote = {
      quoteSnapshotByKey: vi
        .fn()
        .mockImplementation(async (modelKey: string, input) => ({
          credits: 7 * input.outputs,
          modelKey,
          provider: input.provider,
        })),
    };
    const musicPromptService = new MusicPromptService(
      harnessGenerationService,
      skillsAvailable ? skillRuntime : undefined,
    );
    const service = new MusicGenerationService(
      brandsService as never,
      loggerService as never,
      ingredientCompletionService as never,
      metadataService as never,
      modelsService as never,
      new MusicGenerationCreditsService(
        creditsUtilsService as never,
        generationBilling,
        modelCreditQuote as never,
      ),
      musicGenerationNotificationsService,
      musicProviderRegistry as never,
      organizationSettingsService as never,
      promptsService as never,
      routerService as never,
      sharedService as never,
      webhooksService as never,
      musicPromptService,
    );

    return {
      boundHolds,
      harnessGenerationService,
      skillRuntime,
      activitiesService,
      brandsService,
      creditDeductionQueueService,
      creditsInterceptor,
      creditsUtilsService,
      failedGenerationService,
      ingredientCompletionService,
      loggerService,
      metadataService,
      modelCreditQuote,
      modelsService,
      musicPromptService,
      musicProviderRegistry,
      musicsService,
      organizationSettingsService,
      promptsService,
      routerService,
      service,
      sharedService,
      webhooksService,
      websocketService,
    };
  };

  it('preserves the held route and records the actual music provider for settlement', async () => {
    const created = createService();
    const model = MODEL_KEYS.FAL_LYRIA3_PRO;
    created.modelsService.findOne.mockResolvedValue({
      ...activeMusicModel,
      provider: ModelProvider.FAL,
      endpoint: model,
    });
    created.musicProviderRegistry.providerFor.mockReturnValue('fal');
    created.musicProviderRegistry.generate.mockResolvedValue({
      externalId: 'prediction',
      provider: 'replicate',
    });
    const modelQuote = {
      modelKey: model,
      rateVersion: 'v1',
      routedDispatch: { provider: 'replicate' },
    };
    await created.service.generateMusic(user, buildDto({ model }), {
      ...request,
      creditsConfig: { modelQuote },
    } as unknown as Request);
    expect(
      created.musicProviderRegistry.generate.mock.calls[0][0],
    ).toMatchObject({ quote: modelQuote, organizationId: 'org-1' });
    expect(created.metadataService.patch.mock.calls[0]).toEqual([
      'metadata-1',
      { externalProvider: 'replicate', externalId: 'prediction' },
    ]);
  });

  it.each([
    [MODEL_KEYS.REPLICATE_META_MUSICGEN, 30, true],
    [MODEL_KEYS.FAL_ELEVENLABS_MUSIC, 90, false],
    [MODEL_KEYS.FAL_LYRIA3_PRO, undefined, false],
    [MODEL_KEYS.MUREKA_V9, undefined, false],
  ])(
    'normalizes resolved Auto %s before metadata and dispatch without mutating the DTO',
    async (model, duration, instrumental) => {
      const created = createService();
      created.routerService.selectModel.mockResolvedValue({
        reason: 'test',
        selectedModel: model,
      });
      const dto = buildDto({
        autoSelectModel: true,
        duration: 90,
        instrumental: false,
        lyrics: ' verse ',
      });
      await created.service.generateMusic(user, dto, request);
      expect(created.sharedService.createMediaDocuments).toHaveBeenCalledWith(
        user,
        expect.objectContaining({ duration }),
      );
      expect(created.musicProviderRegistry.generate).toHaveBeenCalledWith(
        expect.objectContaining({
          duration,
          model,
          createMusicDto: expect.objectContaining({
            duration,
            instrumental,
            lyrics: instrumental ? undefined : 'verse',
          }),
        }),
      );
      expect(dto).toMatchObject({
        duration: 90,
        instrumental: false,
        lyrics: ' verse ',
      });
    },
  );

  it('stores why Auto chose the model, and nothing when the request named it', async () => {
    const created = createService();
    const autoModel = {
      prioritize: 'balanced' as const,
      reasons: ['only_available' as const],
    };
    created.routerService.selectModel.mockResolvedValue({
      autoModel,
      reason: 'the only model available for this request',
      selectedModel: 'auto-model',
    });
    vi.spyOn(created.musicPromptService, 'compose').mockImplementation(
      async (_user, brandId, dto) => ({
        effectiveText: dto.text,
        generationHarness: {
          appliedPacks: [],
          brandId,
          enhancedPrompt: dto.text,
          originalPrompt: dto.text,
          source: 'brand',
          status: 'applied',
        },
      }),
    );

    await created.service.generateMusic(
      user,
      buildDto({ autoSelectModel: true }),
      request,
    );
    await created.service.generateMusic(
      user,
      buildDto({ model: 'auto-model' }),
      request,
    );

    const receipts = created.sharedService.createMediaDocuments.mock.calls.map(
      ([, input]) => input.generationHarness,
    );
    expect(receipts.map((receipt) => receipt.autoModel)).toEqual([
      autoModel,
      undefined,
    ]);
  });

  it('persists and dispatches a music generation successfully', async () => {
    const created = createService();

    const response = await created.service.generateMusic(
      user,
      buildDto(),
      request,
    );

    expect(created.modelsService.findOne).toHaveBeenCalledWith({
      key: 'explicit-model',
      organizationId: 'org-1',
    });
    expect(created.promptsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        category: PromptCategory.MODELS_PROMPT_MUSIC,
        model: 'explicit-model',
        original: 'Generate happy background music',
      }),
    );
    expect(created.sharedService.createMediaDocuments).toHaveBeenCalledWith(
      user,
      expect.objectContaining({
        generationPrompt: 'Generate happy background music',
        model: 'explicit-model',
        organizationId: 'org-1',
        promptId: 'prompt-1',
      }),
    );
    expect(created.activitiesService.record).toHaveBeenCalledWith(
      expect.objectContaining({ key: ActivityKey.MUSIC_PROCESSING }),
    );
    expect(
      created.websocketService.publishBackgroundTaskUpdate,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'processing',
        taskId: 'music-1',
      }),
    );
    expect(created.musicProviderRegistry.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        duration: undefined,
        model: 'explicit-model',
        modelCategory: ModelCategory.MUSIC,
        modelEndpoint: 'meta/musicgen',
        modelProvider: ModelProvider.REPLICATE,
        prompt: 'Generate happy background music',
        seed: 42,
      }),
    );
    expect(created.metadataService.patch).toHaveBeenCalledWith('metadata-1', {
      externalId: 'generation-1',
      externalProvider: 'replicate',
    });
    expect(serializeSingle).toHaveBeenCalledWith(
      request,
      MusicSerializer,
      expect.objectContaining({
        id: 'music-1',
        pendingIngredientIds: ['music-1'],
      }),
    );
    expect(response).toEqual({
      data: expect.objectContaining({
        id: 'music-1',
        pendingIngredientIds: ['music-1'],
      }),
    });
  });

  it('folds style into the prompt text sent to the provider, router, and persisted prompt', async () => {
    const created = createService();

    await created.service.generateMusic(
      user,
      buildDto({ style: 'synthwave, upbeat, 80s retro' }),
      request,
    );

    const expectedPrompt =
      'Generate happy background music (style: synthwave, upbeat, 80s retro)';
    expect(created.promptsService.create).toHaveBeenCalledWith(
      expect.objectContaining({ original: expectedPrompt }),
    );
    expect(created.sharedService.createMediaDocuments).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ generationPrompt: expectedPrompt }),
    );
    expect(created.musicProviderRegistry.generate).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: expectedPrompt }),
    );
  });

  it('leaves the prompt untouched when style is blank', async () => {
    const created = createService();

    await created.service.generateMusic(
      user,
      buildDto({ style: '   ' }),
      request,
    );

    expect(created.promptsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        original: 'Generate happy background music',
      }),
    );
  });

  it('finalizes immediately when the provider returns a completed output URL (fal/Mureka)', async () => {
    const created = createService();
    created.musicProviderRegistry.generate.mockResolvedValue({
      externalId: 'task-1',
      outputUrl: 'https://cdn.example.com/finished-track.mp3',
    });

    await created.service.generateMusic(user, buildDto(), request);

    // Finalization runs through the same shared WebhooksService path the
    // Replicate webhook and worker poll processors use — it owns the
    // upload/activity/cost/dimension/notification side effects and the
    // still-PROCESSING guard, so this service only needs to hand off the id,
    // category, URL, and provider generation id. The service is injected
    // statically from WebhooksMediaModule (#4715), so a missing provider
    // fails at boot rather than at first call.
    expect(
      created.webhooksService.processMediaForIngredient,
    ).toHaveBeenCalledWith(
      'music-1',
      'MUSIC',
      'https://cdn.example.com/finished-track.mp3',
      'task-1',
    );
  });

  it('does not finalize when the provider stays async (Replicate — webhook finalizes later)', async () => {
    const created = createService();

    await created.service.generateMusic(user, buildDto(), request);

    expect(
      created.webhooksService.processMediaForIngredient,
    ).not.toHaveBeenCalled();
  });

  it('rejects a missing prompt with the existing 400 response', async () => {
    const { service, promptsService } = createService();

    try {
      await service.generateMusic(user, buildDto({ text: undefined }), request);
      expect.fail('Expected prompt validation to reject');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
      expect((error as HttpException).getResponse()).toEqual({
        detail: 'Prompt is required',
        title: 'Prompt validation failed',
      });
    }
    expect(promptsService.create).not.toHaveBeenCalled();
  });

  it('rejects before creating any job when no eligible music model exists', async () => {
    const created = createService();
    created.modelsService.findOne.mockResolvedValue(null as never);

    try {
      await created.service.generateMusic(user, buildDto(), request);
      expect.fail('Expected the missing-model rejection to throw');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
      expect((error as HttpException).getResponse()).toEqual(
        expect.objectContaining({ title: 'Music model unavailable' }),
      );
    }
    expect(created.promptsService.create).not.toHaveBeenCalled();
    expect(created.sharedService.createMediaDocuments).not.toHaveBeenCalled();
    expect(created.musicProviderRegistry.generate).not.toHaveBeenCalled();
  });

  it('rejects a request its provider refuses before creating any job', async () => {
    const created = createService();
    created.musicProviderRegistry.assertSupported.mockImplementation(() => {
      throw new BadRequestException({ title: 'Prompt too long' });
    });

    await expect(
      created.service.generateMusic(
        user,
        buildDto({ style: 'lo-fi' }),
        request,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(created.musicProviderRegistry.assertSupported).toHaveBeenCalledWith(
      expect.any(String),
      activeMusicModel.provider,
      expect.objectContaining({
        instrumental: expect.any(Boolean),
        prompt: expect.stringContaining('(style: lo-fi)'),
      }),
    );
    expect(created.promptsService.create).not.toHaveBeenCalled();
    expect(created.sharedService.createMediaDocuments).not.toHaveBeenCalled();
    expect(created.musicProviderRegistry.generate).not.toHaveBeenCalled();
  });

  // #4733: registry metadata is not a validated input. A row whose endpoint
  // is missing or malformed must produce a controlled 400 before any prompt
  // or ingredient document exists, never a TypeError from `toLowerCase`.
  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a number', 42],
    ['an empty string', ''],
  ])(
    'rejects a registry row whose endpoint is %s before creating any job',
    async (_label, endpoint) => {
      const created = createService();
      created.modelsService.findOne.mockResolvedValue({
        ...activeMusicModel,
        endpoint,
      } as never);

      try {
        await created.service.generateMusic(user, buildDto(), request);
        expect.fail('Expected the malformed-endpoint rejection to throw');
      } catch (error: unknown) {
        expect(error).toBeInstanceOf(BadRequestException);
        expect(error).not.toBeInstanceOf(TypeError);
        expect((error as HttpException).getStatus()).toBe(
          HttpStatus.BAD_REQUEST,
        );
        expect((error as HttpException).getResponse()).toEqual(
          expect.objectContaining({ title: 'Music model unavailable' }),
        );
      }
      expect(created.promptsService.create).not.toHaveBeenCalled();
      expect(created.sharedService.createMediaDocuments).not.toHaveBeenCalled();
      expect(created.musicProviderRegistry.generate).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a number', 42],
  ])(
    'rejects when the resolved model key is %s instead of querying an unscoped row',
    async (_label, systemDefault) => {
      const created = createService();
      created.brandsService.findOne.mockResolvedValue({
        id: 'brand-from-user',
      } as never);
      created.organizationSettingsService.findOne.mockResolvedValue(
        {} as never,
      );
      created.routerService.resolveModelKey.mockResolvedValue({
        key: systemDefault,
        source: 'registry-default',
      } as never);

      try {
        await created.service.generateMusic(
          user,
          buildDto({ model: undefined }),
          request,
        );
        expect.fail('Expected the missing-key rejection to throw');
      } catch (error: unknown) {
        expect(error).toBeInstanceOf(BadRequestException);
        expect(error).not.toBeInstanceOf(TypeError);
        expect((error as HttpException).getResponse()).toEqual({
          detail: 'A music model key is required',
          title: 'Music model unavailable',
        });
      }
      expect(created.modelsService.findOne).not.toHaveBeenCalled();
      expect(created.sharedService.createMediaDocuments).not.toHaveBeenCalled();
    },
  );

  it('accepts a valid registry row whose endpoint uses a different case', async () => {
    const created = createService();
    created.modelsService.findOne.mockResolvedValue({
      ...activeMusicModel,
      endpoint: 'META/musicgen',
    } as never);

    await created.service.generateMusic(user, buildDto(), request);

    expect(created.musicProviderRegistry.generate).toHaveBeenCalledWith(
      expect.objectContaining({ modelEndpoint: 'META/musicgen' }),
    );
  });

  it('rejects an inactive registry row even when explicitly requested', async () => {
    const created = createService();
    created.modelsService.findOne.mockResolvedValue({
      ...activeMusicModel,
      isActive: false,
    } as never);

    await expect(
      created.service.generateMusic(user, buildDto(), request),
    ).rejects.toBeInstanceOf(HttpException);
    expect(created.sharedService.createMediaDocuments).not.toHaveBeenCalled();
  });

  it('rejects a non-music category row even when explicitly requested', async () => {
    const created = createService();
    created.modelsService.findOne.mockResolvedValue({
      ...activeMusicModel,
      category: ModelCategory.IMAGE,
    } as never);

    await expect(
      created.service.generateMusic(user, buildDto(), request),
    ).rejects.toBeInstanceOf(HttpException);
    expect(created.sharedService.createMediaDocuments).not.toHaveBeenCalled();
  });

  it('rejects when no provider adapter supports the resolved model', async () => {
    const created = createService();
    created.musicProviderRegistry.supports.mockReturnValue(false);

    await expect(
      created.service.generateMusic(user, buildDto(), request),
    ).rejects.toBeInstanceOf(HttpException);
    expect(created.sharedService.createMediaDocuments).not.toHaveBeenCalled();
  });

  it('uses auto-routing ahead of every configured default', async () => {
    const created = createService();
    const dto = buildDto({
      autoSelectModel: true,
      model: 'ignored-explicit-model',
      outputs: 2,
      prioritize: RouterPriority.QUALITY,
    });

    await created.service.generateMusic(user, dto, request);

    expect(created.routerService.selectModel).toHaveBeenCalledWith({
      category: ModelCategory.MUSIC,
      organizationId: 'org-1',
      outputs: 2,
      prioritize: RouterPriority.QUALITY,
      prompt: dto.text,
    });
    expect(created.routerService.resolveModelKey).not.toHaveBeenCalled();
    expect(created.promptsService.create).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'auto-model' }),
    );
  });

  it.each([
    {
      brandDefault: 'brand-model',
      explicit: 'explicit-model',
      expected: 'explicit-model',
      organizationDefault: 'organization-model',
    },
    {
      brandDefault: 'brand-model',
      explicit: undefined,
      expected: 'brand-model',
      organizationDefault: 'organization-model',
    },
    {
      brandDefault: undefined,
      explicit: undefined,
      expected: 'organization-model',
      organizationDefault: 'organization-model',
    },
    {
      brandDefault: undefined,
      explicit: undefined,
      expected: 'system-model',
      organizationDefault: undefined,
    },
  ])(
    'resolves the default model precedence to $expected',
    async ({ brandDefault, explicit, expected, organizationDefault }) => {
      const created = createService();
      created.brandsService.findOne.mockResolvedValue({
        defaultMusicModel: brandDefault,
        id: 'brand-from-user',
      } as never);
      created.organizationSettingsService.findOne.mockResolvedValue(
        (organizationDefault
          ? { defaultMusicModel: organizationDefault }
          : undefined) as never,
      );

      await created.service.generateMusic(
        user,
        buildDto({ model: explicit }),
        request,
      );

      expect(created.promptsService.create).toHaveBeenCalledWith(
        expect.objectContaining({ model: expected }),
      );
    },
  );

  it('resolves configured defaults through the router in brand → organization order', async () => {
    const created = createService();

    await created.service.generateMusic(
      user,
      buildDto({ model: undefined }),
      request,
    );

    expect(created.routerService.resolveModelKey).toHaveBeenCalledWith({
      candidates: ['brand-model', 'organization-model'],
      category: ModelCategory.MUSIC,
      organizationId: 'org-1',
    });
    expect(created.loggerService.warn).not.toHaveBeenCalled();
  });

  it('falls through a retired brand pin to the active registry music default', async () => {
    const created = createService();
    created.brandsService.findOne.mockResolvedValue({
      defaultMusicModel: MODEL_KEYS.REPLICATE_META_MUSICGEN,
      id: 'brand-from-user',
    } as never);
    created.organizationSettingsService.findOne.mockResolvedValue({} as never);
    // The router only honours candidates that are active music rows; a
    // retired MusicGen pin is skipped in favour of the registry default.
    created.routerService.resolveModelKey.mockResolvedValue({
      key: MODEL_KEYS.FAL_LYRIA3_PRO,
      source: 'registry-default',
    } as never);

    await created.service.generateMusic(
      user,
      buildDto({ model: undefined }),
      request,
    );

    expect(created.modelsService.findOne).toHaveBeenCalledWith({
      key: MODEL_KEYS.FAL_LYRIA3_PRO,
      organizationId: 'org-1',
    });
    expect(created.promptsService.create).toHaveBeenCalledWith(
      expect.objectContaining({ model: MODEL_KEYS.FAL_LYRIA3_PRO }),
    );
    expect(created.loggerService.warn).toHaveBeenCalledWith(
      expect.stringContaining('Configured music default'),
      expect.objectContaining({
        brandDefault: MODEL_KEYS.REPLICATE_META_MUSICGEN,
        resolvedModel: MODEL_KEYS.FAL_LYRIA3_PRO,
        source: 'registry-default',
      }),
    );
  });

  it('keeps an explicit retired model strict instead of swapping it', async () => {
    const created = createService();
    created.modelsService.findOne.mockResolvedValue({
      ...activeMusicModel,
      isActive: false,
    } as never);

    await expect(
      created.service.generateMusic(
        user,
        buildDto({ model: MODEL_KEYS.REPLICATE_META_MUSICGEN }),
        request,
      ),
    ).rejects.toBeInstanceOf(HttpException);
    expect(created.routerService.resolveModelKey).not.toHaveBeenCalled();
    expect(created.sharedService.createMediaDocuments).not.toHaveBeenCalled();
  });

  describe('resolveMusicModel (shared with the content pipeline music step)', () => {
    it('returns the executable registry row for an active explicit model without consulting defaults', async () => {
      const created = createService();

      const resolved = await created.service.resolveMusicModel({
        brandId: 'brand-1',
        explicitModel: 'explicit-model',
        organizationId: 'org-1',
      });

      expect(resolved).toEqual({
        model: 'explicit-model',
        modelDocument: activeMusicModel,
      });
      expect(created.routerService.resolveModelKey).not.toHaveBeenCalled();
      expect(created.brandsService.findOne).not.toHaveBeenCalled();
    });

    it('rejects an inactive explicit model instead of swapping it', async () => {
      const created = createService();
      created.modelsService.findOne.mockResolvedValue({
        ...activeMusicModel,
        isActive: false,
      } as never);

      await expect(
        created.service.resolveMusicModel({
          explicitModel: MODEL_KEYS.REPLICATE_META_MUSICGEN,
          organizationId: 'org-1',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(created.routerService.resolveModelKey).not.toHaveBeenCalled();
    });

    it('falls through a retired brand pin to the active registry default', async () => {
      const created = createService();
      created.brandsService.findOne.mockResolvedValue({
        defaultMusicModel: MODEL_KEYS.REPLICATE_META_MUSICGEN,
        id: 'brand-1',
      } as never);
      created.organizationSettingsService.findOne.mockResolvedValue(
        {} as never,
      );
      created.routerService.resolveModelKey.mockResolvedValue({
        key: MODEL_KEYS.FAL_LYRIA3_PRO,
        source: 'registry-default',
      } as never);

      const resolved = await created.service.resolveMusicModel({
        brandId: 'brand-1',
        organizationId: 'org-1',
      });

      expect(created.brandsService.findOne).toHaveBeenCalledWith({
        id: 'brand-1',
        organizationId: 'org-1',
      });
      expect(created.routerService.resolveModelKey).toHaveBeenCalledWith({
        candidates: [MODEL_KEYS.REPLICATE_META_MUSICGEN, undefined],
        category: ModelCategory.MUSIC,
        organizationId: 'org-1',
      });
      expect(resolved.model).toBe(MODEL_KEYS.FAL_LYRIA3_PRO);
    });

    it('skips the brand lookup when no brand is in scope and uses the organization default', async () => {
      const created = createService();

      const resolved = await created.service.resolveMusicModel({
        organizationId: 'org-1',
      });

      expect(created.brandsService.findOne).not.toHaveBeenCalled();
      expect(created.routerService.resolveModelKey).toHaveBeenCalledWith({
        candidates: [undefined, 'organization-model'],
        category: ModelCategory.MUSIC,
        organizationId: 'org-1',
      });
      expect(resolved.model).toBe('organization-model');
    });
  });

  it('clamps outputs to four and continues after a partial provider failure', async () => {
    const created = createService();
    created.musicProviderRegistry.generate
      .mockResolvedValueOnce({ externalId: 'generation-1' })
      .mockRejectedValueOnce(new Error('second output failed'))
      .mockResolvedValueOnce({ externalId: 'generation-3' })
      .mockResolvedValueOnce({ externalId: 'generation-4' });

    const response = await created.service.generateMusic(
      user,
      buildDto({ outputs: 9, seed: 100 }),
      request,
    );

    expect(created.sharedService.createMediaDocuments).toHaveBeenCalledTimes(4);
    expect(created.musicProviderRegistry.generate).toHaveBeenCalledTimes(4);
    expect(created.musicProviderRegistry.generate.mock.calls).toEqual([
      [expect.objectContaining({ model: 'explicit-model', seed: 100 })],
      [expect.objectContaining({ model: 'explicit-model', seed: 101 })],
      [expect.objectContaining({ model: 'explicit-model', seed: 102 })],
      [expect.objectContaining({ model: 'explicit-model', seed: 103 })],
    ]);
    expect(
      created.failedGenerationService.handleFailedMusicGeneration,
    ).toHaveBeenCalledOnce();
    expect(
      created.failedGenerationService.handleFailedMusicGeneration,
    ).toHaveBeenCalledWith(
      created.musicsService,
      'music-2',
      expect.any(String),
      'auth-user-1',
      expect.any(String),
      expect.objectContaining({ key: ActivityKey.MUSIC_FAILED }),
      'second output failed',
    );
    expect(response).toEqual({
      data: expect.objectContaining({
        pendingIngredientIds: ['music-1', 'music-2', 'music-3', 'music-4'],
      }),
    });
  });

  it('clamps outputs to one and preserves the random-seed sentinel', async () => {
    const created = createService();

    await created.service.generateMusic(
      user,
      buildDto({ outputs: 0, seed: undefined }),
      request,
    );

    expect(created.sharedService.createMediaDocuments).toHaveBeenCalledOnce();
    expect(created.musicProviderRegistry.generate).toHaveBeenCalledOnce();
    expect(created.musicProviderRegistry.generate).toHaveBeenCalledWith(
      expect.objectContaining({ seed: -1 }),
    );
  });

  const buildBilledRequest = (amount: number) =>
    ({
      creditsConfig: {
        amount,
        description: 'Music generation',
        modelKey: 'explicit-model',
        reservationId: 'reservation-1',
        settlement: 'completion',
      },
      originalUrl: '/api/musics',
      selectedModel: { category: ModelCategory.MUSIC },
      user,
    }) as unknown as Request;

  it('binds each accepted output to its own share and queues nothing on the response', async () => {
    const created = createService();
    const billedRequest = buildBilledRequest(21);

    const response = await created.service.generateMusic(
      user,
      buildDto({ outputs: 3 }),
      billedRequest,
    );
    await created.creditsInterceptor.settle(billedRequest as never, response);

    expect(
      created.creditsUtilsService.bindReservationOutput,
    ).toHaveBeenCalledTimes(3);
    expect(
      created.creditsUtilsService.bindReservationOutput.mock.calls.map(
        ([input]) => [input.workloadId, input.amount, input.reservationId],
      ),
    ).toEqual([
      ['music-1', 7, 'reservation-1'],
      ['music-2', 7, 'reservation-1'],
      ['music-3', 7, 'reservation-1'],
    ]);
    expect(
      created.creditDeductionQueueService.queueDeduction,
    ).not.toHaveBeenCalled();
    expect(
      created.creditsUtilsService.deductCreditsFromOrganization,
    ).not.toHaveBeenCalled();
  });

  it.each([
    ['the saved default', {}, 'brand-model'],
    ['Auto', { autoSelectModel: true }, 'auto-model'],
  ])(
    'prices a request without a model on %s before any document exists',
    async (_label, overrides, expectedModel) => {
      const created = createService();
      created.creditsUtilsService.checkOrganizationCreditsAvailable.mockResolvedValue(
        false,
      );

      await expect(
        created.service.generateMusic(
          user,
          buildDto({ model: undefined, outputs: 2, ...overrides }),
          {
            creditsConfig: {
              amount: 0,
              deferred: true,
              settlement: 'completion',
            },
            originalUrl: '/api/musics',
            user,
          } as unknown as Request,
        ),
      ).rejects.toMatchObject({
        message: 'Insufficient credits: 14 required, 3 available',
        status: HttpStatus.PAYMENT_REQUIRED,
      });

      expect(created.modelCreditQuote.quoteSnapshotByKey).toHaveBeenCalledWith(
        expectedModel,
        expect.objectContaining({ outputs: 2 }),
      );
      expect(created.promptsService.create).not.toHaveBeenCalled();
      expect(created.sharedService.createMediaDocuments).not.toHaveBeenCalled();
      expect(created.musicProviderRegistry.generate).not.toHaveBeenCalled();
    },
  );

  it('binds the hold before the provider id is persisted so a fast webhook finds it', async () => {
    const created = createService();
    const order: string[] = [];
    created.creditsUtilsService.bindReservationOutput.mockImplementation(
      async ({ amount, workloadId }) => {
        order.push(`bind:${workloadId}`);
        return { amount, id: `hold-${workloadId}` };
      },
    );
    created.metadataService.patch.mockImplementation(async (_id, patch) => {
      if (patch?.externalId) order.push(`external:${patch.externalId}`);
    });

    await created.service.generateMusic(
      user,
      buildDto({ outputs: 1 }),
      buildBilledRequest(7),
    );

    expect(order.indexOf('bind:music-1')).toBeLessThan(
      order.findIndex((entry) => entry.startsWith('external:')),
    );
  });

  it('releases the request hold and charges nothing when no output was accepted', async () => {
    const created = createService();
    created.musicProviderRegistry.generate.mockResolvedValue({
      externalId: '',
    } as never);
    const billedRequest = buildBilledRequest(21);

    const response = await created.service.generateMusic(
      user,
      buildDto({ outputs: 3 }),
      billedRequest,
    );
    await created.creditsInterceptor.settle(billedRequest as never, response);

    expect(
      created.creditsUtilsService.bindReservationOutput,
    ).not.toHaveBeenCalled();
    expect(
      created.creditDeductionQueueService.queueDeduction,
    ).not.toHaveBeenCalled();
    expect(
      created.creditsUtilsService.deductCreditsFromOrganization,
    ).not.toHaveBeenCalled();
    expect(created.creditsUtilsService.releaseReservation).toHaveBeenCalledWith(
      { organizationId: 'org-1', reservationId: 'reservation-1' },
    );
    expect(created.sharedService.createMediaDocuments).toHaveBeenCalledOnce();
    expect(
      created.failedGenerationService.handleFailedMusicGeneration,
    ).toHaveBeenCalledOnce();
  });

  it('maps the existing polling timeout to a 504 response', async () => {
    const created = createService();
    created.ingredientCompletionService.waitForMultipleIngredientsCompletion.mockRejectedValue(
      new PollTimeoutException('Polling timeout', 180_000),
    );

    try {
      await created.service.generateMusic(
        user,
        buildDto({ waitForCompletion: true }),
        request,
      );
      expect.fail('Expected completion polling to time out');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(
        HttpStatus.GATEWAY_TIMEOUT,
      );
      expect((error as HttpException).getResponse()).toEqual({
        detail:
          'Music generation did not complete within 3 minutes. Current status: PROCESSING',
        title: 'Generation timeout',
      });
    }
    expect(
      created.ingredientCompletionService.waitForMultipleIngredientsCompletion,
    ).toHaveBeenCalledWith(['music-1'], 180_000, 3_000, expect.any(Array));
  });
  const musicBrief: ContentHarnessBrief = {
    appliedPacks: ['core-baseline'],
    packs: ['core-baseline'],
    metadata: { contentType: 'music', objective: 'awareness' },
    systemDirectives: ['Approved warm restrained expression'],
    styleDirectives: [],
    guardrails: [],
    evaluationCriteria: [],
    providerHints: [],
    sources: [],
  };

  it.each([
    [MODEL_KEYS.REPLICATE_META_MUSICGEN, ModelProvider.REPLICATE],
    [MODEL_KEYS.FAL_ELEVENLABS_MUSIC, ModelProvider.FAL],
    [MODEL_KEYS.MUREKA_V9, ModelProvider.MUREKA],
  ])(
    'propagates exact advisory text through routing, persistence and %s dispatch',
    async (model, provider) => {
      const created = createService(true);
      created.harnessGenerationService.resolveBrief.mockResolvedValue(
        musicBrief,
      );
      created.routerService.selectModel.mockResolvedValue({
        reason: 'fixture',
        selectedModel: model,
      });
      created.modelsService.findOne.mockResolvedValue({
        ...activeMusicModel,
        provider,
        endpoint: model,
      });
      const fal = vi.mockObject(FalService.prototype);
      fal.run.mockResolvedValue({
        audio: { url: 'https://fixture.example/audio.mp3' },
      });
      const mureka = vi.mockObject(MurekaService.prototype);
      mureka.isConfigured.mockReturnValue(true);
      mureka.generateSong.mockResolvedValue({
        audioUrl: 'https://fixture.example/audio.mp3',
        taskId: 'mureka-fixture',
      });
      const replicate = vi.mockObject(ReplicateService.prototype);
      replicate.runModel.mockResolvedValue('replicate-fixture');
      const builder = vi.mockObject(PromptBuilderService.prototype);
      builder.buildPrompt.mockImplementation(async (_model, params) => ({
        input: { prompt: params.prompt },
      }));
      const registry = new MusicGenerationProviderRegistryService(
        new FalMusicGenerationProviderAdapter(fal),
        new MurekaMusicGenerationProviderAdapter(mureka),
        new ReplicateMusicGenerationProviderAdapter(builder, replicate),
        asPrismaService({}),
      );
      created.musicProviderRegistry.generate.mockImplementation(
        registry.generate.bind(registry),
      );
      created.musicProviderRegistry.assertSupported.mockImplementation(
        registry.assertSupported.bind(registry),
      );
      created.musicProviderRegistry.providerFor.mockImplementation(
        registry.providerFor.bind(registry),
      );
      const dto = buildDto({
        autoSelectModel: true,
        style: 'jazz',
        lyrics: 'My explicit lyrics',
        instrumental: false,
        requestedSkillSlugs: ['sound'],
      });
      await created.service.generateMusic(user, dto, request);
      const composed = buildMediaPromptFromHarness(
        'Generate happy background music (style: jazz)',
        musicBrief,
      );
      const effective = `${composed}\nSKILL`;
      expect(
        created.harnessGenerationService.resolveBrief,
      ).toHaveBeenCalledExactlyOnceWith({
        userId: 'user-1',
        organizationId: 'org-1',
        brandId: 'brand-from-user',
        isApiKey: undefined,
        apiKeyId: undefined,
        scopes: undefined,
        contentType: 'music',
        surface: 'media',
        topic: 'Generate happy background music (style: jazz)',
        includeContentMemory: true,
      });
      expect(
        created.skillRuntime.applyAuthorizedSkillPrompt,
      ).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          prompt: composed,
          modality: 'audio',
          requestedSkillSlugs: ['sound'],
        }),
      );
      expect(created.routerService.selectModel).toHaveBeenCalledWith(
        expect.objectContaining({ prompt: effective }),
      );
      expect(created.promptsService.create).toHaveBeenCalledWith(
        expect.objectContaining({ original: effective }),
      );
      expect(created.sharedService.createMediaDocuments).toHaveBeenCalledWith(
        user,
        expect.objectContaining({ generationPrompt: effective }),
      );
      expect(created.musicProviderRegistry.generate).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: effective,
          createMusicDto: expect.objectContaining({
            text: effective,
            seed: 42,
          }),
        }),
      );
      if (provider === ModelProvider.FAL) {
        expect(fal.run).toHaveBeenCalledWith(
          model,
          {
            prompt: `${effective}\n\nLyrics:\nMy explicit lyrics`,
            force_instrumental: false,
            music_length_ms: 10000,
          },
          undefined,
        );
      } else if (provider === ModelProvider.MUREKA) {
        expect(mureka.generateSong).toHaveBeenCalledWith({
          prompt: effective,
          instrumental: false,
          lyrics: 'My explicit lyrics',
        });
      } else {
        expect(builder.buildPrompt).toHaveBeenCalledWith(
          model,
          expect.objectContaining({
            prompt: effective,
            seed: 42,
            duration: 10,
          }),
        );
        expect(replicate.runModel).toHaveBeenCalledWith(
          model,
          { prompt: effective },
          undefined,
        );
      }
      expect(dto.lyrics).toBe('My explicit lyrics');
      expect(dto.instrumental).toBe(false);
    },
  );

  it('forwards API actors and rejects unauthorized brands before routing, credits or dispatch', async () => {
    const created = createService();
    const actor = {
      ...user,
      isApiKey: true,
      apiKeyId: 'key-1',
      scopes: ['brand:read'],
    };
    const rejected = new BadRequestException('foreign brand');
    created.harnessGenerationService.resolveBrief.mockRejectedValue(rejected);
    await expect(
      created.service.generateMusic(
        actor,
        buildDto({ autoSelectModel: true, brandId: 'foreign-brand' }),
        buildBilledRequest(7),
      ),
    ).rejects.toBe(rejected);
    expect(created.harnessGenerationService.resolveBrief).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        isApiKey: true,
        apiKeyId: 'key-1',
        scopes: ['brand:read'],
        brandId: 'foreign-brand',
      }),
    );
    expect(created.routerService.selectModel).not.toHaveBeenCalled();
    expect(created.modelsService.findOne).not.toHaveBeenCalled();
    expect(created.promptsService.create).not.toHaveBeenCalled();
    expect(
      created.creditsUtilsService.bindReservationOutput,
    ).not.toHaveBeenCalled();
    expect(created.musicProviderRegistry.generate).not.toHaveBeenCalled();
  });

  it('skips harness without a brand and preserves unavailable and rejected skill behavior', async () => {
    const created = createService();
    await created.service.generateMusic(
      { ...user, brandId: '' },
      buildDto(),
      request,
    );
    expect(
      created.harnessGenerationService.resolveBrief,
    ).not.toHaveBeenCalled();
    await expect(
      created.service.generateMusic(
        user,
        buildDto({ requestedSkillSlugs: ['missing'] }),
        request,
      ),
    ).rejects.toThrow('Selected skills are unavailable');
    const skilled = createService(true);
    skilled.skillRuntime.applyAuthorizedSkillPrompt.mockRejectedValue(
      new BadRequestException('Invalid skill slug'),
    );
    await expect(
      skilled.service.generateMusic(
        user,
        buildDto({ requestedSkillSlugs: ['INVALID'] }),
        request,
      ),
    ).rejects.toThrow('Invalid skill slug');
    expect(skilled.musicProviderRegistry.generate).not.toHaveBeenCalled();
  });

  it('dispatches additional music outputs concurrently while preserving output ordering', async () => {
    const created = createService();

    let activeAdditional = 0;
    let maxConcurrentAdditional = 0;
    let releaseSecond!: () => void;
    let thirdStarted!: () => void;
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    const thirdStartedPromise = new Promise<void>((resolve) => {
      thirdStarted = resolve;
    });

    let generateCalls = 0;
    created.musicProviderRegistry.generate.mockImplementation(async () => {
      generateCalls += 1;
      const call = generateCalls;
      if (call === 1) {
        return { externalId: 'ext-1', provider: 'replicate' };
      }
      activeAdditional += 1;
      maxConcurrentAdditional = Math.max(
        maxConcurrentAdditional,
        activeAdditional,
      );
      if (call === 2) {
        await secondGate;
      } else if (call === 3) {
        thirdStarted();
      }
      activeAdditional -= 1;
      return { externalId: `ext-${call}`, provider: 'replicate' };
    });

    created.ingredientCompletionService.waitForMultipleIngredientsCompletion.mockResolvedValue(
      [{ id: 'music-1', status: IngredientStatus.GENERATED }],
    );

    const generationPromise = created.service.generateMusic(
      user,
      buildDto({ outputs: 3, waitForCompletion: true }),
      request,
    );

    await thirdStartedPromise;
    expect(maxConcurrentAdditional).toBe(2);
    releaseSecond();

    await generationPromise;
    expect(
      created.ingredientCompletionService.waitForMultipleIngredientsCompletion,
    ).toHaveBeenCalledWith(
      ['music-1', 'music-2', 'music-3'],
      expect.any(Number),
      expect.any(Number),
      expect.any(Object),
    );
  });

  it('releases a bound credit hold when finalizing a returned music output fails', async () => {
    const created = createService();
    created.musicProviderRegistry.generate.mockResolvedValue({
      externalId: 'fal-job-1',
      outputUrl: 'https://fal.media/audio/output.mp3',
    });
    created.webhooksService.processMediaForIngredient.mockRejectedValue(
      new Error('Failed to download provider audio'),
    );

    const billingRequest = buildBilledRequest(7);

    await created.service.generateMusic(
      user,
      buildDto({ outputs: 1 }),
      billingRequest,
    );

    expect(created.boundHolds.get('music-1')?.status).toBe('RELEASED');
    expect(created.creditsUtilsService.releaseReservation).toHaveBeenCalledWith(
      {
        organizationId: user.organizationId,
        reason: 'release',
        reservationId: 'hold-music-1',
      },
    );
  });
});
