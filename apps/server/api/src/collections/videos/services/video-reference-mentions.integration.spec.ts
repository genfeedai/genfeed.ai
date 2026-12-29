import { BrandsService } from '@api/collections/brands/services/brands.service';
import { NOW } from '@api/collections/credits/services/credits.world.testing';
import type { GenerationBillingRequest } from '@api/collections/credits/services/generation-billing.service';
import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import {
  createMediaBillingWorld,
  MEDIA_ORG,
} from '@api/collections/images/services/media-billing.world.testing';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { PersonaGrantReadService } from '@api/collections/personas/services/persona-grant-read.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import { TemplatesService } from '@api/collections/templates/services/templates.service';
import { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import { CrunVideoGenerationService } from '@api/collections/videos/services/crun-video-generation.service';
import { BeatApiVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/beatapi-video-generation-provider.adapter';
import { FalVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/fal-video-generation-provider.adapter';
import { FliqVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/fliq-video-generation-provider.adapter';
import { HeyGenVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/heygen-video-generation-provider.adapter';
import { HiggsFieldVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/higgsfield-video-generation-provider.adapter';
import { KlingAiVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/klingai-video-generation-provider.adapter';
import { ReplicateVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/replicate-video-generation-provider.adapter';
import { VoyagerVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/voyager-video-generation-provider.adapter';
import { VideoGenerationService } from '@api/collections/videos/services/video-generation.service';
import { VideoGenerationCompletionService } from '@api/collections/videos/services/video-generation-completion.service';
import { VideoGenerationCreditsService } from '@api/collections/videos/services/video-generation-credits.service';
import { VideoGenerationDispatchClaimService } from '@api/collections/videos/services/video-generation-dispatch-claim.service';
import { VideoGenerationExecutionService } from '@api/collections/videos/services/video-generation-execution.service';
import { VideoGenerationPreparationService } from '@api/collections/videos/services/video-generation-preparation.service';
import { VideoGenerationProviderDispatchService } from '@api/collections/videos/services/video-generation-provider-dispatch.service';
import { VideoReferenceUrlService } from '@api/collections/videos/services/video-reference-url.service';
import { VideosService } from '@api/collections/videos/services/videos.service';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import { HiggsFieldPollQueueService } from '@api/queues/higgsfield-poll/higgsfield-poll-queue.service';
import { ReplicatePollQueueService } from '@api/queues/replicate-poll/replicate-poll-queue.service';
import { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import { VideoProviderPollQueueService } from '@api/queues/video-provider-poll/video-provider-poll-queue.service';
import { VoyagerPollQueueService } from '@api/queues/voyager-poll/voyager-poll-queue.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { MediaPromptEnhancementService } from '@api/services/harness/media-prompt-enhancement.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { MediaGenerationReceiptsService } from '@api/services/media-generation-receipts/media-generation-receipts.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { RouterService } from '@api/services/router/router.service';
import { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { ModelCategory, ModelProvider } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  type InjectionToken,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import express from 'express';

vi.unmock('@genfeedai/prisma');
vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  usesMeteredCredits: () => true,
}));

const id = (digit: number) =>
  `${String(digit).repeat(8)}-0000-4000-8000-000000000000`;
const PERSON = id(1);
const LOCATION = id(2);
const CHARACTER = id(3);
const DRIVER = id(4);
const VOICE = id(5);
const FIRST_FRAME = id(6);
const LAST_FRAME = id(7);
const OTHER_BRAND = id(8);
const TEN_IMAGES = Array.from(
  { length: 10 },
  (_, index) => `${index}0000000-0000-4000-8000-000000000009`,
);
const ASSETS = [
  PERSON,
  LOCATION,
  CHARACTER,
  DRIVER,
  VOICE,
  FIRST_FRAME,
  LAST_FRAME,
];
const ORIGINAL =
  'Use @Image2 behind @Image1 with @Video1 and @Audio1. Anna remains the character.';
const RETAINED =
  'Animate Anna with @Audio1 and @Video1, keeping @Image1 in front of @Image2.';
const MODEL = MODEL_KEYS.REPLICATE_MINIMAX_H3;

const imageUrl = (assetId: string) =>
  `https://media.fixture.test/images/${assetId}`;
const storedUrl = (assetId: string) =>
  `https://media.fixture.test/fixtures/${assetId}`;

function videoRequest(overrides: Partial<CreateVideoDto> = {}): CreateVideoDto {
  const values = {
    model: MODEL,
    text: ORIGINAL,
    references: [PERSON, LOCATION, CHARACTER],
    videoReferences: [DRIVER],
    audioReferences: [VOICE],
    harness: true,
    brandingMode: 'off',
    isBrandingEnabled: false,
    duration: 5,
    resolution: '2K',
    outputs: 1,
    width: 1920,
    height: 1080,
    ...overrides,
  } satisfies Partial<CreateVideoDto>;
  return Object.assign(new CreateVideoDto(), values);
}

/** Video generation on real services; the model host, storage and queues are fakes. */
async function createFixture(preparedText: string) {
  const world = createMediaBillingWorld();
  const { prisma, logger } = world;
  /** What Replicate was asked to run. */
  const runs: { input: Row; model: string }[] = [];
  /** What the prompt enhancer was asked to rewrite. */
  const enhanced: { harness?: boolean; prompt: string }[] = [];

  for (const assetId of ASSETS) {
    world.seed('metadata', { duration: 5, id: `metadata-${assetId}` });
    world.seed('ingredient', {
      id: assetId,
      metadataId: `metadata-${assetId}`,
      category:
        assetId === DRIVER ? 'VIDEO' : assetId === VOICE ? 'MUSIC' : 'IMAGE',
      organizationId: MEDIA_ORG,
      s3Key: `fixtures/${assetId}`,
      status: 'GENERATED',
    });
  }
  const model = world.seed('model', {
    category: ModelCategory.VIDEO,
    id: 'model-h3',
    isActive: true,
    key: MODEL,
    organizationId: null,
    provider: ModelProvider.REPLICATE,
  });

  const files = {
    getPresignedDownloadUrl: async (assetId: string) => storedUrl(assetId),
    getPresignedDownloadUrlForObjectKey: async (key: string) =>
      `https://media.fixture.test/${key}`,
  };
  const unavailableProvider = { supports: () => false };
  const schedule = async () => undefined;
  const instances: [InjectionToken, unknown][] = [
    [GenerationKindAccessService, generationKindsWithOff()],
    [GenerationBillingService, world.billing],
    [IngredientsService, world.ingredients],
    [MetadataService, world.metadata],
    [SharedService, world.shared],
    [ActivityRecorderService, world.activityRecorder],
    [NotificationsPublisherService, world.publisher],
    [FailedGenerationService, world.failedGenerations],
    [
      VideosService,
      new VideosService(prisma, logger, { get: () => ({}) } as never),
    ],
    [PromptsService, new PromptsService(prisma, logger)],
    [
      PersonasService,
      new PersonasService(prisma, logger, new PersonaGrantReadService(prisma)),
    ],
    [
      BrandsService,
      new BrandsService(
        ...([
          prisma,
          logger,
          ...Array.from({ length: 13 }, () => ({})),
        ] as unknown as ConstructorParameters<typeof BrandsService>),
      ),
    ],
    [
      ModelRegistrationService,
      new ModelRegistrationService(
        prisma,
        { resolveEnabledModelIds: async () => [model.id] } as never,
        logger,
        new ModelsService(prisma, logger),
      ),
    ],
    [LoggerService, logger],
    [ConfigService, { isAuthorizedMediaDeliveryEnabled: true }],
    [FilesClientService, files],
    [OrganizationSettingsService, { findOne: async () => null }],
    [MediaTaskModelService, testMediaTaskModel()],
    [RouterService, {}],
    [TemplatesService, { getPromptByKey: async () => null }],
    [PromptBuilderService, {}],
    [
      MediaPromptEnhancementService,
      {
        enhance: async (input: {
          brandId: string;
          harness?: boolean;
          prompt: string;
        }) => {
          enhanced.push({ harness: input.harness, prompt: input.prompt });
          const isOff = input.harness === false;
          return {
            appliedPacks: [],
            brandId: input.brandId,
            enhancedPrompt: isOff ? input.prompt : preparedText,
            originalPrompt: input.prompt,
            source: 'request',
            status: isOff ? 'skipped' : 'applied',
          };
        },
      },
    ],
    [
      ReplicateService,
      {
        generateTextToVideo: async (modelKey: string, input: Row) => {
          runs.push({ input, model: modelKey });
          return 'fixture-job';
        },
      },
    ],
    [PollUntilService, {}],
    [FalVideoGenerationProviderAdapter, unavailableProvider],
    [HeyGenVideoGenerationProviderAdapter, unavailableProvider],
    [HiggsFieldVideoGenerationProviderAdapter, unavailableProvider],
    [BeatApiVideoGenerationProviderAdapter, unavailableProvider],
    [FliqVideoGenerationProviderAdapter, unavailableProvider],
    [VoyagerVideoGenerationProviderAdapter, unavailableProvider],
    [KlingAiVideoGenerationProviderAdapter, unavailableProvider],
    [HiggsFieldPollQueueService, { schedule }],
    [VideoProviderPollQueueService, { schedule }],
    [VoyagerPollQueueService, { schedule }],
    [ReplicatePollQueueService, { schedule }],
    [
      MediaGenerationReceiptsService,
      { open: schedule, recordAccepted: schedule },
    ],
    [WebhooksService, {}],
    [
      VideoReferenceUrlService,
      new VideoReferenceUrlService(
        { findOne: async () => null } as never,
        { isAuthorizedMediaDeliveryEnabled: true } as never,
        world.ingredients,
        logger,
        {
          issueServerPublish: async (_org: string, ids: string[]) =>
            new Map(ids.map((assetId) => [assetId, imageUrl(assetId)])),
        } as never,
      ),
    ],
    [
      VideoGenerationCompletionService,
      new VideoGenerationCompletionService(
        {} as never,
        { invalidateByTags: schedule } as never,
        {} as never,
        logger,
        {} as never,
        {} as never,
      ),
    ],
    [
      VideoGenerationCreditsService,
      new VideoGenerationCreditsService(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      ),
    ],
    [
      VideoGenerationDispatchClaimService,
      new VideoGenerationDispatchClaimService(prisma),
    ],
    [CrunVideoGenerationService, {}],
  ];
  const module = await Test.createTestingModule({
    providers: [
      VideoGenerationService,
      VideoGenerationPreparationService,
      VideoGenerationExecutionService,
      VideoGenerationPollSchedulerService,
      VideoGenerationProviderDispatchService,
      ReplicateVideoGenerationProviderAdapter,
      ...instances.map(([provide, useValue]) => ({ provide, useValue })),
    ],
  }).compile();
  modules.push(module);
  const service = module.get(VideoGenerationService);

  return {
    enhanced,
    runs,
    world,
    /** Submits as the route does: the credits guard has already held 8. */
    async submit(
      dto: CreateVideoDto,
      runReferences?: Parameters<VideoGenerationService['generateVideo']>[6],
    ) {
      const request: RequestWithContext & GenerationBillingRequest =
        Object.assign(express().request, await world.guardedRequest(8));
      request.originalUrl = '/v1/videos';
      request.body = dto;
      return service.generateVideo(
        world.user,
        dto,
        request,
        undefined,
        undefined,
        undefined,
        runReferences,
      );
    },
  };
}

const modules: TestingModule[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(modules.splice(0).map((module) => module.close()));
});

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});

type RunReferences = NonNullable<
  Parameters<VideoGenerationService['generateVideo']>[6]
>;

const subjects = (...assetIds: string[]): RunReferences =>
  assetIds.map((assetId) => ({ assetId, role: 'subject' as const }));

describe('reference mentions through public video submission and real preparation', () => {
  let f: Awaited<ReturnType<typeof createFixture>>;

  const set = async (preparedText = RETAINED) => {
    f = await createFixture(preparedText);
  };
  const outputs = () =>
    f.world
      .rows('ingredient')
      .filter(
        (row) =>
          !ASSETS.includes(String(row.id)) &&
          !TEN_IMAGES.includes(String(row.id)),
      );
  /** Nothing was saved, sent or spent; the guard's hold is left as it was. */
  const expectNothingMade = () => {
    expect(outputs()).toEqual([]);
    expect(f.world.rows('prompt')).toEqual([]);
    expect(f.runs).toEqual([]);
    expect(f.world.wallet).toMatchObject({ balance: 1000, heldAmount: 8 });
  };

  it.each([
    ['unmatched', { text: 'Use @Image9' }, 'REFERENCE_MENTION_UNMATCHED'],
    [
      'duplicate images',
      { references: [PERSON, PERSON, LOCATION] },
      'REFERENCE_MENTION_DUPLICATE',
    ],
    [
      'duplicate videos',
      { videoReferences: [DRIVER, DRIVER] },
      'REFERENCE_MENTION_DUPLICATE',
    ],
    [
      'duplicate audio',
      { audioReferences: [VOICE, VOICE] },
      'REFERENCE_MENTION_DUPLICATE',
    ],
    [
      'cross-kind duplicate',
      { videoReferences: [PERSON] },
      'REFERENCE_MENTION_DUPLICATE',
    ],
    [
      'ten images',
      {
        references: TEN_IMAGES,
      },
      'REFERENCE_MENTION_LIMIT',
    ],
    [
      'end frame',
      { endFrame: LAST_FRAME },
      'REFERENCE_MENTION_DEDICATED_INPUT',
    ],
    ['mask', { maskId: 'mask' }, 'REFERENCE_MENTION_DEDICATED_INPUT'],
    ['edit mask', { editMask: 'mask' }, 'REFERENCE_MENTION_DEDICATED_INPUT'],
  ] satisfies Array<[string, Partial<CreateVideoDto>, string]>)(
    'rejects %s before anything is enhanced, saved, charged or sent',
    async (_label, overrides, code) => {
      await set();
      // Every picture the request names exists, so only the mention rules refuse.
      for (const assetId of TEN_IMAGES)
        f.world.seed('ingredient', {
          category: 'IMAGE',
          id: assetId,
          organizationId: MEDIA_ORG,
        });

      await expect(f.submit(videoRequest(overrides))).rejects.toMatchObject({
        response: expect.objectContaining({ code }),
      });

      expect(f.enhanced).toEqual([]);
      expectNothingMade();
    },
  );

  it('rejects mentions for a model that cannot read them', async () => {
    await set();
    const veo = MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1;
    Object.assign(f.world.rows('model')[0], { key: veo });

    await expect(
      f.submit(
        videoRequest({
          audioReferences: [],
          model: veo,
          text: 'Use @Image1',
          videoReferences: [],
        }),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'REFERENCE_MENTION_MODEL_UNSUPPORTED',
      }),
    });

    expectNothingMade();
  });

  // A video reference passes character admission like any picture does.
  it('refuses a video of a character that the brand may not use', async () => {
    await set();
    f.world.seed('persona', {
      availabilityMode: 'OWNING_BRAND',
      availableBrandIds: [],
      avatarIngredientId: DRIVER,
      brandId: OTHER_BRAND,
      id: id(9),
      ingredients: [],
      organizationId: MEDIA_ORG,
      references: [],
    });

    await expect(f.submit(videoRequest())).rejects.toMatchObject({
      response: { detail: 'Reference image not found' },
      status: 404,
    });

    expectNothingMade();
  });

  it('keeps the typed order of H3 subject references', async () => {
    await set();

    await f.submit(videoRequest(), subjects(PERSON, LOCATION, CHARACTER));

    expect(f.runs[0].input.reference_image_urls).toEqual([
      imageUrl(PERSON),
      imageUrl(LOCATION),
      imageUrl(CHARACTER),
    ]);
  });

  it('refuses a second typed video list even without image mentions', async () => {
    await set('Use @Video1');

    await expect(
      f.submit(videoRequest({ text: 'Use @Video1' }), [
        ...subjects(PERSON),
        { assetId: DRIVER, role: 'reference_video' },
      ]),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'REFERENCE_MENTION_BINDING_CONFLICT',
      }),
    });

    expect(f.enhanced).toEqual([]);
    expectNothingMade();
  });

  it.each([
    [
      'a first frame among subjects',
      [
        { assetId: PERSON, role: 'first_frame' as const },
        ...subjects(LOCATION, CHARACTER),
      ],
    ],
    ['a different order', subjects(LOCATION, PERSON, CHARACTER)],
    [
      'an added video list',
      [
        ...subjects(PERSON, LOCATION, CHARACTER),
        { assetId: DRIVER, role: 'reference_video' as const },
      ],
    ],
  ])(
    'rejects typed bindings with %s against the numbered images',
    async (_label, runReferences) => {
      await set();

      await expect(
        f.submit(videoRequest(), runReferences),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(f.enhanced).toEqual([]);
      expectNothingMade();
    },
  );

  it('sends the enhanced H3 prompt with every reference in mention order and funds the output', async () => {
    await set();

    const result = await f.submit(videoRequest());

    const [output] = outputs();
    expect(result).toMatchObject({ data: { id: output.id } });
    expect(f.enhanced).toEqual([{ harness: true, prompt: ORIGINAL }]);
    expect(f.runs).toHaveLength(1);
    expect(f.runs[0].model).toBe(MODEL);
    expect(f.runs[0].input).toMatchObject({
      reference_audio_urls: [storedUrl(VOICE)],
      reference_image_urls: [
        imageUrl(PERSON),
        imageUrl(LOCATION),
        imageUrl(CHARACTER),
      ],
      reference_video_urls: [storedUrl(DRIVER)],
    });
    expect(f.runs[0].input).not.toHaveProperty('first_frame_image');
    expect(f.runs[0].input.prompt).toMatch(
      /@Audio1.*@Video1.*@Image1.*@Image2/,
    );
    expect(f.world.rows('prompt')).toMatchObject([
      { organizationId: MEDIA_ORG, original: ORIGINAL },
    ]);
    expect(
      f.world
        .rows('creditReservation')
        .filter((row) => row.workloadId === output.id),
    ).toMatchObject([{ amount: 8, status: 'RESERVED' }]);
    expect(f.world.wallet).toMatchObject({ balance: 1000, heldAmount: 8 });
  });

  it.each([
    ['stripped', 'Animate Anna with @Image1, @Video1 and @Audio1.'],
    ['invented', `${RETAINED} Add @Image3.`],
    ['renumbered', RETAINED.replace('@Image2', '@Image4')],
  ])(
    'refuses an enhancement that %s the mentions before anything is saved or charged',
    async (_label, preparedText) => {
      await set(preparedText);

      const submitted = f.submit(videoRequest());

      await expect(submitted).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
      await expect(submitted).rejects.toMatchObject({
        response: { code: 'REFERENCE_MENTION_ENHANCEMENT_CHANGED' },
        status: 422,
      });
      expect(f.enhanced).toEqual([{ harness: true, prompt: ORIGINAL }]);
      expectNothingMade();
    },
  );

  it('sends the typed words and keeps the image order when enhancement is off', async () => {
    await set('An ignored enhancement result');

    await f.submit(videoRequest({ harness: false }));

    expect(f.enhanced).toEqual([{ harness: false, prompt: ORIGINAL }]);
    expect(f.runs[0].input.prompt).toBe(ORIGINAL);
    expect(f.runs[0].input.reference_image_urls).toEqual([
      imageUrl(PERSON),
      imageUrl(LOCATION),
      imageUrl(CHARACTER),
    ]);
    expect(f.runs[0].input).not.toHaveProperty('first_frame_image');
  });

  it('sends first and end frames as frames and the rest as references', async () => {
    const text = 'Move from the first frame to the last while retaining Anna.';
    await set(text);

    await f.submit(
      videoRequest({
        audioReferences: [],
        endFrame: LAST_FRAME,
        harness: false,
        references: [FIRST_FRAME, CHARACTER],
        text,
        videoReferences: [],
      }),
    );

    expect(f.runs[0].input).toMatchObject({
      first_frame_image: imageUrl(FIRST_FRAME),
      last_frame_image: imageUrl(LAST_FRAME),
      reference_audio_urls: [],
      reference_image_urls: [imageUrl(CHARACTER)],
      reference_video_urls: [],
    });
    expect(f.enhanced).toEqual([{ harness: false, prompt: text }]);
    expect(f.world.wallet).toMatchObject({ balance: 1000, heldAmount: 8 });
  });
});
