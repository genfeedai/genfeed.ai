import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { noCharacterAdmission } from '@api/collections/personas/utils/character-admission.util';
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
import type { VideoGenerationContext } from '@api/collections/videos/services/video-generation.types';
import { VideoGenerationCompletionService } from '@api/collections/videos/services/video-generation-completion.service';
import { VideoGenerationCreditsService } from '@api/collections/videos/services/video-generation-credits.service';
import { VideoGenerationExecutionService } from '@api/collections/videos/services/video-generation-execution.service';
import { VideoGenerationPreparationService } from '@api/collections/videos/services/video-generation-preparation.service';
import { VideoGenerationProviderDispatchService } from '@api/collections/videos/services/video-generation-provider-dispatch.service';
import { VideoReferenceUrlService } from '@api/collections/videos/services/video-reference-url.service';
import type { RequestWithContext as ExpressRequest } from '@api/common/middleware/request-context.middleware';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import { assertRedactedVideoGenerationBriefEvidence } from '@api/services/generation-brief/redact-generation-brief-evidence';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import inputSchema from '@api/services/prompt-builder/builders/replicate/fixtures/kling-v4.5-preview.input.json';
import { buildGenericVideoPrompt } from '@api/services/prompt-builder/builders/replicate/replicate-generic-video.util';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import type {
  GenerationKind,
  GenerationKindAccessService,
} from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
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
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const ORG = 'org-1';
const FOREIGN_ORG = 'org-foreign';
const BRAND = 'brand-resolved';
const CDN = 'https://cdn.genfeed.ai';
const FAL_KEY = 'fal/minimax/h3/text-to-video';
const FAL_ENDPOINT = 'minimax/h3/text-to-video';
const FAL_KLING = 'fal/kling/v4.5-preview/text-to-video';
const BATCH_MODEL = MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_4_5;
const KLING = MODEL_KEYS.KLINGAI_V2;
const MINIMAX = MODEL_KEYS.REPLICATE_MINIMAX_H3;
const PRUNAAI = MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO;
const DEFERRED = { creditsConfig: { deferred: true } };

type Row = Record<string, unknown> & { id: string };
type Video = Row & {
  generationHarness: Record<string, unknown>;
  metadata: { externalId?: string; externalProvider?: string; id: string };
  providerData: Record<string, unknown>;
};
type Job = {
  input: Record<string, unknown>;
  model: string;
  provider: 'fal' | 'klingai' | 'replicate';
  /** The videos as they were stored when the provider got the job. */
  stored: Video[];
};
type Registration = Record<string, unknown> & {
  endpoint: string;
  provider: ModelProvider;
};

const userOf = (organizationId = ORG): User =>
  ({
    brandId: 'brand-from-token',
    id: 'auth-user-1',
    organizationId,
    userId: 'user-1',
  }) as unknown as User;

const requestWith = (overrides: Record<string, unknown> = {}): ExpressRequest =>
  ({
    originalUrl: '/api/videos',
    params: {},
    query: {},
    ...overrides,
  }) as unknown as ExpressRequest;

const imageUrl = (id: string) => `${CDN}/ingredients/images/${id}`;
const videoUrl = (id: string) =>
  `https://s3.example.com/videos/${id}?signed=true`;
const audioUrl = (key: string) => `https://media.example/${key}`;

const adPreset = (
  dialogue: string,
  roles: Array<[token: string, role: string]>,
) => ({
  params: {
    aspectRatio: '9:16',
    dialogue,
    lensMm: 24,
    qualityLook: 'Phone selfie',
    referenceRoles: roles.map(([token, role]) => ({ role, token })),
  },
  presetId: adPresetId(AD_PRESETS[0].key),
});

/**
 * The generation stages on in-memory storage. Preparation, quoting, dispatch
 * and completion are the real services; providers, tables and queues only keep
 * what they are given.
 */
function createWorld() {
  const videos: Video[] = [];
  const jobs: Job[] = [];
  const prompts: Row[] = [];
  const promptParams: Array<Record<string, unknown>> = [];
  const enhancements: Array<Record<string, unknown>> = [];
  const quotes: Array<{ asked: Partial<CreateVideoDto>; evidence: unknown }> =
    [];
  const polls: Array<Record<string, unknown>> = [];
  const invalidatedTags: string[][] = [];
  const crunJobs: unknown[][] = [];
  const charges: unknown[] = [];
  const library: Row[] = [];
  const claims = new Map<string, string[]>();
  const registry = new Map<string, Registration>();
  /** What the provider answers next; after that, a new job id. */
  const answers: Array<string | null | Error> = [];
  const world = {
    /** What a stage throws when the test breaks it. */
    broken: {} as Partial<
      Record<'brand' | 'completion' | 'storage', HttpException>
    >,
    buildPrompt: (
      _params: Record<string, unknown>,
    ): Record<string, unknown> => ({ prompt: 'built-prompt' }),
    character: noCharacterAdmission(),
    enhance: (prompt: string) => prompt,
    isClaimLost: false,
    kindsOff: [] as GenerationKind[],
    lostCharacters: new Set<string>(),
    privateModels: new Map<string, string>(),
    select: (_asked: {
      hasImageInput?: boolean;
      resolution?: string;
    }): Record<string, unknown> => ({ selectedModel: KLING }),
  };

  const fits = (value: unknown, wanted: unknown) =>
    wanted === undefined ||
    ((wanted as { in?: unknown[] } | null)?.in?.includes(value) ??
      value === wanted);
  const matches = (row: Row, query: Record<string, unknown>) =>
    (['category', 'id', 'organizationId', 'status'] as const).every((field) =>
      fits(row[field], query[field]),
    ) && fits(Boolean(row.isDeleted), query.isDeleted);
  const findIn = (rows: Row[]) => async (query: Record<string, unknown>) =>
    rows.find((row) => matches(row, query)) ?? null;

  const submit = async (
    provider: Job['provider'],
    model: string,
    input: Job['input'],
  ) => {
    jobs.push({ input, model, provider, stored: structuredClone(videos) });
    const answer = answers.length ? answers.shift() : `job-${jobs.length}`;
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const unused = {} as never;
  const logger = createMockLogger();

  const sharedService = {
    createMediaDocuments: async (user: User, data: Record<string, unknown>) => {
      if (world.broken.storage) throw world.broken.storage;
      const id = `video-${videos.length + 1}`;
      const metadata = { id: `metadata-${videos.length + 1}` };
      const video = {
        ...data,
        id,
        metadata,
        organizationId: user.organizationId,
        status: IngredientStatus.PROCESSING,
      } as unknown as Video;
      videos.push(video);
      return { ingredientData: { id }, metadataData: metadata };
    },
  };
  const metadataService = {
    patch: async (id: string, change: object) => {
      const video = videos.find(({ metadata }) => metadata.id === id);
      for (const [key, value] of Object.entries(change))
        if (video && value !== undefined)
          Object.assign(video.metadata, { [key]: value });
    },
  };
  const videosService = {
    findOne: findIn(videos),
    patch: async (id: string, change: object) => {
      Object.assign(videos.find((video) => video.id === id) ?? {}, change);
    },
  };
  const ingredientsService = {
    findOne: findIn(library),
    prisma: {
      preset: {
        findFirst: async () => ({ config: { adPreset: AD_PRESETS[0] } }),
      },
    },
  };
  const configService = {
    cdnUrl: CDN,
    ingredientsEndpoint: `${CDN}/ingredients`,
  };
  const modelsService = { findOne: async () => ({ cost: 10 }) };

  const preparationService = new VideoGenerationPreparationService(
    new VideoReferenceUrlService(
      { findOne: async () => null } as never,
      configService as never,
      ingredientsService as never,
      logger as never,
    ),
    {
      findOne: async () => {
        if (world.broken.brand) throw world.broken.brand;
        return {
          defaultVideoModel: KLING,
          description: 'desc',
          id: BRAND,
          label: 'Brand',
          organizationId: ORG,
          primaryColor: '#fff',
          secondaryColor: '#000',
          text: 'text',
        };
      },
    } as never,
    configService as never,
    {
      copyInS3: async () => undefined,
      getPresignedDownloadUrl: async (id: string, folder: string) =>
        `https://s3.example.com/${folder}/${id}?signed=true`,
      getPresignedDownloadUrlForObjectKey: async (key: string) => audioUrl(key),
    } as never,
    ingredientsService as never,
    logger,
    {
      validateModelForOrg: async (model: string, organizationId: string) => {
        const modelOwner = world.privateModels.get(model);
        if (modelOwner && modelOwner !== organizationId)
          throw new ForbiddenException('Model belongs to someone else');
        return registry.get(model);
      },
    } as never,
    testMediaTaskModel(),
    {
      resolveCharacterHandles: async () => ({
        characters: [],
        resolvedIngredientIds: [],
        unresolvedHandles: [],
      }),
      resolveCharacterReferences: async (asked: {
        brandId: string;
        ingredientIds: string[];
      }) => {
        if (
          asked.brandId === BRAND &&
          asked.ingredientIds.some((id) => world.lostCharacters.has(id))
        )
          throw new NotFoundException('Reference image');
        return world.character;
      },
    } as never,
    {
      buildPrompt: async (_model: string, params: Record<string, unknown>) => {
        promptParams.push(params);
        return {
          input: world.buildPrompt(params),
          templateUsed: 'template',
          templateVersion: '1.0.0',
        };
      },
    } as never,
    {
      create: async (data: Record<string, unknown>) => {
        const prompt = { ...data, id: `prompt-${prompts.length + 1}` };
        prompts.push(prompt);
        return prompt;
      },
      findOne: findIn(prompts),
    } as never,
    {
      getDefaultModel: async () => KLING,
      selectModel: async (asked: object) => world.select(asked),
    } as never,
    sharedService as never,
    {
      enhance: async (input: {
        brandId: string;
        harness?: boolean;
        prompt: string;
      }) => {
        enhancements.push(input);
        const isOff = input.harness === false;
        return {
          appliedPacks: [],
          brandId: input.brandId,
          enhancedPrompt: isOff ? input.prompt : world.enhance(input.prompt),
          originalPrompt: input.prompt,
          source: input.harness === undefined ? 'default' : 'request',
          status: isOff ? 'skipped' : 'applied',
        };
      },
    } as never,
  );

  class RecordedCredits extends VideoGenerationCreditsService {
    override async ensureDeferredCredits(
      ...args: Parameters<
        VideoGenerationCreditsService['ensureDeferredCredits']
      >
    ) {
      quotes.push({ asked: args[0], evidence: args[5] });
      return super.ensureDeferredCredits(...args);
    }
  }
  const creditsService = new RecordedCredits(
    {
      checkOrganizationCreditsAvailable: async () => true,
      deductCreditsFromOrganization: async (...charge: unknown[]) => {
        charges.push(charge);
      },
      getOrganizationCreditsBalance: async () => 1_000,
    } as never,
    modelsService as never,
    {
      isByokActiveForProvider: async () => false,
      resolveApiKey: async () => undefined,
    } as never,
    testModelCreditQuote(modelsService as never, 'replicate'),
  );

  const dispatchClaims = {
    bindOutputs: async () => undefined,
    claim: async (context: VideoGenerationContext) => {
      const { sourceActionId } = context.createVideoDto;
      if (world.isClaimLost) return false;
      if (sourceActionId)
        claims.set(sourceActionId, context.pendingIngredientIds);
      return true;
    },
    findReplay: async (_organizationId: string, sourceActionId: string) => {
      const ingredientIds = claims.get(sourceActionId);
      return ingredientIds ? { ingredientIds } : null;
    },
    markSubmissionStarted: async () => undefined,
    releaseFailed: async () => undefined,
  };
  const executionService = new VideoGenerationExecutionService(
    { record: async () => ({ id: 'activity' }) } as never,
    {
      handleFailedVideoGeneration: async (_videos: unknown, id: string) => {
        await videosService.patch(id, { status: IngredientStatus.FAILED });
      },
    } as never,
    {
      bindOutput: async () => undefined,
      hasPool: () => false,
      releaseOutput: async () => 'no-hold',
      releasePool: async () => undefined,
    } as never,
    logger,
    metadataService as never,
    new VideoGenerationProviderDispatchService(
      new KlingAiVideoGenerationProviderAdapter({
        queueGenerateTextToVideo: (prompt: string) =>
          submit('klingai', KLING, { prompt }),
      } as never),
      new FalVideoGenerationProviderAdapter({
        submitQueuedMedia: (endpoint: string, input: Job['input']) =>
          submit('fal', endpoint, input),
      } as never),
      new ReplicateVideoGenerationProviderAdapter({
        generateTextToVideo: (model: string, input: Job['input']) =>
          submit('replicate', model, input),
      } as never),
      new HiggsFieldVideoGenerationProviderAdapter(unused),
      new HeyGenVideoGenerationProviderAdapter(unused),
      new BeatApiVideoGenerationProviderAdapter(unused),
      new FliqVideoGenerationProviderAdapter(unused),
      new VoyagerVideoGenerationProviderAdapter(unused),
    ),
    new VideoGenerationPollSchedulerService(
      {
        schedule: async (poll: Record<string, unknown>) => {
          polls.push(poll);
          return 'poll-job';
        },
      } as never,
      { schedule: async () => undefined } as never,
      { schedule: async () => undefined } as never,
      { schedule: async () => undefined } as never,
      logger,
    ),
    sharedService as never,
    videosService as never,
    { publishBackgroundTaskUpdate: async () => undefined } as never,
    { processMediaForIngredient: async () => undefined } as never,
    {
      open: async () => undefined,
      recordAccepted: async () => undefined,
    } as never,
    dispatchClaims as never,
  );
  const completionService = new VideoGenerationCompletionService(
    { addGeneratedIngredient: async () => undefined } as never,
    {
      invalidateByTags: async (tags: string[]) => {
        if (world.broken.completion) throw world.broken.completion;
        invalidatedTags.push(tags);
        return 0;
      },
    } as never,
    unused,
    logger,
    videosService as never,
    unused,
  );
  const service = new VideoGenerationService(
    {
      assertGenerationKindAllowed: (organizationId, ...kinds) =>
        generationKindsWithOff(...world.kindsOff).assertGenerationKindAllowed(
          organizationId,
          ...kinds,
        ),
    } as GenerationKindAccessService,
    completionService,
    creditsService,
    executionService,
    preparationService,
    videosService as never,
    {
      generate: async (...job: unknown[]) => {
        crunJobs.push(job);
        return { data: { id: 'crun-video' } };
      },
    } as never,
    dispatchClaims as never,
  );

  return Object.assign(world, {
    answers,
    charges,
    claims,
    crunJobs,
    enhancements,
    /** Asks for a video as a person of the test organization would. */
    generate: (
      dto: Partial<CreateVideoDto> = {},
      {
        onLinked,
        request = requestWith(),
        user = userOf(),
      }: {
        onLinked?: (id: string) => Promise<void>;
        request?: ExpressRequest;
        user?: User;
      } = {},
    ) =>
      service.generateVideo(
        user,
        {
          height: 1080,
          model: KLING,
          text: 'a sunset over the ocean',
          width: 1920,
          ...dto,
        } as CreateVideoDto,
        request,
        onLinked,
      ),
    invalidatedTags,
    jobs,
    /** Stores library media the request may refer to. */
    own: (id: string, row: Record<string, unknown> = {}) => {
      library.push({
        category: IngredientCategory.IMAGE,
        id,
        organizationId: ORG,
        status: IngredientStatus.GENERATED,
        ...row,
      });
    },
    polls,
    promptParams,
    prompts,
    quotes,
    registry,
    videos,
  });
}
type World = ReturnType<typeof createWorld>;

/** Nothing was saved, quoted or sent for the request. */
const expectNothingStarted = (world: World) =>
  expect({
    jobs: world.jobs,
    prompts: world.prompts,
    quotes: world.quotes,
    videos: world.videos,
  }).toEqual({ jobs: [], prompts: [], quotes: [], videos: [] });

const statusesOf = ({ videos }: World) => videos.map(({ status }) => status);

const VIDEO = { category: IngredientCategory.VIDEO };
const AUDIO = { category: IngredientCategory.VOICE };

describe('VideoGenerationService', () => {
  it('sends an explicit Crun model to Crun and refuses what Crun cannot take', async () => {
    const world = createWorld();
    const crun = { model: 'crun/kling/v2-5-turbo-pro', text: 'bird' };

    await expect(world.generate(crun)).resolves.toEqual({
      data: { id: 'crun-video' },
    });
    await expect(
      world.generate(crun, { onLinked: async () => undefined }),
    ).rejects.toMatchObject({ response: { code: 'CRUN_INVALID_INPUT' } });
    await expect(
      world.generate({ ...crun, adPreset: adPreset('Synthetic', []) } as never),
    ).rejects.toMatchObject({ response: { code: 'UNSUPPORTED_MODEL' } });

    expect(world.crunJobs).toMatchObject([[userOf(), crun, requestWith()]]);
    expectNothingStarted(world);
  });

  describe('Kling 4.5 on the logical model', () => {
    const withKling = () => {
      const world = createWorld();
      world.registry.set(FAL_KLING, {
        category: ModelCategory.VIDEO,
        endpoint: FAL_KLING.slice(4),
        provider: ModelProvider.FAL,
      });
      world.own('start');
      world.own('end');
      return world;
    };

    it.each([true, false])(
      'keeps sound and both frames with harness %s',
      async (harness) => {
        const world = withKling();

        await world.generate({
          duration: 10,
          endFrame: 'end',
          harness,
          model: FAL_KLING,
          references: ['start'],
          resolution: '1080p',
          sounds: ['waves'],
          speech: 'Come aboard.',
        });

        expect(world.jobs).toMatchObject([
          {
            input: {
              duration: 10,
              end_image_url: imageUrl('end'),
              resolution: '1080p',
              start_image_url: imageUrl('start'),
            },
            model: 'kling/v4.5-preview/image-to-video',
            provider: 'fal',
          },
        ]);
        expect(world.jobs[0]?.input.prompt).toContain('waves');
        expect(world.jobs[0]?.input.prompt).toContain('Come aboard.');
      },
    );

    const longDraft = {
      duration: 45,
      height: 1920,
      model: FAL_KLING,
      resolution: '480p',
      width: 1080,
    } as const;

    it('sends a 45 second vertical 480p clip to the provider (#14419)', async () => {
      const world = withKling();

      await world.generate(longDraft);

      expect(world.jobs).toMatchObject([
        {
          input: { aspect_ratio: '9:16', duration: 45, resolution: '480p' },
          model: 'kling/v4.5-preview/text-to-video',
          provider: 'fal',
        },
      ]);
      expect(statusesOf(world)).toEqual([IngredientStatus.PROCESSING]);
    });

    it('says the provider is out of credit instead of failing without a reason (#14419)', async () => {
      const world = withKling();
      world.answers.push(new FalOutOfCreditError({ isCustomerKey: false }));

      await expect(world.generate(longDraft)).rejects.toMatchObject({
        response: { title: 'Provider out of credit' },
      });
      expect(statusesOf(world)).toEqual([IngredientStatus.FAILED]);
    });

    it('refuses a silent video before anything starts', async () => {
      const world = withKling();

      await expect(
        world.generate({ isAudioEnabled: false, model: FAL_KLING }),
      ).rejects.toThrow('always generates sound');
      expectNothingStarted(world);
    });
  });

  describe('a registered model with native sound and no audio switch', () => {
    const model = 'kwaivgi/kling-v4.5-preview';
    function approvedVideo() {
      const world = createWorld();
      world.registry.set(model, {
        category: ModelCategory.VIDEO,
        endpoint: model,
        hasAudioToggle: false,
        hasSpeech: true,
        provider: ModelProvider.REPLICATE,
        providerInputSchema: inputSchema,
      });
      world.buildPrompt = (params) => ({
        ...buildGenericVideoPrompt(params as never, params.prompt as string),
      });
      world.own('start');
      world.own('end');
      return world;
    }

    it.each([
      { isAudioEnabled: false },
      { duration: 46 },
      { resolution: '720p' },
      { aspectRatio: '4:3' },
      { endFrame: 'end' },
      { references: ['missing'] },
      { endFrame: 'missing', references: ['start'] },
    ])('refuses %j before credits are held', async (settings) => {
      const world = approvedVideo();

      await expect(
        world.generate({ model, ...settings }),
      ).rejects.toMatchObject({ status: 400 });
      expect([world.quotes, world.jobs]).toEqual([[], []]);
    });

    it('sends the frames and the sound direction with the harness off', async () => {
      const world = approvedVideo();

      await world.generate({
        aspectRatio: '21:9',
        duration: 10,
        endFrame: 'end',
        harness: false,
        model,
        references: ['start'],
        resolution: '1080p',
        sounds: ['waves'],
        speech: 'Come aboard.',
      });

      expect(world.jobs.map(({ input }) => input)).toEqual([
        {
          aspect_ratio: '21:9',
          duration: 10,
          end_image: imageUrl('end'),
          prompt:
            'a sunset over the ocean\nSound: waves\nDialogue: Come aboard.',
          resolution: '1080p',
          start_image: imageUrl('start'),
        },
      ]);
    });
  });

  describe('ad presets', () => {
    it('sends the exact dialogue with the attached audio', async () => {
      const world = createWorld();
      world.own('person');
      world.own('location');
      world.own('driver', { ...VIDEO, metadata: { duration: 6.2 } });
      world.own('voice', {
        ...AUDIO,
        metadata: { duration: 6.2 },
        s3Key: 'stored/voice',
      });
      const dialogue = 'SYNTHETIC dialogue.\nKeep "every" word!';

      await world.generate({
        adPreset: adPreset(dialogue, [
          ['@Image1', 'person'],
          ['@Image2', 'location'],
          ['@Video1', 'facial_driver'],
          ['@Audio1', 'voiceover'],
        ]),
        audioReferences: ['voice'],
        model: MINIMAX,
        references: ['person', 'location'],
        text: undefined,
        videoReferences: ['driver'],
      } as never);

      expect(world.jobs).toHaveLength(1);
      const input = world.jobs[0]?.input as Record<string, unknown> & {
        prompt: string;
      };
      expect(input).toMatchObject({
        duration: 7,
        reference_audio_urls: [audioUrl('stored/voice')],
        reference_image_urls: [imageUrl('person'), imageUrl('location')],
        reference_video_urls: [videoUrl('driver')],
      });
      expect(input.prompt.split(dialogue)).toHaveLength(2);
      expect(input.prompt).toContain('no unchanged-audio guarantee');
      expect(input).not.toHaveProperty('first_frame_image');
      expect(input).not.toHaveProperty('last_frame_image');
      expect(input).not.toHaveProperty('generate_audio');
      expect(world.enhancements).toMatchObject([
        { brandMode: 'raw', harness: false },
      ]);
    });

    it('refuses missing dialogue before anything starts', async () => {
      const world = createWorld();
      world.own('person');
      world.own('voice', { ...AUDIO, metadata: { duration: 5 } });

      await expect(
        world.generate({
          adPreset: adPreset('', [
            ['@Image1', 'person'],
            ['@Audio1', 'voiceover'],
          ]),
          audioReferences: ['voice'],
          model: MINIMAX,
          references: ['person'],
        } as never),
      ).rejects.toMatchObject({ response: { code: 'MISSING_DIALOGUE' } });
      expectNothingStarted(world);
    });
  });

  describe('source-video edit', () => {
    const KLING_FLASH = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH;

    it('refuses a model that cannot edit a video before anything starts', async () => {
      const world = createWorld();

      await expect(
        world.generate({ model: MINIMAX, sourceVideoId: 'source' }),
      ).rejects.toThrow('Source-video editing requires a supported edit model');
      expectNothingStarted(world);
    });

    it('takes length and size from the clip and quotes its seconds next to the output', async () => {
      const world = createWorld();
      world.registry.set(KLING_FLASH, {
        endpoint: KLING_FLASH,
        provider: ModelProvider.REPLICATE,
      });
      world.own('source', {
        ...VIDEO,
        brandId: BRAND,
        metadata: {
          duration: 5,
          extension: MetadataExtension.MP4,
          height: 1280,
          size: 1_000_000,
          width: 720,
        },
        s3Key: 'video/source',
      });

      await world.generate({
        duration: 12,
        model: KLING_FLASH,
        sourceVideoId: 'source',
      });

      expect(world.quotes).toMatchObject([
        {
          asked: {
            duration: 5,
            height: 1280,
            referenceUse: 'identity',
            width: 720,
          },
          evidence: { inputDuration: 5 },
        },
      ]);
      expect(world.jobs).toHaveLength(1);
    });
  });

  describe('a model picked by Auto', () => {
    const auto = { autoSelectModel: true, model: undefined };

    it('stores why it was picked, and nothing when the request named it', async () => {
      const world = createWorld();
      const autoModel = { prioritize: 'balanced', reasons: ['past_results'] };
      world.select = () => ({ autoModel, selectedModel: KLING });

      await world.generate(auto);
      await world.generate();

      expect(
        world.videos.map((video) => video.generationHarness.autoModel),
      ).toEqual([autoModel, undefined]);
    });

    it('quotes and generates at the resolution it chose', async () => {
      const world = createWorld();
      const model = MODEL_KEYS.REPLICATE_ALIBABA_WAN_3;
      world.registry.set(model, {
        endpoint: model,
        provider: ModelProvider.REPLICATE,
      });
      world.select = () => ({ resolution: '720p', selectedModel: model });

      await world.generate({ ...auto, duration: 30 });

      expect(world.quotes).toMatchObject([
        { asked: { duration: 30, resolution: '720p' } },
      ]);
      expect(world.jobs).toMatchObject([
        { input: { resolution: '720p' }, model },
      ]);
    });

    it.each([
      ['a first picture', { references: ['frame'] }],
      ['a named resolution', { resolution: '768p' }],
    ])('fits %s', async (_label, asked) => {
      const world = createWorld();
      world.own('frame');
      world.select = ({ hasImageInput, resolution }) => ({
        selectedModel: hasImageInput || resolution === '768p' ? MINIMAX : KLING,
      });

      await world.generate({ ...auto, ...asked });
      await world.generate(auto);

      expect(world.videos.map(({ model }) => model)).toEqual([MINIMAX, KLING]);
    });
  });

  describe('prompt', () => {
    it('enhances once and stores the exact prompt the provider got', async () => {
      const world = createWorld();
      world.enhance = () => 'Track a red bicycle at dusk';

      await world.generate({ text: 'A bicycle' });

      expect(world.enhancements).toHaveLength(1);
      const sent = world.jobs[0]?.input.prompt;
      expect(sent).toContain('Track a red bicycle at dusk');
      expect(world.videos).toMatchObject([
        {
          generationHarness: {
            enhancedPrompt: sent,
            originalPrompt: 'A bicycle',
            status: 'applied',
          },
          generationPrompt: sent,
        },
      ]);
    });

    it('sends the words of the caller unchanged with the harness off', async () => {
      const world = createWorld();
      const prompt = '  Track THIS bicycle.\n';

      await world.generate({
        harness: false,
        style: 'cinematic',
        text: prompt,
      });

      expect(world.jobs.map(({ input }) => input.prompt)).toEqual([prompt]);
      expect(world.videos).toMatchObject([
        {
          generationHarness: {
            appliedPacks: [],
            enhancedPrompt: prompt,
            originalPrompt: prompt,
            status: 'skipped',
          },
          generationSource: 'generation-brief-exemption:raw_prompt_requested',
          providerData: { reason: 'raw_prompt_requested', status: 'exempted' },
        },
      ]);
    });

    it('tells the enhancement that the caller asked for no brand', async () => {
      const world = createWorld();

      await world.generate({ brandMode: 'raw', text: 'A bicycle' });

      expect(world.enhancements).toMatchObject([
        { brandMode: 'raw', prompt: 'A bicycle' },
      ]);
      expect(world.jobs).toHaveLength(1);
    });

    it('is stored for the brand it was written for, with its parts', async () => {
      const world = createWorld();
      const parts = {
        action: 'walking through rain',
        cameraMovement: 'slow push in',
        lighting: 'neon glow',
        subject: 'a courier',
      };

      await world.generate({ ...parts, brandId: 'brand-from-token' });

      expect(world.prompts).toMatchObject([
        {
          ...parts,
          brandId: BRAND,
          renderedPrompt: expect.any(String),
          renderTarget: 'prose',
        },
      ]);
    });

    it('is built from the subject and the action, and stored as built', async () => {
      const world = createWorld();
      world.registry.set(FAL_KEY, {
        endpoint: FAL_ENDPOINT,
        provider: ModelProvider.FAL,
      });
      const parts = {
        action: 'walking toward the camera',
        subject: 'a courier',
      };

      await world.generate({ ...parts, model: FAL_KEY });

      expect(world.promptParams).toMatchObject([parts]);
      expect(world.jobs).toMatchObject([{ input: { prompt: 'built-prompt' } }]);
      expect(world.videos).toMatchObject([
        { generationHarness: { enhancedPrompt: 'built-prompt' } },
      ]);
    });

    describe('saved earlier', () => {
      const promptId = testId('prompt');
      const save = (world: World, organizationId: string) =>
        world.prompts.push({
          id: promptId,
          organizationId,
          original: 'stored prompt',
        });

      it.each([
        ['the caller', ORG, ORG],
        ['anyone, without organizations', FOREIGN_ORG, ''],
      ])('is used when it belongs to %s', async (_case, promptOrg, userOrg) => {
        const world = createWorld();
        save(world, promptOrg);

        await world.generate(
          { promptId, text: undefined },
          { user: userOf(userOrg) },
        );

        expect(world.jobs).toHaveLength(1);
        expect(world.jobs[0]?.input.prompt).toContain('stored prompt');
      });

      it.each([
        ['is missing', undefined],
        ['belongs to someone else', FOREIGN_ORG],
      ])('answers 404 when it %s', async (_case, promptOrg) => {
        const world = createWorld();
        if (promptOrg) save(world, promptOrg);

        await expect(world.generate({ promptId })).rejects.toMatchObject({
          status: HttpStatus.NOT_FOUND,
        });
        expect([world.jobs, world.videos]).toEqual([[], []]);
      });
    });
  });

  describe('when video generation is off', () => {
    const refusal = { kind: 'video', status: 403 };

    it.each([
      ['a registered model', KLING],
      ['a Crun model', 'crun/some-video'],
    ])('refuses %s before anything starts', async (_, model) => {
      const world = createWorld();
      world.kindsOff.push('video');

      await expect(world.generate({ model })).rejects.toMatchObject(refusal);

      expectNothingStarted(world);
      expect(world.crunJobs).toEqual([]);
      expect(world.enhancements).toEqual([]);
    });

    it('still returns the video a provider already accepted', async () => {
      const world = createWorld();
      const card = {
        sourceActionId: 'generation-card',
        waitForCompletion: false,
      };
      await world.generate(card);
      world.kindsOff.push('video');

      await expect(world.generate(card)).resolves.toMatchObject({
        data: { id: 'video-1' },
      });
      expect(world.jobs).toHaveLength(1);
    });
  });

  describe('a request that was sent before', () => {
    const card = {
      sourceActionId: 'generation-card',
      waitForCompletion: false,
    };
    const unresolved = { response: { code: 'VIDEO_SUBMISSION_UNRESOLVED' } };
    const heldRequest = () =>
      requestWith({
        creditsConfig: { reservationId: 'hold', settlement: 'completion' },
      });
    const keepsHold = {
      creditsConfig: { isPoolReleaseDeferred: true, reservationId: 'hold' },
    };

    it('returns the video the provider accepted and sends nothing again', async () => {
      const world = createWorld();
      await world.generate(card);
      const request = heldRequest();

      await expect(world.generate(card, { request })).resolves.toMatchObject({
        data: { id: 'video-1' },
      });

      expect(world.jobs).toHaveLength(1);
      expect(world.videos).toHaveLength(1);
      expect(world.enhancements).toHaveLength(1);
      expect(request).toMatchObject(keepsHold);
    });

    it.each([
      ['has no provider job yet', { metadata: { id: 'metadata-1' } }],
      ['failed', { status: IngredientStatus.FAILED }],
      ['was deleted', { isDeleted: true }],
    ])(
      'is refused, keeping its hold, when its video %s',
      async (_case, change) => {
        const world = createWorld();
        await world.generate(card);
        Object.assign(world.videos[0] ?? {}, change);
        const before = structuredClone(world.videos);
        const request = heldRequest();

        await expect(world.generate(card, { request })).rejects.toMatchObject(
          unresolved,
        );

        expect(world.jobs).toHaveLength(1);
        expect(world.videos).toEqual(before);
        expect(request).toMatchObject(keepsHold);
      },
    );

    it('is refused, keeping the hold, when a simultaneous one got there first', async () => {
      const world = createWorld();
      world.isClaimLost = true;
      const request = heldRequest();

      await expect(world.generate(card, { request })).rejects.toMatchObject(
        unresolved,
      );

      expect(world.jobs).toEqual([]);
      expect(request).toMatchObject(keepsHold);
    });
  });

  describe('dispatch', () => {
    it('links the saved video, with its provider, before the provider gets the job', async () => {
      const world = createWorld();
      const linked: Array<[id: string, jobsSoFar: number]> = [];

      await world.generate(
        {},
        {
          onLinked: async (id) => {
            linked.push([id, world.jobs.length]);
          },
        },
      );

      expect(linked).toEqual([['video-1', 0]]);
      expect(world.jobs).toMatchObject([
        {
          stored: [
            { id: 'video-1', metadata: { externalProvider: 'klingai' } },
          ],
        },
      ]);
      expect(world.videos).toMatchObject([
        { metadata: { externalId: 'job-1' } },
      ]);
    });

    it('fails the saved video when it cannot be linked', async () => {
      const world = createWorld();

      await expect(
        world.generate(
          {},
          {
            onLinked: async () => {
              throw new Error('run linkage failed');
            },
          },
        ),
      ).rejects.toMatchObject({
        cause: { message: 'run linkage failed' },
        persistedVideoIngredientIds: ['video-1'],
      });

      expect(statusesOf(world)).toEqual([IngredientStatus.FAILED]);
      expect(world.jobs).toEqual([]);
    });

    it('refreshes the video lists and leaves charging to the settlement', async () => {
      const world = createWorld();

      await world.generate();

      expect(world.invalidatedTags).toEqual([['videos']]);
      expect(world.charges).toEqual([]);
    });

    it('answers 502 and fails the video when the provider takes no job', async () => {
      const world = createWorld();
      world.answers.push(null);

      await expect(world.generate()).rejects.toMatchObject({
        isFailureConfirmed: true,
        status: HttpStatus.BAD_GATEWAY,
      });

      expect(statusesOf(world)).toEqual([IngredientStatus.FAILED]);
      // The settlement charges on this refresh, so it must not happen.
      expect(world.invalidatedTags).toEqual([]);
    });

    it('gives every video of a batch its own place in the one job', async () => {
      const world = createWorld();
      world.answers.push('gen');

      await world.generate({ model: BATCH_MODEL, outputs: 3 });

      expect(world.jobs).toHaveLength(1);
      expect(world.videos.map(({ metadata }) => metadata.externalId)).toEqual([
        'gen_0',
        'gen_1',
        'gen_2',
      ]);
      expect(world.polls).toMatchObject(
        [0, 1, 2].map((outputIndex) => ({
          externalId: 'gen',
          ingredientId: `video-${outputIndex + 1}`,
          outputIndex,
        })),
      );
    });

    it('sends one job per video when the model has no batches', async () => {
      const world = createWorld();

      await world.generate({ outputs: 2 });

      expect(world.jobs).toHaveLength(2);
      expect(world.videos.map(({ metadata }) => metadata.externalId)).toEqual([
        'job-1',
        'job-2',
      ]);
    });

    it('keeps the accepted video and fails only the one the provider refused', async () => {
      const world = createWorld();
      world.answers.push('job-1', null);

      await expect(world.generate({ outputs: 2 })).rejects.toMatchObject({
        status: HttpStatus.BAD_GATEWAY,
      });

      expect(statusesOf(world)).toEqual([
        IngredientStatus.PROCESSING,
        IngredientStatus.FAILED,
      ]);
    });

    it('stores what each video was made from', async () => {
      const world = createWorld();
      world.own('first');
      world.own('last');
      world.own('clip', { ...VIDEO, metadata: { duration: 5 } });

      await world.generate({
        endFrame: 'last',
        model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO,
        outputs: 2,
        references: ['first'],
        videoReferences: ['clip'],
      });

      const made = {
        origin: IngredientOrigin.GENERATED,
        sourceIds: ['first', 'last', 'clip'],
      };
      expect(world.videos).toMatchObject([made, made]);
    });

    it.each([
      {
        model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO,
        outputs: 2,
        resolution: 'pro',
      },
      { model: BATCH_MODEL, outputs: 3, resolution: 'standard' },
      { model: MINIMAX, resolution: '2K' },
    ])(
      'sends no job for a variant without a reviewed price: %j',
      async (dto) => {
        const world = createWorld();
        const request = requestWith(structuredClone(DEFERRED));

        await expect(world.generate(dto, { request })).rejects.toMatchObject({
          persistedVideoIngredientIds: ['video-1'],
          response: { code: 'PRICING_UNAVAILABLE' },
        });

        expect(world.jobs).toEqual([]);
        expect(statusesOf(world)).toEqual([IngredientStatus.FAILED]);
        expect(request).toMatchObject(DEFERRED);
      },
    );
  });

  describe('model access', () => {
    it.each([
      ['refuses', ORG, 0],
      ['allows, without organizations,', '', 1],
    ])(
      '%s a model of another organization',
      async (_case, organizationId, sent) => {
        const world = createWorld();
        world.privateModels.set(KLING, FOREIGN_ORG);

        const result = world.generate({}, { user: userOf(organizationId) });

        if (sent) await result;
        else await expect(result).rejects.toBeInstanceOf(ForbiddenException);
        expect(world.jobs).toHaveLength(sent);
        expect(world.videos).toHaveLength(sent);
      },
    );

    it('refuses a model that makes no videos before anything starts', async () => {
      const world = createWorld();
      world.registry.set(KLING, {
        category: ModelCategory.IMAGE,
        endpoint: KLING,
        provider: ModelProvider.REPLICATE,
      });

      await expect(world.generate()).rejects.toMatchObject({ status: 400 });
      expectNothingStarted(world);
    });
  });

  describe('characters', () => {
    it.each([
      ['reference', { references: ['avatar'] }],
      ['end frame', { endFrame: 'avatar' }],
      [
        'edit source',
        {
          model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
          sourceVideoId: 'avatar',
        },
      ],
      ['video reference', { videoReferences: ['avatar'] }],
    ])(
      'refuses a character the brand lost as %s before anything starts',
      async (_role, dto) => {
        const world = createWorld();
        world.own('avatar');
        world.lostCharacters.add('avatar');

        await expect(world.generate(dto)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expectNothingStarted(world);
      },
    );

    it('reads a granted character from its owner and saves the video for the caller', async () => {
      const world = createWorld();
      world.registry.set(FAL_KEY, {
        endpoint: FAL_ENDPOINT,
        provider: ModelProvider.FAL,
      });
      world.own('avatar', { organizationId: 'org-owner' });
      world.character = {
        ...noCharacterAdmission(),
        availableAvatarIds: new Set(['avatar']),
        grantedAvatarOwners: new Map([['avatar', 'org-owner']]),
        personaId: 'persona-1',
      };

      await world.generate({ model: FAL_KEY, references: ['avatar'] });

      expect(JSON.stringify(world.jobs[0]?.input)).toContain(
        imageUrl('avatar'),
      );
      expect(world.videos).toMatchObject([
        { organizationId: ORG, personaId: 'persona-1' },
      ]);
    });
  });

  describe('references', () => {
    it.each([
      ['its own', {}, true],
      ["another organization's", { organizationId: FOREIGN_ORG }, false],
      ['a deleted', { isDeleted: true }, false],
    ])('sends %s picture to Fal: %s', async (_case, row, isSent) => {
      const world = createWorld();
      const id = testId('reference');
      world.own(id, row);
      world.registry.set(FAL_KEY, {
        endpoint: FAL_ENDPOINT,
        provider: ModelProvider.FAL,
      });

      await world.generate({ model: FAL_KEY, references: [id] });

      expect(world.promptParams).toMatchObject([
        { references: isSent ? [imageUrl(id)] : [] },
      ]);
      expect(world.jobs).toMatchObject([
        { model: FAL_ENDPOINT, provider: 'fal' },
      ]);
      expect(JSON.stringify(world.jobs[0]?.input).includes(id)).toBe(isSent);
    });

    it('sends a video as a link the provider can open', async () => {
      const world = createWorld();
      world.own('clip', { ...VIDEO, metadata: { duration: 8 } });
      const model = MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5;

      await world.generate({ model, videoReferences: ['clip'] });

      expect(world.jobs).toMatchObject([
        { input: { reference_videos: [videoUrl('clip')] }, model },
      ]);
    });
  });

  // Model-aware briefs (#3468): the redacted evidence is the only lasting
  // record of what was sent.
  describe('video brief', () => {
    it('sends pictures, a video and audio together and quotes the video seconds', async () => {
      const world = createWorld();
      world.own('frame');
      world.own('person');
      world.own('driver', { ...VIDEO, metadata: { duration: 5 } });
      world.own('voice', {
        ...AUDIO,
        metadata: { duration: 5 },
        s3Key: 'stored/voice',
      });

      await world.generate({
        audioReferences: ['voice'],
        model: MINIMAX,
        references: ['frame', 'person'],
        videoReferences: ['driver'],
      });

      expect(world.jobs).toMatchObject([
        {
          input: {
            reference_audio_urls: [audioUrl('stored/voice')],
            // The provider rejects a first frame next to audio (E006), so the
            // frame rides as a reference image.
            reference_image_urls: [imageUrl('frame'), imageUrl('person')],
            reference_video_urls: [videoUrl('driver')],
          },
          model: MINIMAX,
        },
      ]);
      expect(world.videos[0]?.sourceIds).toContain('voice');
      expect(world.quotes).toMatchObject([{ evidence: { inputDuration: 5 } }]);
    });

    it('sends the first and the last frame', async () => {
      const world = createWorld();
      world.own('first');
      world.own('last');

      await world.generate({
        endFrame: 'last',
        model: MINIMAX,
        references: ['first'],
      });

      expect(world.jobs).toMatchObject([
        {
          input: {
            first_frame_image: imageUrl('first'),
            last_frame_image: imageUrl('last'),
          },
        },
      ]);
    });

    it.each([
      [
        'audio the model cannot use',
        { audioReferences: ['voice'], model: PRUNAAI },
        'does not support audio references',
        0,
      ],
      [
        'audio of another organization',
        {
          audioReferences: ['foreign-voice'],
          model: MINIMAX,
          references: ['frame'],
        },
        'known duration from this organization',
        0,
      ],
      [
        'a picture that cannot be found',
        { model: MINIMAX, references: ['missing'] },
        '',
        1,
      ],
    ])(
      'refuses %s before anything starts',
      async (_case, dto, message, enhanced) => {
        const world = createWorld();
        world.own('frame');
        world.own('voice', { ...AUDIO, metadata: { duration: 5 } });
        world.own('foreign-voice', {
          ...AUDIO,
          metadata: { duration: 5 },
          organizationId: FOREIGN_ORG,
        });

        const error = await world.generate(dto).catch((caught) => caught);

        expect(error).toBeInstanceOf(HttpException);
        expect(error.getStatus()).toBe(HttpStatus.BAD_REQUEST);
        expect(JSON.stringify([error.message, error.getResponse()])).toContain(
          message,
        );
        expectNothingStarted(world);
        expect(world.enhancements).toHaveLength(enhanced);
      },
    );

    it.each([
      {
        evidence: {
          compilerId: 'minimax-h3-compiler',
          mediaKind: 'video',
          modelKey: MINIMAX,
          profileId: 'minimax-h3-capability',
          status: 'compiled',
        },
        model: MINIMAX,
        source: buildMinimaxH3GenerationSource(),
      },
      {
        evidence: {
          compilerId: 'prunaai-p-video-compiler',
          mediaKind: 'video',
          modelKey: PRUNAAI,
          profileId: 'prunaai-p-video-capability',
          status: 'compiled',
          surface: 'studio',
        },
        model: PRUNAAI,
        source: buildPrunaaiPVideoGenerationSource(),
      },
      {
        evidence: {
          compilerId: null,
          profileId: null,
          reason: 'unregistered_model',
          status: 'exempted',
          surface: 'studio',
        },
        model: 'unknown-provider/unknown-video',
        source: 'generation-brief-exemption:unregistered_model',
      },
    ])(
      'stores redacted evidence with each video of $model',
      async ({ evidence, model, source }) => {
        const world = createWorld();
        world.own('first');

        await world.generate({ model, outputs: 2, references: ['first'] });

        expect(world.videos).toHaveLength(2);
        for (const { generationSource, providerData } of world.videos) {
          expect(generationSource).toBe(source);
          expect(providerData).toMatchObject(evidence);
          expect(providerData).not.toHaveProperty('prompt');
          expect(providerData).not.toHaveProperty('dispatch');
          expect(JSON.stringify(providerData)).not.toMatch(/https?:\/\//);
          assertRedactedVideoGenerationBriefEvidence(providerData as never);
        }
      },
    );

    it('stores which wishes the model could not honor', async () => {
      const world = createWorld();

      await world.generate({
        blacklist: ['no watermark'],
        isBrandingEnabled: true,
        model: MINIMAX,
      });

      expect(world.videos[0]?.providerData).toMatchObject({
        fidelityMode: 'guided',
        omittedSignals: expect.arrayContaining([
          {
            field: 'constraints.avoid',
            reason: 'MiniMax H3 has no native negative-prompt field.',
          },
        ]),
      });
    });

    // #11030: a video model renders tone, audience and values as scene content.
    it('sends no brand voice text', async () => {
      const world = createWorld();

      await world.generate({ brandingMode: 'brand', model: MINIMAX } as never);

      expect(world.jobs).toHaveLength(1);
      expect(world.jobs[0]?.input.prompt).not.toContain('Brand voice');
    });
  });

  describe('a failing stage', () => {
    const original = new HttpException(
      { code: 'ORIGINAL', detail: 'Original error' },
      409,
    );

    it.each(['brand', 'storage'] as const)(
      'surfaces the %s error as it is when no video was saved',
      async (stage) => {
        const world = createWorld();
        world.broken[stage] = original;

        await expect(world.generate()).rejects.toBe(original);
        expect(world.videos).toEqual([]);
      },
    );

    it.each([
      {
        cause: 'link',
        run: (world: World) =>
          world.generate(
            { outputs: 2 },
            {
              onLinked: async () => {
                throw original;
              },
            },
          ),
        saved: ['video-1'],
      },
      {
        cause: 'completion',
        run: (world: World) => {
          world.broken.completion = original;
          return world.generate({ outputs: 2 });
        },
        saved: ['video-1', 'video-2'],
      },
    ])(
      'names the saved videos when the $cause fails',
      async ({ run, saved }) => {
        const world = createWorld();

        const error = await run(world).catch((caught) => caught);

        expect(error).toMatchObject({
          cause: original,
          persistedVideoIngredientIds: saved,
        });
        expect(error.getStatus()).toBe(409);
        expect(error.getResponse()).toEqual(original.getResponse());
      },
    );
  });
});

/**
 * The coordinator between prepared stages, for contexts that preparation only
 * builds from measured media. `steps` keeps the stages in the order they ran.
 */
function createCoordinator(
  prepared: object,
  {
    execute = async () => undefined,
    isFresh = true,
    model = 'model',
  }: {
    execute?: () => Promise<void>;
    isFresh?: boolean;
    model?: string;
  } = {},
) {
  const steps: string[] = [];
  const quotes: unknown[][] = [];
  const context = Object.assign(prepared, {
    ingredientData: { id: 'persisted' },
    pendingIngredientIds: ['persisted'],
    user: { organizationId: ORG },
  });
  const service = new VideoGenerationService(
    generationKindsWithOff(),
    {
      complete: async () => {
        steps.push('complete');
        return { data: { id: 'persisted' } };
      },
    } as never,
    {
      ensureDeferredCredits: async (...quote: unknown[]) => {
        steps.push('quote');
        quotes.push(quote);
      },
    } as never,
    {
      execute: async () => {
        steps.push('execute');
        await execute();
      },
      failPlaceholderBeforeDispatch: async (_: unknown, error: unknown) => {
        steps.push('fail');
        throw error;
      },
      prepareProviderDispatch: () => undefined,
    } as never,
    {
      assertFreshNativeVideoReferences: async () => {
        if (!isFresh) throw new Error('The stored clip changed');
      },
      prepare: async () => context,
      resolve: async () => ({ createVideoDto: {}, model, user: context.user }),
    } as never,
    {} as never,
    {} as never,
    { claim: async () => true, findReplay: async () => null } as never,
  );
  return {
    generate: (onCreditsPrepared?: () => Promise<void>) =>
      service.generateVideo(
        {} as never,
        {} as never,
        {} as never,
        undefined,
        undefined,
        onCreditsPrepared,
      ),
    quotes,
    steps,
  };
}

describe('proof of a native video reference', () => {
  const endpoint = 'bytedance/seedance-2.5/reference-to-video';
  const reference = {
    assetId: 'video-1',
    duration: 4,
    framesPerSecond: 24,
    height: 720,
    organizationId: ORG,
    sizeBytes: 1_000_000,
    sourceKey: 'videos/stored.mp4',
    sourceVersion: 'a'.repeat(64),
    url: 'https://storage.test/signed',
    width: 1280,
  };
  const contextWith = (nativeVideoReferences?: Array<typeof reference>) => ({
    modelEndpoint: endpoint,
    nativeVideoReferences,
    preparedFalDispatch: { endpoint, input: { video_urls: [reference.url] } },
  });
  const model = `fal/${endpoint}`;

  it('is quoted and sent while it stays the same', async () => {
    const context = contextWith([reference]);
    const { generate, quotes, steps } = createCoordinator(context, { model });

    await generate();

    expect(steps).toEqual(['quote', 'execute', 'complete']);
    expect(quotes).toEqual([
      [
        {},
        model,
        ORG,
        {},
        context.preparedFalDispatch.input,
        bindSeedanceVideoReferences(endpoint, ORG, [reference]),
      ],
    ]);
  });

  it('stops the job before the quote when it is missing', async () => {
    const { generate, steps } = createCoordinator(contextWith(), { model });

    await expect(generate()).rejects.toThrow();
    expect(steps).toEqual(['fail']);
  });

  it.each([
    [
      'its link is swapped',
      (context: ReturnType<typeof contextWith>) => {
        context.preparedFalDispatch.input.video_urls = [
          'https://caller.test/replacement',
        ];
      },
    ],
    [
      'its asset is swapped',
      (context: ReturnType<typeof contextWith>) => {
        context.nativeVideoReferences = [{ ...reference, assetId: 'video-2' }];
      },
    ],
    [
      'it is removed',
      (context: ReturnType<typeof contextWith>) => {
        context.nativeVideoReferences = undefined;
      },
    ],
  ])('stops the job when %s after the quote', async (_case, change) => {
    const context = contextWith([reference]);
    const { generate, steps } = createCoordinator(context, { model });

    await expect(generate(async () => change(context))).rejects.toThrow();
    expect(steps).toEqual(['quote', 'fail']);
  });

  it('stops the job when the stored clip changed', async () => {
    const { generate, steps } = createCoordinator(contextWith([reference]), {
      isFresh: false,
      model,
    });

    await expect(generate()).rejects.toThrow('The stored clip changed');
    expect(steps).toEqual(['quote', 'fail']);
  });
});

describe('seconds of a reference video on MiniMax H3', () => {
  it.each([
    [MODEL_KEYS.REPLICATE_MINIMAX_H3, 15, { inputDuration: 15 }],
    [MODEL_KEYS.REPLICATE_MINIMAX_H3_LITE, 15, { inputDuration: 15 }],
    [MODEL_KEYS.REPLICATE_MINIMAX_H3_HIGHSPEED, 15, { inputDuration: 15 }],
    [MODEL_KEYS.REPLICATE_MINIMAX_H3, undefined, { inputDuration: 0 }],
    [BATCH_MODEL, 15, undefined],
  ])('quotes %s with %s seconds as %j', async (model, seconds, evidence) => {
    const { generate, quotes } = createCoordinator(
      { promptParams: { duration: 4 }, referenceVideoSeconds: seconds },
      { model },
    );

    await generate();

    expect(quotes.map((quote) => quote[5])).toEqual([evidence]);
  });
});

it.each([true, undefined])(
  'tells the caller whether the saved jobs can still finish (%s)',
  async (isFailureConfirmed) => {
    const { generate } = createCoordinator(
      { isFailureConfirmed },
      {
        execute: async () => {
          throw new Error('refused');
        },
      },
    );

    await expect(generate()).rejects.toMatchObject({
      isFailureConfirmed: isFailureConfirmed ?? false,
      persistedVideoIngredientIds: ['persisted'],
    });
  },
);
