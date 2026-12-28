import { generateKeyPairSync } from 'node:crypto';
import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { noCharacterAdmission } from '@api/collections/personas/utils/character-admission.util';
import { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import { AvatarVideoGenerationService } from '@api/collections/videos/services/avatar-video-generation.service';
import type {
  AvatarGenerationPrice,
  AvatarVideoGenerationContext,
  AvatarVideoGenerationParams,
} from '@api/collections/videos/services/avatar-video-generation.types';
import { AvatarVideoLifecycleService } from '@api/collections/videos/services/avatar-video-lifecycle.service';
import { AvatarVideoModelService } from '@api/collections/videos/services/avatar-video-model.service';
import { AvatarVideoReferenceService } from '@api/collections/videos/services/avatar-video-reference.service';
import type { GenerationPlaceholderScope } from '@api/common/interfaces/generation-placeholder-lifecycle.interface';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  avatar6Snapshot,
  avatarEngineSnapshot,
  photoAnimationSnapshot,
} from '@api/helpers/utils/credits/avatar-duration-quote.fixture';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { testConversationModelChoice } from '@api/services/router/conversation-model-choice.fixture';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import {
  ByokProvider,
  IngredientCategory,
  IngredientStatus,
  RouterPriority,
  VoiceProvider,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { MediaUrlConfig } from '@libs/media/media-url.util';
import { HttpException, HttpStatus } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const ORG = 'org-1';
const FOREIGN_ORG = 'org-foreign';
const BRAND = 'brand-1';
const VIDEO = 'avatar-video-1';
const CDN = 'https://cdn.example.com';
const PLATFORM_KEY = 'platform-heygen-key';
/** The photo animation price of a clip of this many seconds. */
const photoCredits = (seconds: number) =>
  photoAnimationSnapshot(seconds).credits;
/** 120 characters at 12 characters a second are a 10 s estimate. */
const TEN_SECONDS = 'a'.repeat(120);

const context: AvatarVideoGenerationContext = {
  brandId: BRAND,
  organizationId: ORG,
  userId: 'user-1',
};

type Row = Record<string, unknown> & { id: string };
type Video = Row & { metadata: Record<string, unknown> };
type Hold = {
  amount: number;
  id: string;
  metadata?: Record<string, unknown>;
  status: 'RELEASED' | 'RESERVED';
  workloadId?: string;
};
type Speech = {
  apiKey?: string;
  linked: string[];
  provider: 'elevenlabs' | 'genfeed';
  text: string;
  voice: string;
};
type Render = {
  apiKey: string;
  aspectRatio: string;
  engine?: string;
  fit?: string;
  kind: 'native' | 'photo';
  linked: string[];
  motion?: unknown;
  resolution?: string;
  source: string;
  speech: { audioUrl?: string; inputText?: string; voiceId?: string };
  /** What was stored when HeyGen got the job. */
  stored: { holds: Hold[]; videos: Video[] };
};

const PHOTO = { photoUrl: `${CDN}/avatar.png` };
const NO_PHOTO = { photoUrl: undefined };
const HEYGEN_VOICE = { heygenVoiceId: 'heygen-voice' };
const NO_VOICE = { heygenVoiceId: undefined };
const ELEVENLABS_VOICE = {
  elevenlabsVoiceId: 'elevenlabs-voice',
  heygenVoiceId: undefined,
};
const SAVED_VOICE = { clonedVoiceId: 'saved-voice', heygenVoiceId: undefined };
const NARRATION = { audioIngredientId: 'narration', heygenVoiceId: undefined };
/** The caller pays for the run itself, so the service holds nothing. */
const RUN_SCOPE = {
  groupId: 'run-1',
  groupIndex: 0,
  settleCreditsExternally: true,
};

const look = (lookId: string, supportedEngines = ['avatar_iv']) => ({
  avatarType: 'digital_twin',
  connection: {
    credentialVersionId: 'saved-version',
    kind: 'platform' as const,
    organizationId: ORG,
    provider: 'heygen' as const,
  },
  groupId: null,
  label: 'My trained look',
  lookId,
  ownership: 'public' as const,
  preview: `${CDN}/preview.jpg`,
  provider: 'heygen' as const,
  readiness: {
    consentStatus: null,
    groupStatus: null,
    lookStatus: 'completed',
    reason: null,
    usable: true,
  },
  source: 'heygen-look' as const,
  supportedEngines,
  version: 1 as const,
});

/**
 * Avatar generation on in-memory storage. Identity, engine choice, funding and
 * holds are the real services; HeyGen, the speech providers, the wallet and
 * the tables only keep what they are given.
 */
function createWorld(
  mediaUrlConfig: MediaUrlConfig = { cdnUrl: CDN },
  isAuthorizedMediaDeliveryEnabled = false,
) {
  const videos: Video[] = [];
  const library: Row[] = [];
  const voices: Row[] = [];
  const holds: Hold[] = [];
  const speeches: Speech[] = [];
  const renders: Render[] = [];
  const linked: string[] = [];
  const progress: unknown[] = [];
  const recoveries: Array<Record<string, unknown>> = [];
  const looks = new Map<string, ReturnType<typeof look>>();
  const world = {
    balance: 100_000,
    brandDefaults: {} as Record<string, unknown>,
    broken: {} as {
      heygen?: Error;
      metadata?: Error;
      notification?: Error;
      voiceJob?: 'job' | 'url';
    },
    characters: new Map<string, string>(),
    isUnpriced: false,
    /** The provider accounts the organization connected. */
    keys: new Map<string, string>([
      [ByokProvider.ELEVENLABS, 'own-elevenlabs-key'],
    ]),
    lostCharacters: new Set<string>(),
    narrationProbe: null as number | null,
    organizationDefaults: {} as Record<string, unknown>,
    wordTimings: undefined as
      | Array<{ endSeconds: number; startSeconds: number }>
      | undefined,
  };

  const owns = (row: Row, query: Record<string, unknown>) =>
    row.id === query.id &&
    row.organizationId === query.organizationId &&
    (query.brandId === undefined || row.brandId === query.brandId) &&
    (query.category === undefined || row.category === query.category) &&
    !(row.isDeleted && query.isDeleted === false);
  const findIn = (rows: Row[]) => async (query: Record<string, unknown>) =>
    rows.find((row) => owns(row, query)) ?? null;
  const connectionOf = (organizationId: string, wanted?: string) => {
    const apiKey =
      wanted === 'platform' ? undefined : world.keys.get(ByokProvider.HEYGEN);
    return {
      apiKey: apiKey ?? PLATFORM_KEY,
      binding: {
        credentialVersionId: 'current-version',
        kind: apiKey ? 'byok' : 'platform',
        organizationId,
        provider: 'heygen',
      },
    };
  };
  const submit = async (render: Omit<Render, 'linked' | 'stored'>) => {
    renders.push({
      ...render,
      linked: [...linked],
      stored: structuredClone({ holds, videos }),
    });
    if (world.broken.heygen) throw world.broken.heygen;
    return `heygen-job-${renders.length}`;
  };

  const videosService = {
    prisma: {
      ingredient: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) =>
          findIn([...videos, ...library])(where),
        update: async ({
          data,
          where,
        }: {
          data: Record<string, unknown>;
          where: Record<string, unknown>;
        }) => Object.assign((await findIn(videos)(where)) ?? {}, data),
      },
    },
  };
  const logger = createMockLogger();
  const heygen = {
    generateNativeAvatarVideo: (
      _id: string,
      ref: { lookId: string },
      speech: Render['speech'],
      apiKey: string,
      aspectRatio: string,
      engine?: string,
      resolution?: string,
      motion?: unknown,
      fit?: string,
    ) =>
      submit({
        apiKey,
        aspectRatio,
        engine,
        fit,
        kind: 'native',
        motion,
        resolution,
        source: ref.lookId,
        speech,
      }),
    generatePhotoAvatarVideo: (
      _id: string,
      source: string,
      speech: Render['speech'],
      _organizationId: string,
      _userId: string,
      apiKey: string,
      aspectRatio: string,
      engine?: string,
      resolution?: string,
      motion?: unknown,
      fit?: string,
    ) =>
      submit({
        apiKey,
        aspectRatio,
        engine,
        fit,
        kind: 'photo',
        motion,
        resolution,
        source,
        speech,
      }),
    getAvatars: async () =>
      [...looks.values()].map((avatarRef) => ({
        avatarId: avatarRef.lookId,
        avatarRef,
      })),
    resolveAvatarSelection: async (
      ref: { lookId: string },
      organizationId: string,
    ) => {
      const admitted = looks.get(ref.lookId);
      if (!admitted)
        throw new HttpException('Consent is pending', HttpStatus.BAD_REQUEST);
      const connection = connectionOf(organizationId);
      return {
        avatarRef: { ...admitted, connection: connection.binding },
        connection,
      };
    },
    resolveOrganizationConnection: async (
      organizationId: string,
      kind?: string,
    ) => connectionOf(organizationId, kind),
    validateVoiceSelection: async () => undefined,
  };
  const credits = {
    bindReservationOutput: async ({
      amount,
      metadata,
      reservationId,
      workloadId,
    }: {
      amount: number;
      metadata: Record<string, unknown>;
      reservationId: string;
      workloadId: string;
    }) => {
      const pool = holds.find(({ id }) => id === reservationId);
      if (pool) pool.amount -= amount;
      const hold: Hold = {
        amount,
        id: `${reservationId}:${workloadId}`,
        metadata,
        status: 'RESERVED',
        workloadId,
      };
      holds.push(hold);
      return hold;
    },
    checkOrganizationCreditsAvailable: async (_org: string, amount: number) =>
      world.balance >= amount,
    findReservationForWorkload: async ({
      workloadId,
    }: {
      workloadId: string;
    }) => holds.find((hold) => hold.workloadId === workloadId) ?? null,
    releaseReservation: async ({
      reservationId,
    }: {
      reservationId: string;
    }) => {
      const hold = holds.find(({ id }) => id === reservationId);
      if (hold) hold.status = 'RELEASED';
    },
    reserveCredits: async ({ amount }: { amount: number }) => {
      const id = `pool-${holds.length + 1}`;
      holds.push({ amount, id, status: 'RESERVED' });
      return { id };
    },
  };
  const noCrunTask = { crunGenerationTask: { findFirst: async () => null } };
  const generationBilling = new GenerationBillingService(
    credits as never,
    {
      queueDeduction: async (job: Record<string, unknown>) => {
        recoveries.push(job);
      },
    } as never,
    {
      ...noCrunTask,
      ingredient: {
        updateMany: async ({
          data,
          where,
        }: {
          data: Record<string, unknown>;
          where: Record<string, unknown>;
        }) => {
          const video = await findIn(videos)(where);
          Object.assign(video ?? {}, data);
          return { count: video ? 1 : 0 };
        },
      },
      $transaction: async (run: (tx: unknown) => Promise<void>) =>
        run({
          ...noCrunTask,
          $queryRaw: async () => undefined,
          creditReservation: { findFirst: async () => null },
          ingredient: { findFirst: async () => null },
        }),
    } as never,
    logger,
    { reconcileOutput: async () => false } as never,
  );
  const quoteSnapshotByKey = async (
    key: string,
    {
      duration,
      selectors,
    }: { duration: number; selectors?: Record<string, string> },
  ) => {
    const snapshot =
      key === MODEL_KEYS.HEYGEN_AVATAR
        ? photoAnimationSnapshot(duration)
        : key === MODEL_KEYS.HEYGEN_AVATAR_6
          ? avatar6Snapshot(
              'heygen/heygen-avatar-6',
              duration,
              3.33,
              selectors?.resolution === '2k' ? '2k' : '1080p',
            )
          : avatarEngineSnapshot(
              key === MODEL_KEYS.HEYGEN_AVATAR_V
                ? 'heygen/avatar-v'
                : 'heygen/avatar-iv',
              selectors?.avatar_type ?? '',
              duration,
            );
    return world.isUnpriced ? { ...snapshot, credits: 0 } : snapshot;
  };

  const service = new AvatarVideoGenerationService(
    generationKindsWithOff(),
    {
      findOne: async (query: Record<string, unknown>) =>
        query.id === BRAND && query.organizationId === ORG
          ? { agentConfig: world.brandDefaults, id: BRAND }
          : null,
    } as never,
    new AvatarVideoBillingService(
      credits as never,
      generationBilling,
      { quoteSnapshotByKey } as never,
      logger,
      new AvatarVideoModelService(
        {
          selectModel: async ({
            eligibleModelKeys,
            prioritize,
          }: {
            eligibleModelKeys: string[];
            prioritize: string;
          }) => ({
            selectedModel: eligibleModelKeys.at(
              prioritize === RouterPriority.QUALITY ? -1 : 0,
            ),
          }),
        } as never,
        { validateModelForOrg: async (key: string) => ({ key }) } as never,
        testConversationModelChoice(),
      ),
      {
        lookupApiKey: async (_org: string, provider: string) => {
          const apiKey = world.keys.get(provider);
          return apiKey ? { apiKey } : null;
        },
      } as never,
      heygen as never,
      videosService.prisma as never,
      {
        probeMediaFromUrl: async () => ({
          durationSeconds: world.narrationProbe,
        }),
      } as never,
    ),
    {
      generateAndUploadAudio: async (
        voice: string,
        text: string,
        _id: string,
        _organizationId: string,
        _userId: string,
        apiKey?: string,
      ) => {
        speeches.push({
          apiKey,
          linked: [...linked],
          provider: 'elevenlabs',
          text,
          voice,
        });
        return {
          audioUrl: `${CDN}/speech.mp3`,
          duration: 4,
          wordTimings: world.wordTimings,
        };
      },
    } as never,
    {
      generateManagedVoiceForOrg: async ({
        referenceAudio,
        text,
      }: {
        referenceAudio: string;
        text: string;
      }) => {
        speeches.push({
          linked: [...linked],
          provider: 'genfeed',
          text,
          voice: referenceAudio,
        });
        return world.broken.voiceJob === 'job' ? {} : { jobId: 'voice-job' };
      },
      pollManagedJobForOrg: async () =>
        world.broken.voiceJob === 'url'
          ? {}
          : { audioUrl: `${CDN}/managed.mp3` },
    } as never,
    heygen as never,
    logger,
    {
      patch: async (id: string, change: object) => {
        if (world.broken.metadata && 'externalId' in change)
          throw world.broken.metadata;
        const video = videos.find((row) => row.metadata.id === id);
        for (const [key, value] of Object.entries(change))
          if (video && value !== undefined) video.metadata[key] = value;
      },
    } as never,
    { findOne: async () => world.organizationDefaults } as never,
    {
      createMediaDocumentsInternal: async (data: Record<string, unknown>) => {
        const id = `avatar-video-${videos.length + 1}`;
        const metadata = { id: `metadata-${videos.length + 1}` };
        videos.push({ ...data, id, metadata });
        return { ingredientData: { id }, metadataData: { ...metadata } };
      },
    } as never,
    videosService as never,
    { findOne: findIn(voices) } as never,
    new AvatarVideoLifecycleService(
      { record: async () => ({ id: 'activity' }) } as never,
      {
        publishBackgroundTaskUpdate: async () => undefined,
        publishVideoProgress: async (...update: unknown[]) => {
          if (world.broken.notification) throw world.broken.notification;
          progress.push(update);
        },
      } as never,
      {
        handleFailedVideoGeneration: async (
          _videos: unknown,
          id: string,
          organizationId: string,
          _path: string,
          _userId: string,
          _room: string,
          activity: { value: string },
        ) => {
          // The real handler parses the payload to find the activity to close.
          const { error, ingredientId } = JSON.parse(activity.value);
          if (ingredientId !== id) throw new Error('Unknown activity');
          Object.assign((await findIn(videos)({ id, organizationId })) ?? {}, {
            generationError: error,
            status: IngredientStatus.FAILED,
          });
        },
      } as never,
      videosService as never,
    ),
    new AvatarVideoReferenceService(
      {
        ingredientsEndpoint: `${CDN}/ingredients`,
        isAuthorizedMediaDeliveryEnabled,
      } as never,
      {
        findAvatarImageById: (id: string, organizationId: string) =>
          findIn(library)({
            category: IngredientCategory.AVATAR,
            id,
            isDeleted: false,
            organizationId,
          }),
        findOne: findIn(library),
      } as never,
      {
        issueServerPublish: async (_organizationId: string, ids: string[]) =>
          new Map(ids.map((id) => [id, `${CDN}/issued/${id}?Signature=fresh`])),
      } as never,
      {
        resolveCharacterReferences: async ({
          brandId,
          ingredientIds,
        }: {
          brandId: string;
          ingredientIds: string[];
        }) => {
          if (
            brandId === BRAND &&
            ingredientIds.some((id) => world.lostCharacters.has(id))
          )
            throw new NotFoundException('Reference image');
          return {
            ...noCharacterAdmission(),
            personaId: world.characters.get(ingredientIds[0] ?? '') ?? null,
          };
        },
      } as never,
    ),
    new MediaUrlService({ mediaUrlConfig } as never),
  );
  const paramsWith = (
    params: Partial<AvatarVideoGenerationParams>,
  ): AvatarVideoGenerationParams => ({
    ...PHOTO,
    ...HEYGEN_VOICE,
    text: 'Speech',
    ...params,
  });

  return Object.assign(world, {
    /** Asks for a photo avatar with a HeyGen voice, unless told otherwise. */
    generate: (
      params: Partial<AvatarVideoGenerationParams> = {},
      {
        onLinked,
        onPriced,
        scope,
        ...overrides
      }: Partial<AvatarVideoGenerationContext> & {
        onLinked?: () => Promise<void>;
        onPriced?: (price: AvatarGenerationPrice) => Promise<void>;
        scope?: GenerationPlaceholderScope;
      } = {},
    ) =>
      service.generateAvatarVideo(
        paramsWith(params),
        { ...context, ...overrides },
        async (id) => {
          linked.push(id);
          await onLinked?.();
        },
        scope,
        onPriced,
      ),
    holds,
    own: (id: string, row: Record<string, unknown>) => {
      library.push({ brandId: BRAND, id, organizationId: ORG, ...row });
    },
    progress,
    quote: (params: Partial<AvatarVideoGenerationParams> = {}) =>
      service.quote(paramsWith(params), context),
    quoteCredits: (params: Partial<AvatarVideoGenerationParams> = {}) =>
      service.quoteCredits(paramsWith(params), context),
    recoveries,
    renders,
    saveVoice: (id: string, row: Record<string, unknown>) => {
      voices.push({ id, organizationId: ORG, ...row });
    },
    speeches,
    /** Adds a trained look the organization may render. */
    train: (lookId: string, supportedEngines?: string[]) => {
      const trained = look(lookId, supportedEngines);
      looks.set(lookId, trained);
      return trained;
    },
    videos,
  });
}
type World = ReturnType<typeof createWorld>;

const saveManagedVoice = (world: World) =>
  world.saveVoice('saved-voice', {
    sampleAudioUrl: `${CDN}/reference.wav`,
    voiceProvider: VoiceProvider.GENFEED_AI,
  });
const saveNarration = (world: World, row: Record<string, unknown> = {}) =>
  world.own('narration', {
    category: IngredientCategory.AUDIO,
    cdnUrl: `${CDN}/narration.mp3`,
    metadata: { duration: 4.2 },
    status: IngredientStatus.GENERATED,
    ...row,
  });

/** The credits still held, by the video that holds them. */
const heldCredits = ({ holds }: World) =>
  holds
    .filter(({ amount, status }) => status === 'RESERVED' && amount > 0)
    .map(({ amount, workloadId }) => [workloadId, amount]);

const expectNothingStarted = (world: World) =>
  expect({
    holds: world.holds,
    renders: world.renders,
    speeches: world.speeches,
    videos: world.videos,
  }).toEqual({ holds: [], renders: [], speeches: [], videos: [] });

describe('AvatarVideoGenerationService', () => {
  describe('photo', () => {
    it.each([
      ['its stored link', false, `${CDN}/stale.png`],
      [
        'a freshly signed link when links are protected',
        true,
        `${CDN}/issued/avatar?Signature=fresh`,
      ],
    ])('is sent to HeyGen as %s', async (_case, isProtected, source) => {
      const world = createWorld(undefined, isProtected);
      world.own('avatar', {
        category: IngredientCategory.AVATAR,
        cdnUrl: `${CDN}/stale.png`,
      });

      await world.generate({ ...NO_PHOTO, photoIngredientId: 'avatar' });

      expect(world.renders).toMatchObject([{ kind: 'photo', source }]);
      expect(world.videos).toMatchObject([{ parentId: 'avatar' }]);
    });

    it('that is a character of the brand links the character to the video', async () => {
      const world = createWorld();
      world.own('avatar', { category: IngredientCategory.AVATAR });
      world.characters.set('avatar', 'persona-1');

      await world.generate({ ...NO_PHOTO, photoIngredientId: 'avatar' });

      expect(world.videos).toMatchObject([{ personaId: 'persona-1' }]);
    });

    it('of a character the brand lost is refused before anything starts', async () => {
      const world = createWorld();
      world.own('avatar', { category: IngredientCategory.AVATAR });
      world.lostCharacters.add('avatar');

      await expect(
        world.generate({ ...NO_PHOTO, photoIngredientId: 'avatar' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expectNothingStarted(world);
    });
  });

  it('refuses a brand of another organization before anything starts', async () => {
    const world = createWorld();

    await expect(
      world.generate({}, { organizationId: FOREIGN_ORG }),
    ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
    expectNothingStarted(world);
  });

  describe('credits', () => {
    it('are held for the estimated length and bound to the video before HeyGen gets the job', async () => {
      const world = createWorld();

      await expect(world.generate({ text: TEN_SECONDS })).resolves.toEqual({
        externalId: 'heygen-job-1',
        ingredientId: VIDEO,
        status: 'processing',
      });

      expect(heldCredits(world)).toEqual([[VIDEO, photoCredits(10)]]);
      expect(world.renders[0]?.stored.holds).toContainEqual(
        expect.objectContaining({
          // Settlement re-prices the hold at the length HeyGen returns.
          metadata: {
            assetId: VIDEO,
            avatarDurationQuote: {
              estimatedSeconds: 10,
              snapshot: photoAnimationSnapshot(10),
            },
            submissionIntent: { provider: ByokProvider.HEYGEN, version: 1 },
          },
          workloadId: VIDEO,
        }),
      );
      expect(world.videos).toMatchObject([
        {
          metadata: {
            externalId: 'heygen-job-1',
            externalProvider: ByokProvider.HEYGEN,
          },
          model: MODEL_KEYS.HEYGEN_AVATAR,
          status: IngredientStatus.PROCESSING,
        },
      ]);
    });

    it('come out of the hold the request already has', async () => {
      const world = createWorld();
      const amount = photoCredits(1);
      world.holds.push({ amount, id: 'request-pool', status: 'RESERVED' });
      const request = {
        creditsConfig: {
          amount,
          reservationId: 'request-pool',
          settlement: 'completion',
        },
        user: { id: 'user-1', organizationId: ORG, userId: 'user-1' },
      };

      await world.generate({}, { request: request as never });

      expect(world.holds.map(({ id }) => id)).toEqual([
        'request-pool',
        `request-pool:${VIDEO}`,
      ]);
      expect(heldCredits(world)).toEqual([[VIDEO, amount]]);
      expect(request.creditsConfig).toMatchObject({ boundOutputCount: 1 });
    });

    it.each([
      ['a request', { settleCreditsExternally: true }],
      ['a run', { scope: RUN_SCOPE }],
    ])(
      'are left to %s that pays, which gets the frozen quote',
      async (_case, payer) => {
        const world = createWorld();
        const prices: AvatarGenerationPrice[] = [];

        await world.generate(
          {},
          {
            ...payer,
            onPriced: async (price) => {
              prices.push(price);
            },
          },
        );

        expect(world.holds).toEqual([]);
        expect(world.renders).toHaveLength(1);
        expect(prices).toEqual([
          {
            billingMode: 'platform',
            credits: photoCredits(1),
            durationQuote: {
              estimatedSeconds: 1,
              snapshot: photoAnimationSnapshot(1),
            },
            modelKey: MODEL_KEYS.HEYGEN_AVATAR,
          },
        ]);
      },
    );

    it('are held for a variant of a run that does not pay for it', async () => {
      const world = createWorld();

      await world.generate(
        {},
        { scope: { ...RUN_SCOPE, settleCreditsExternally: false } },
      );

      expect(heldCredits(world)).toEqual([[VIDEO, photoCredits(1)]]);
      expect(world.videos).toMatchObject([{ groupId: 'run-1', groupIndex: 0 }]);
    });

    it.each([
      { isByokBypass: false, renders: 0, status: HttpStatus.PAYMENT_REQUIRED },
      { isByokBypass: true, renders: 1, status: undefined },
    ])(
      'must cover a run that pays, unless it uses its own key: %j',
      async ({ isByokBypass, renders, status }) => {
        const world = createWorld();
        world.balance = photoCredits(1) - 1;

        const error = await world
          .generate({}, { scope: { ...RUN_SCOPE, isByokBypass } })
          .then(
            () => undefined,
            (caught) => caught,
          );

        expect(error?.getStatus()).toBe(status);
        expect(world.renders).toHaveLength(renders);
      },
    );

    it('are never skipped: a render without a price does not start', async () => {
      const world = createWorld();
      world.isUnpriced = true;

      await expect(world.generate()).rejects.toMatchObject({
        errorCode: 'PRICING_NOT_CONFIGURED',
      });
      expectNothingStarted(world);
    });
  });

  describe('failure', () => {
    it('gives the credits back when HeyGen rejects the job', async () => {
      const world = createWorld();
      world.broken.heygen = new HeyGenSubmissionRejectedError();

      await expect(world.generate()).rejects.toBe(world.broken.heygen);

      expect(world.renders).toHaveLength(1);
      expect(heldCredits(world)).toEqual([]);
      expect(world.videos).toMatchObject([
        {
          generationError:
            'HeyGen rejected the submission due to insufficient credit.',
          status: IngredientStatus.FAILED,
        },
      ]);
    });

    it('keeps the video and its credits when HeyGen may have taken the job', async () => {
      const world = createWorld();
      world.broken.heygen = new Error('response lost after acceptance');

      await expect(world.generate()).rejects.toMatchObject({
        response: { detail: 'response lost after acceptance' },
        status: HttpStatus.INTERNAL_SERVER_ERROR,
      });

      expect(heldCredits(world)).toEqual([[VIDEO, photoCredits(1)]]);
      expect(world.videos).toMatchObject([
        { status: IngredientStatus.PROCESSING },
      ]);
    });

    it('gives the credits back when the video cannot be linked', async () => {
      const world = createWorld();

      await expect(
        world.generate(ELEVENLABS_VOICE, {
          onLinked: async () => {
            throw new Error('run linkage failed');
          },
        }),
      ).rejects.toMatchObject({ response: { detail: 'run linkage failed' } });

      expect([world.speeches, world.renders]).toEqual([[], []]);
      expect(heldCredits(world)).toEqual([]);
      expect(world.videos).toMatchObject([{ status: IngredientStatus.FAILED }]);
    });

    it.each([
      ['job', 'Failed to generate audio from saved cloned voice'],
      ['url', 'Voice generation completed without an audio URL'],
    ] as const)(
      'gives the credits back when the saved voice returns no %s',
      async (voiceJob, detail) => {
        const world = createWorld();
        saveManagedVoice(world);
        world.broken.voiceJob = voiceJob;

        await expect(world.generate(SAVED_VOICE)).rejects.toMatchObject({
          response: { detail },
        });

        expect(world.renders).toEqual([]);
        expect(heldCredits(world)).toEqual([]);
        expect(world.videos).toMatchObject([
          { status: IngredientStatus.FAILED },
        ]);
      },
    );

    it.each(['metadata', 'notification'] as const)(
      'keeps an accepted video through a %s outage',
      async (outage) => {
        const world = createWorld();
        world.broken[outage] = new Error(`${outage} unavailable`);

        await expect(world.generate()).resolves.toEqual({
          externalId: 'heygen-job-1',
          ingredientId: VIDEO,
          status: 'processing',
        });

        expect(heldCredits(world)).toEqual([[VIDEO, photoCredits(1)]]);
        expect(world.videos).toMatchObject([
          { status: IngredientStatus.PROCESSING },
        ]);
        // A job id that could not be saved is queued, at no charge.
        expect(world.recoveries).toMatchObject(
          outage === 'metadata'
            ? [
                {
                  acceptedGeneration: {
                    externalId: 'heygen-job-1',
                    ingredientId: VIDEO,
                  },
                  amount: 0,
                },
              ]
            : [],
        );
      },
    );
  });

  describe("the organization's own provider keys", () => {
    it.each([
      ['a HeyGen voice', HEYGEN_VOICE],
      ['an ElevenLabs voice', ELEVENLABS_VOICE],
      // Genfeed's own voices have no per-character rate (#6932).
      ['a saved Genfeed voice', SAVED_VOICE],
    ])('make a render with %s free', async (_case, voice) => {
      const world = createWorld();
      saveManagedVoice(world);
      world.keys.set(ByokProvider.HEYGEN, 'own-heygen-key');

      await expect(world.quoteCredits(voice)).resolves.toEqual({
        billingMode: 'byok',
        credits: 0,
        modelKey: MODEL_KEYS.HEYGEN_AVATAR,
      });
      expectNothingStarted(world);
      await world.generate(voice);

      expect(world.holds).toEqual([]);
      expect(world.renders).toMatchObject([{ apiKey: 'own-heygen-key' }]);
    });

    it('leave a usage record on the video of a request that has them', async () => {
      const world = createWorld();
      world.keys.set(ByokProvider.HEYGEN, 'own-heygen-key');
      const request = {
        creditsConfig: {
          amount: 0,
          description: 'Avatar video',
          isByokBypass: true,
          settlement: 'completion',
        },
        user: { id: 'user-1', organizationId: ORG, userId: 'user-1' },
      };

      await world.generate({}, { request: request as never });

      expect(world.holds).toEqual([]);
      expect(world.renders).toMatchObject([
        {
          stored: {
            videos: [
              {
                generationBilling: {
                  amount: 0,
                  kind: 'byok',
                  state: 'pending',
                  submissionIntentProvider: ByokProvider.HEYGEN,
                },
              },
            ],
          },
        },
      ]);
    });

    it('are not used for a voice chosen on the platform connection', async () => {
      const world = createWorld();
      world.keys.set(ByokProvider.HEYGEN, 'own-heygen-key');

      await world.generate({
        ...NO_VOICE,
        voiceRef: {
          connection: look('any').connection,
          externalVoiceId: 'public-voice',
          provider: VoiceProvider.HEYGEN,
          source: 'catalog',
        },
      });

      expect(world.renders).toMatchObject([
        { apiKey: PLATFORM_KEY, speech: { voiceId: 'public-voice' } },
      ]);
      expect(heldCredits(world)).toEqual([[VIDEO, photoCredits(1)]]);
    });

    it('are fixed before the run pays, even when they change meanwhile', async () => {
      const world = createWorld();
      world.keys.set(ByokProvider.HEYGEN, 'own-heygen-key');
      const seen: unknown[] = [];

      await world.generate(ELEVENLABS_VOICE, {
        onPriced: async (price) => {
          seen.push(price, world.speeches.length);
          world.keys.clear();
        },
        scope: { ...RUN_SCOPE, isByokBypass: true },
      });

      expect(seen).toEqual([
        { billingMode: 'byok', credits: 0, modelKey: MODEL_KEYS.HEYGEN_AVATAR },
        0,
      ]);
      expect(world.speeches).toMatchObject([{ apiKey: 'own-elevenlabs-key' }]);
      expect(world.renders).toMatchObject([{ apiKey: 'own-heygen-key' }]);
    });

    it('are not used when the run refuses the price', async () => {
      const world = createWorld();

      await expect(
        world.generate(ELEVENLABS_VOICE, {
          onPriced: async () => {
            throw new HttpException('Funding changed', HttpStatus.CONFLICT);
          },
          scope: RUN_SCOPE,
        }),
      ).rejects.toThrow('Funding changed');

      expect([world.speeches, world.renders]).toEqual([[], []]);
    });

    it('are required for an ElevenLabs voice', async () => {
      const world = createWorld();
      world.keys.clear();

      await expect(world.generate(ELEVENLABS_VOICE)).rejects.toThrow(
        'Connect your ElevenLabs account',
      );
      expectNothingStarted(world);
    });
  });

  describe('quote', () => {
    it.each([
      {
        credits: photoCredits(1),
        estimatedSeconds: 1,
        modelKey: MODEL_KEYS.HEYGEN_AVATAR,
        params: {},
      },
      {
        // $0.0805/s digital twin x 10 s is $0.805, sold at 3.33x: $2.68065.
        credits: 269,
        estimatedSeconds: 10,
        modelKey: MODEL_KEYS.HEYGEN_AVATAR_IV,
        params: { ...NO_PHOTO, avatarRef: look('twin'), text: TEN_SECONDS },
      },
    ])(
      'gives the price and the clip length of $modelKey and holds nothing',
      async ({ credits, estimatedSeconds, modelKey, params }) => {
        const world = createWorld();
        world.train('twin');
        const price = { billingMode: 'platform', credits, modelKey };

        await expect(world.quote(params)).resolves.toEqual({
          ...price,
          estimatedSeconds,
        });
        await expect(world.quoteCredits(params)).resolves.toEqual(price);
        expectNothingStarted(world);
      },
    );

    it('refuses a look that is not ready', async () => {
      const world = createWorld();

      await expect(
        world.quoteCredits({ ...NO_PHOTO, avatarRef: look('untrained') }),
      ).rejects.toThrow('Consent is pending');
      expectNothingStarted(world);
    });
  });

  describe('trained look', () => {
    it('renders on Avatar V for quality and holds that rate', async () => {
      const world = createWorld();
      const avatarRef = world.train('twin', ['avatar_iv', 'avatar_v']);

      await world.generate({
        ...NO_PHOTO,
        avatarRef,
        prioritize: RouterPriority.QUALITY,
        text: TEN_SECONDS,
      });

      // $0.12/s x 10 s is $1.20, sold at 3.33x: $3.996.
      expect(heldCredits(world)).toEqual([[VIDEO, 400]]);
      expect(world.videos).toMatchObject([
        { model: MODEL_KEYS.HEYGEN_AVATAR_V },
      ]);
      expect(world.renders).toMatchObject([
        {
          apiKey: PLATFORM_KEY,
          aspectRatio: '9:16',
          engine: 'avatar_v',
          kind: 'native',
          source: 'twin',
          speech: { inputText: TEN_SECONDS, voiceId: 'heygen-voice' },
        },
      ]);
    });

    it('renders on Avatar 6 at the 2K rate with its motion', async () => {
      const world = createWorld();
      const avatarRef = world.train('twin', ['avatar_iv', 'heygen-avatar-6']);
      const motion = {
        expressiveness: 'less' as const,
        prompt: 'Smile and nod.',
      };

      await world.generate({
        ...NO_PHOTO,
        aspectRatio: '16:9',
        avatarRef,
        fit: 'contain',
        motion,
        resolution: '2k',
        text: TEN_SECONDS,
      });

      expect(heldCredits(world)).toEqual([
        [
          VIDEO,
          avatar6Snapshot('heygen/heygen-avatar-6', 10, 3.33, '2k').credits,
        ],
      ]);
      expect(world.renders).toMatchObject([
        {
          aspectRatio: '16:9',
          engine: 'heygen-avatar-6',
          fit: 'contain',
          motion,
          resolution: '2k',
        },
      ]);
    });

    it('can be chosen by its catalog id', async () => {
      const world = createWorld();
      world.train('other');
      world.train('twin');

      await world.generate({ ...NO_PHOTO, avatarId: 'twin' });

      expect(world.renders).toMatchObject([{ kind: 'native', source: 'twin' }]);
    });

    it('of the brand goes before the one of the organization, with its connection on record', async () => {
      const world = createWorld();
      world.keys.set(ByokProvider.HEYGEN, 'own-heygen-key');
      world.brandDefaults = { defaultAvatarRef: world.train('brand-look') };
      world.organizationDefaults = {
        defaultAvatarRef: world.train('organization-look'),
      };

      await world.generate({ ...NO_PHOTO, useIdentity: true });

      expect(world.renders).toMatchObject([
        {
          apiKey: 'own-heygen-key',
          kind: 'native',
          source: 'brand-look',
          stored: {
            videos: [
              {
                generationProvider: {
                  connection: {
                    credentialVersionId: 'current-version',
                    kind: 'byok',
                  },
                },
              },
            ],
          },
        },
      ]);
    });
  });

  describe('refuses before anything starts', () => {
    const avatarRef = look('twin');
    const voiceRef = {
      connection: { ...avatarRef.connection, organizationId: FOREIGN_ORG },
      externalVoiceId: 'heygen-voice',
      provider: VoiceProvider.HEYGEN,
      source: 'catalog',
    };

    it.each([
      ['a look and a photo', { avatarRef }, 'not both'],
      [
        'audio and a voice',
        { audioIngredientId: 'narration' },
        'Choose audio or a voice',
      ],
      [
        'two different looks',
        { ...NO_PHOTO, avatarId: 'other', avatarRef },
        'Conflicting avatar selections',
      ],
      [
        'a look with a loose audio link',
        { ...NO_PHOTO, ...NO_VOICE, audioUrl: `${CDN}/any.mp3`, avatarRef },
        'Select a saved narration asset',
      ],
      [
        'a look that is not in the catalog',
        { ...NO_PHOTO, avatarId: 'missing' },
        'The selected avatar is unavailable',
      ],
      [
        'Avatar V on a look without it',
        { ...NO_PHOTO, avatarRef, model: MODEL_KEYS.HEYGEN_AVATAR_V },
        'Avatar V',
      ],
      [
        'a look that is not ready',
        { ...NO_PHOTO, avatarRef: look('untrained') },
        'Consent is pending',
      ],
      [
        'a voice reference next to a voice',
        { voiceRef },
        'Choose only one speech source',
      ],
      [
        'a voice of another organization',
        { ...NO_VOICE, voiceRef },
        'This voice belongs to another organization',
      ],
      [
        'a private voice without the own HeyGen key',
        {
          ...NO_VOICE,
          voiceRef: {
            ...voiceRef,
            connection: avatarRef.connection,
            ownership: 'private',
          },
        },
        'Choose the personal connection',
      ],
      ['no voice at all', NO_VOICE, 'A voice or audio source is required'],
      [
        'a narration of another organization',
        { ...NO_VOICE, audioIngredientId: 'foreign-narration' },
        'playable audio asset',
      ],
      [
        'a deleted narration',
        { ...NO_VOICE, audioIngredientId: 'deleted-narration' },
        'playable audio asset',
      ],
      [
        'a narration of unknown length',
        { ...NO_VOICE, audioIngredientId: 'unmeasured-narration' },
        'could not be measured',
      ],
    ])('%s', async (_case, params, message) => {
      const world = createWorld();
      world.train('twin');
      saveNarration(world);
      const audio = {
        category: IngredientCategory.AUDIO,
        cdnUrl: `${CDN}/audio.mp3`,
        status: IngredientStatus.UPLOADED,
      };
      world.own('unmeasured-narration', { ...audio, metadata: {} });
      world.own('foreign-narration', {
        ...audio,
        metadata: { duration: 4 },
        organizationId: FOREIGN_ORG,
      });
      world.own('deleted-narration', {
        ...audio,
        isDeleted: true,
        metadata: { duration: 4 },
      });

      const error = await world
        .generate(params as Partial<AvatarVideoGenerationParams>)
        .catch((caught) => caught);

      expect(error).toBeInstanceOf(HttpException);
      expect(error.getStatus()).toBe(HttpStatus.BAD_REQUEST);
      expect(JSON.stringify(error.getResponse())).toContain(message);
      expectNothingStarted(world);
    });
  });

  describe('narration', () => {
    it.each([
      ['its stored length', { duration: 4.2 }, null, 5],
      ['its measured length', { duration: null }, 3.4, 4],
    ])(
      'is sent to HeyGen and held for %s, not the script',
      async (_case, metadata, probed, seconds) => {
        const world = createWorld();
        saveNarration(world, { metadata });
        world.narrationProbe = probed;

        await world.generate({ ...NARRATION, text: TEN_SECONDS });
        await world.generate({ ...NARRATION, text: '' });

        expect(heldCredits(world)).toEqual([
          [VIDEO, photoCredits(seconds)],
          ['avatar-video-2', photoCredits(seconds)],
        ]);
        const speech = { audioUrl: `${CDN}/narration.mp3` };
        expect(world.renders.map((render) => render.speech)).toEqual([
          speech,
          speech,
        ]);
        const made = { sources: { connect: { id: 'narration' } } };
        expect(world.videos).toMatchObject([made, made]);
      },
    );
  });

  it('shows the start of the render to its user', async () => {
    const world = createWorld();

    await world.generate();

    expect(world.progress).toEqual([
      [WebSocketPaths.video(VIDEO), 0, 'user-1', 'user:user-1'],
    ]);
  });

  describe('voice', () => {
    it.each([
      {
        saved: {
          externalVoiceId: 'provider-voice',
          voiceProvider: VoiceProvider.ELEVENLABS,
        },
        speech: {
          apiKey: 'own-elevenlabs-key',
          provider: 'elevenlabs',
          voice: 'provider-voice',
        },
        url: `${CDN}/speech.mp3`,
      },
      {
        saved: {
          sampleAudioUrl: `${CDN}/reference.wav`,
          voiceProvider: VoiceProvider.GENFEED_AI,
        },
        speech: { provider: 'genfeed', voice: `${CDN}/reference.wav` },
        url: `${CDN}/managed.mp3`,
      },
    ])(
      'saved with $saved.voiceProvider speaks the script after the video is linked',
      async ({ saved, speech, url }) => {
        const world = createWorld();
        world.saveVoice('saved-voice', saved);

        await world.generate(SAVED_VOICE);

        expect(world.speeches).toMatchObject([
          { ...speech, linked: [VIDEO], text: 'Speech' },
        ]);
        expect(world.renders).toMatchObject([
          { linked: [VIDEO], speech: { audioUrl: url } },
        ]);
      },
    );

    it('saved with HeyGen is spoken by HeyGen', async () => {
      const world = createWorld();
      world.saveVoice('saved-voice', {
        externalVoiceId: 'provider-voice',
        voiceProvider: VoiceProvider.HEYGEN,
      });

      await world.generate(SAVED_VOICE);

      expect(world.renders.map(({ speech }) => speech)).toEqual([
        { inputText: 'Speech', voiceId: 'provider-voice' },
      ]);
      expect(world.speeches).toEqual([]);
    });

    it('saved without a provider uses the one the request names', async () => {
      const world = createWorld();
      world.saveVoice('saved-voice', {
        externalVoiceId: 'imported-voice',
        voiceProvider: null,
      });

      await world.generate({
        ...SAVED_VOICE,
        voiceProvider: VoiceProvider.ELEVENLABS,
      });

      expect(world.speeches).toMatchObject([
        { provider: 'elevenlabs', voice: 'imported-voice' },
      ]);
    });

    it.each([
      ['has no sample', {}],
      [
        'belongs to another organization',
        { organizationId: FOREIGN_ORG, sampleAudioUrl: `${CDN}/reference.wav` },
      ],
      [
        'was deleted',
        { isDeleted: true, sampleAudioUrl: `${CDN}/reference.wav` },
      ],
    ])(
      'that %s is refused with the same words before anything starts',
      async (_case, row) => {
        const world = createWorld();
        world.saveVoice('saved-voice', {
          voiceProvider: VoiceProvider.GENFEED_AI,
          ...row,
        });

        const error = await world.generate(SAVED_VOICE).catch((e) => e);

        expect(error).toBeInstanceOf(HttpException);
        expect(error.getStatus()).toBe(HttpStatus.BAD_REQUEST);
        expect(error.getResponse()).toEqual({
          detail: 'The selected voice must be a usable saved brand voice.',
          title: 'Validation failed',
        });
        expectNothingStarted(world);
      },
    );
  });

  describe('identity defaults', () => {
    const elevenLabsVoice = (externalVoiceId: string) => ({
      externalVoiceId,
      provider: VoiceProvider.ELEVENLABS,
      source: 'catalog',
    });
    const organizationDefaults = {
      defaultAvatarPhotoUrl: `${CDN}/organization.png`,
      defaultVoiceRef: elevenLabsVoice('organization-voice'),
    };
    const identity = { ...NO_PHOTO, ...NO_VOICE, useIdentity: true };

    it.each([
      {
        brandDefaults: {
          defaultAvatarPhotoUrl: `${CDN}/brand.png`,
          defaultVoiceRef: elevenLabsVoice('brand-voice'),
        },
        photo: `${CDN}/brand.png`,
        used: 'the brand first',
        voice: 'brand-voice',
      },
      {
        brandDefaults: {},
        photo: `${CDN}/organization.png`,
        used: 'the organization when the brand has none',
        voice: 'organization-voice',
      },
      {
        brandDefaults: { defaultVoiceId: 'saved-voice' },
        photo: `${CDN}/organization.png`,
        used: 'the organization when the voice of the brand has no sample',
        voice: 'organization-voice',
      },
    ])('come from $used', async ({ brandDefaults, photo, voice }) => {
      const world = createWorld();
      world.saveVoice('saved-voice', {
        voiceProvider: VoiceProvider.GENFEED_AI,
      });
      world.brandDefaults = brandDefaults;
      world.organizationDefaults = organizationDefaults;

      await world.generate(identity);

      expect(world.renders).toMatchObject([{ source: photo }]);
      expect(world.speeches).toMatchObject([{ voice }]);
    });

    it('do not replace what the request names', async () => {
      const world = createWorld();
      world.brandDefaults = organizationDefaults;

      await world.generate({ useIdentity: true });

      expect(world.renders).toMatchObject([
        { source: PHOTO.photoUrl, speech: { voiceId: 'heygen-voice' } },
      ]);
    });

    it('are ignored unless asked for', async () => {
      const world = createWorld();
      world.brandDefaults = organizationDefaults;

      await expect(
        world.generate({ ...identity, useIdentity: false }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
      expectNothingStarted(world);
    });

    it('with a HeyGen voice of unknown connection ask for a new choice', async () => {
      const world = createWorld();
      world.brandDefaults = {
        defaultVoiceRef: {
          ...elevenLabsVoice('heygen-voice'),
          provider: VoiceProvider.HEYGEN,
        },
      };

      await expect(
        world.generate({ ...NO_VOICE, useIdentity: true }),
      ).rejects.toThrow('Reselect this voice');
      expectNothingStarted(world);
    });
  });

  describe('on a CDN that requires signed links', () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
      publicKeyEncoding: { format: 'pem', type: 'spki' },
    });
    const submittedAudioUrl = async (
      params: Partial<AvatarVideoGenerationParams>,
    ) => {
      const world = createWorld({
        cdnUrl: CDN,
        signing: { keyPairId: 'KEYPAIR', privateKey, ttlSeconds: 900 },
      });
      saveManagedVoice(world);
      world.keys.set(ByokProvider.HEYGEN, 'own-heygen-key');
      await world.generate(params);
      return new URL(world.renders[0]?.speech.audioUrl ?? '');
    };

    it.each([
      ['an ElevenLabs voice', ELEVENLABS_VOICE, '/speech.mp3'],
      ['a saved Genfeed voice', SAVED_VOICE, '/managed.mp3'],
    ])('signs the speech of %s', async (_case, params, pathname) => {
      const url = await submittedAudioUrl(params);

      expect(url.pathname).toBe(pathname);
      expect(url.searchParams.get('Key-Pair-Id')).toBe('KEYPAIR');
      expect(url.searchParams.get('Signature')).toBeTruthy();
    });

    it('does not sign a link the caller supplied', async () => {
      const audioUrl = `${CDN}/ingredients/musics/other-org`;

      expect((await submittedAudioUrl({ ...NO_VOICE, audioUrl })).href).toBe(
        audioUrl,
      );
    });
  });

  describe('speech kept for captions', () => {
    const wordTimes = [
      [0, 0.4],
      [0.5, 1],
    ];
    const storedSpeech = async (
      world: World,
      params: Partial<AvatarVideoGenerationParams>,
    ) => {
      await world.generate(params, {
        onLinked: async () => {
          Object.assign(world.videos[0] ?? {}, {
            providerData: { generationEntry: 'studio' },
          });
        },
      });
      return world.videos[0]?.providerData;
    };

    it('is the script with the word times of ElevenLabs', async () => {
      const world = createWorld();
      world.wordTimings = [
        { endSeconds: 0.4, startSeconds: 0 },
        { endSeconds: 1, startSeconds: 0.5 },
      ];

      await expect(storedSpeech(world, ELEVENLABS_VOICE)).resolves.toEqual({
        generationEntry: 'studio',
        speechText: 'Speech',
        speechWordTimings: wordTimes,
      });
      expect(world.videos).toMatchObject([{ metadata: { duration: 4 } }]);
    });

    it('keeps the word times of a narration the user approved first', async () => {
      const world = createWorld();
      saveNarration(world, { providerData: { speechWordTimings: wordTimes } });

      await expect(storedSpeech(world, NARRATION)).resolves.toEqual({
        generationEntry: 'studio',
        speechText: 'Speech',
        speechWordTimings: wordTimes,
      });
      expect(world.speeches).toEqual([]);
    });

    it('is only the script for a HeyGen voice', async () => {
      await expect(storedSpeech(createWorld(), {})).resolves.toEqual({
        generationEntry: 'studio',
        speechText: 'Speech',
      });
    });
  });
});
