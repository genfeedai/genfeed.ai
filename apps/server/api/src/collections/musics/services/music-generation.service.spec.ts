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
import { MediaPromptEnhancementService } from '@api/services/harness/media-prompt-enhancement.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { PollTimeoutException } from '@api/shared/services/poll-until/poll-until.exception';
import {
  ActivityKey,
  IngredientStatus,
  ModelCategory,
  ModelProvider,
  PromptCategory,
  RouterPriority,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';
import { BadRequestException, HttpStatus } from '@nestjs/common';
import type { Request } from 'express';

const user = {
  brandId: 'brand-1',
  id: 'auth-user-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as unknown as User;

const TEXT = 'Generate happy background music';

type ModelRow = {
  category: string;
  endpoint: unknown;
  isActive: boolean;
  provider: string;
};
type Track = Record<string, unknown> & { id: string; metadataId: string };
type Job = { input: Record<string, unknown>; model: string; provider: string };
type Hold = { amount: number; id: string; status: string };

const musicModel = (overrides: Partial<ModelRow> = {}): ModelRow => ({
  category: ModelCategory.MUSIC,
  endpoint: 'meta/musicgen',
  isActive: true,
  provider: ModelProvider.REPLICATE,
  ...overrides,
});

const buildDto = (overrides: Partial<CreateMusicDto> = {}): CreateMusicDto =>
  Object.assign(new CreateMusicDto(), {
    duration: 10,
    model: 'explicit-model',
    outputs: 1,
    seed: 42,
    text: TEXT,
    ...overrides,
  });

const buildRequest = (creditsConfig?: Record<string, unknown>): Request =>
  ({
    originalUrl: '/api/musics',
    selectedModel: { category: ModelCategory.MUSIC },
    user,
    ...(creditsConfig ? { creditsConfig } : {}),
  }) as unknown as Request;

/** A request whose price is already held, the way the credits guard leaves it. */
const buildHeldRequest = (amount: number): Request =>
  buildRequest({
    amount,
    description: 'Music generation',
    modelKey: 'explicit-model',
    reservationId: 'reservation-1',
    settlement: 'completion',
  });

/**
 * The service with its real prompt, credit, notification and provider
 * collaborators. Only the edges are replaced: each one keeps what it was given,
 * so a test reads the saved rows, the jobs a provider received and the wallet.
 */
function createStudio() {
  const models: Record<string, ModelRow> = {
    'auto-model': musicModel(),
    'brand-model': musicModel(),
    'explicit-model': musicModel(),
    'organization-model': musicModel(),
    'registry-model': musicModel(),
  };
  const state = {
    activities: [] as Array<Record<string, unknown>>,
    autoModel: undefined as GenerationHarnessReceipt['autoModel'],
    autoModelKey: 'auto-model',
    balance: 100,
    brandDefault: undefined as string | undefined,
    charges: [] as unknown[],
    holds: new Map<string, Hold>(),
    jobs: [] as Job[],
    models,
    organizationDefault: undefined as string | undefined,
    prompts: [] as Array<Record<string, unknown>>,
    registryDefault: 'registry-model' as unknown,
    routed: [] as Array<Record<string, unknown>>,
    tracks: [] as Track[],
    updates: [] as Array<Record<string, unknown>>,
    warnings: [] as Array<Record<string, unknown>>,
  };
  const trackWith = (key: 'id' | 'metadataId', value: string): Track => {
    const track = state.tracks.find((candidate) => candidate[key] === value);
    if (!track) throw new Error(`No track with ${key} ${value}`);
    return track;
  };
  const holdById = (id: string) =>
    [...state.holds.values()].find((hold) => hold.id === id);

  const logger = {
    debug: () => undefined,
    error: () => undefined,
    log: () => undefined,
    warn: (_message: string, context: Record<string, unknown>) =>
      state.warnings.push(context),
  };

  /** What each provider does with a job; a test replaces it to misbehave. */
  const provider = {
    fal: async (): Promise<unknown> => ({
      audio: { url: 'https://cdn.example.com/fal.mp3' },
    }),
    replicate: async (job: number): Promise<string> => `generation-${job}`,
  };
  const registry = new MusicGenerationProviderRegistryService(
    new FalMusicGenerationProviderAdapter({
      run: async (model: string, input: Job['input']) => {
        state.jobs.push({ input, model, provider: 'fal' });
        return provider.fal();
      },
    } as never),
    new MurekaMusicGenerationProviderAdapter({
      generateSong: async (input: Job['input']) => {
        state.jobs.push({ input, model: 'mureka', provider: 'mureka' });
        return {
          audioUrl: 'https://cdn.example.com/mureka.mp3',
          taskId: 'mureka-task',
        };
      },
      isConfigured: () => true,
    } as never),
    new ReplicateMusicGenerationProviderAdapter(
      {
        buildPrompt: async (
          _model: string,
          { duration, prompt, seed }: Job['input'],
        ) => ({ input: { duration, prompt, seed } }),
      } as never,
      {
        runModel: async (model: string, input: Job['input']) =>
          provider.replicate(
            state.jobs.push({ input, model, provider: 'replicate' }),
          ),
      } as never,
    ),
    // No reviewed offer: a model goes to its own provider.
    { model: { findFirst: async () => null } } as never,
  );

  const credits = {
    bindReservationOutput: async ({
      amount,
      workloadId,
    }: {
      amount: number;
      workloadId: string;
    }) => {
      const hold = { amount, id: `hold-${workloadId}`, status: 'RESERVED' };
      state.holds.set(workloadId, hold);
      return hold;
    },
    checkOrganizationCreditsAvailable: async (_id: string, amount: number) =>
      state.balance >= amount,
    deductCreditsFromOrganization: async (...charge: unknown[]) => {
      state.charges.push(charge);
    },
    findReservationForWorkload: async ({
      workloadId,
    }: {
      workloadId: string;
    }) => state.holds.get(workloadId) ?? null,
    getOrganizationCreditsBalance: async () => state.balance,
    releaseReservation: async ({
      reservationId,
    }: {
      reservationId: string;
    }) => {
      const hold = holdById(reservationId);
      if (!hold) throw new Error(`No hold ${reservationId}`);
      hold.status = 'RELEASED';
    },
  };
  const chargeQueue = {
    queueByokUsage: async (charge: unknown) => state.charges.push(charge),
    queueDeduction: async (charge: unknown) => state.charges.push(charge),
  };
  const creditsService = new MusicGenerationCreditsService(
    credits as never,
    new GenerationBillingService(
      credits as never,
      chargeQueue as never,
      {
        creditReservation: {
          findFirst: async ({ where }: { where: { workloadId: string } }) =>
            state.holds.get(where.workloadId) ?? null,
        },
        crunGenerationTask: { findFirst: async () => null },
      } as never,
      logger as never,
      { reconcileOutput: async () => false } as never,
    ),
    {
      quoteSnapshotByKey: async (
        modelKey: string,
        { outputs }: { outputs: number },
      ) => ({ credits: 7 * outputs, modelKey }),
    } as never,
  );

  const notifications = new MusicGenerationNotificationsService(
    {
      record: async (activity: Record<string, unknown>) => ({
        id: `activity-${state.activities.push(activity)}`,
      }),
    } as never,
    {
      handleFailedMusicGeneration: async (
        _musics: unknown,
        id: string,
        _path: string,
        _userId: string,
        _room: string,
        activity: Record<string, unknown>,
        error: string,
      ) => {
        state.activities.push(activity);
        Object.assign(trackWith('id', id), {
          error,
          generationError: error,
          status: IngredientStatus.FAILED,
        });
      },
    } as never,
    {
      patch: async (id: string, patch: object) =>
        Object.assign(trackWith('id', id), patch),
    } as never,
    {
      publishBackgroundTaskUpdate: async (update: Record<string, unknown>) =>
        state.updates.push(update),
    } as never,
  );

  // Enhancement is switched off for the brand, so a prompt keeps its wording.
  const enhancement = new MediaPromptEnhancementService(
    { get: async () => ({ isEnabled: false, source: 'brand' }) } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    logger as never,
  );

  const media = {
    finalize: async (id: string, url: string): Promise<void> => {
      Object.assign(trackWith('id', id), {
        status: IngredientStatus.GENERATED,
        url,
      });
    },
  };

  const service = new MusicGenerationService(
    generationKindsWithOff(),
    {
      findOne: async (where: { id: string; organizationId: string }) =>
        where.id === 'brand-1' && where.organizationId === 'org-1'
          ? { defaultMusicModel: state.brandDefault, id: 'brand-1' }
          : null,
    } as never,
    logger as never,
    {
      readCurrentIngredient: async (id: string) => trackWith('id', id),
      waitForMultipleIngredientsCompletion: async (
        ids: string[],
        timeoutMs: number,
      ) => {
        const tracks = ids.map((id) => trackWith('id', id));
        if (tracks.some(({ status }) => status === IngredientStatus.PROCESSING))
          throw new PollTimeoutException('Polling timeout', timeoutMs);
        return tracks;
      },
    } as never,
    {
      patch: async (metadataId: string, patch: object) => {
        const track = trackWith('metadataId', metadataId);
        Object.assign(track, patch, {
          wasHeldWhenProviderIdSaved: state.holds.has(track.id),
        });
      },
    } as never,
    {
      // Like Prisma, a missing key does not narrow the query.
      findOne: async ({
        key,
        organizationId,
      }: {
        key?: string;
        organizationId: string;
      }) =>
        organizationId === 'org-1'
          ? ((key ? models[key] : Object.values(models)[0]) ?? null)
          : null,
    } as never,
    creditsService,
    notifications,
    registry,
    {
      findOneSelect: async () => ({
        defaultMusicModel: state.organizationDefault,
      }),
    } as never,
    {
      create: async (prompt: object) => {
        const row = { ...prompt, id: `prompt-${state.prompts.length + 1}` };
        state.prompts.push(row);
        return row;
      },
    } as never,
    {
      // The router's rule: the first configured model that is an active music
      // row, otherwise the registry default.
      resolveModelKey: async ({
        candidates,
      }: {
        candidates: Array<string | undefined>;
      }) => {
        const key = candidates.find((candidate) => {
          const row = candidate ? models[candidate] : undefined;
          return row?.isActive && row.category === ModelCategory.MUSIC;
        });
        return key
          ? { key, source: 'candidate' }
          : { key: state.registryDefault, source: 'registry-default' };
      },
      selectModel: async (options: Record<string, unknown>) => {
        state.routed.push(options);
        return {
          autoModel: state.autoModel,
          reason: 'best match',
          selectedModel: state.autoModelKey,
        };
      },
    } as never,
    {
      createMediaDocuments: async (_user: User, document: object) => {
        const number = state.tracks.length + 1;
        const track: Track = {
          ...document,
          id: `music-${number}`,
          metadataId: `metadata-${number}`,
        };
        state.tracks.push(track);
        return {
          ingredientData: { id: track.id, status: track.status },
          metadataData: { id: track.metadataId },
        };
      },
    } as never,
    {
      processMediaForIngredient: (id: string, _category: string, url: string) =>
        media.finalize(id, url),
    } as never,
    new MusicPromptService(enhancement),
  );

  const interceptor = new CreditsInterceptor(
    chargeQueue as never,
    credits as never,
    logger as never,
    {} as never,
  );

  return {
    ...state,
    /** Answers enhancement with this receipt, and keeps what was asked. */
    enhanceWith: (receipt: Partial<GenerationHarnessReceipt>) => {
      const spy = vi
        .spyOn(enhancement, 'enhance')
        .mockImplementation(async ({ brandId, prompt }) => ({
          appliedPacks: [],
          brandId,
          enhancedPrompt: prompt,
          originalPrompt: prompt,
          source: 'brand',
          status: 'applied',
          ...receipt,
        }));
      return () => spy.mock.calls.map(([input]) => input);
    },
    enhancement,
    generate: (
      dto: CreateMusicDto = buildDto(),
      request: Request = buildRequest(),
      actor: User = user,
    ) => service.generateMusic(actor, dto, request),
    media,
    provider,
    registry,
    service,
    settle: (request: Request, response: unknown) =>
      interceptor.settle(request as never, response),
    state,
  };
}

type Studio = ReturnType<typeof createStudio>;

/** Nothing was saved, sent to a provider, held or charged. */
const leftovers = ({ state }: Studio) => ({
  charges: state.charges.length,
  holds: state.holds.size,
  jobs: state.jobs.length,
  prompts: state.prompts.length,
  tracks: state.tracks.length,
});
const NOTHING = { charges: 0, holds: 0, jobs: 0, prompts: 0, tracks: 0 };

const failureOf = async (run: Promise<unknown>) =>
  run.then(
    () => expect.fail('Expected the generation to be refused'),
    (error) => ({
      body: error.getResponse?.() ?? error,
      status: error.getStatus?.(),
    }),
  );

describe('MusicGenerationService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('one track', () => {
    it('saves the prompt and the track, sends the job and answers with the pending track', async () => {
      const studio = createStudio();

      const response = await studio.generate();

      expect(studio.state.prompts).toEqual([
        expect.objectContaining({
          brandId: 'brand-1',
          category: PromptCategory.MODELS_PROMPT_MUSIC,
          model: 'explicit-model',
          organizationId: 'org-1',
          original: TEXT,
          userId: 'user-1',
        }),
      ]);
      expect(studio.state.tracks).toEqual([
        expect.objectContaining({
          brandId: 'brand-1',
          externalId: 'generation-1',
          externalProvider: 'replicate',
          generationPrompt: TEXT,
          generationSeed: 42,
          model: 'explicit-model',
          organizationId: 'org-1',
          promptId: 'prompt-1',
          status: IngredientStatus.PROCESSING,
        }),
      ]);
      expect(studio.state.jobs).toEqual([
        {
          input: { duration: undefined, prompt: TEXT, seed: 42 },
          model: 'meta/musicgen',
          provider: 'replicate',
        },
      ]);
      expect(studio.state.activities).toEqual([
        expect.objectContaining({
          entityId: 'music-1',
          key: ActivityKey.MUSIC_PROCESSING,
        }),
      ]);
      expect(studio.state.updates).toEqual([
        expect.objectContaining({ status: 'processing', taskId: 'music-1' }),
      ]);
      expect(response).toMatchObject({
        data: {
          attributes: { pendingIngredientIds: ['music-1'] },
          id: 'music-1',
        },
      });
    });

    it.each([
      [MODEL_KEYS.FAL_ELEVENLABS_MUSIC, ModelProvider.FAL, 'fal'],
      [MODEL_KEYS.MUREKA_V9, ModelProvider.MUREKA, 'mureka'],
    ])(
      'finishes the track at once when %s returns the audio itself',
      async (model, provider, host) => {
        const studio = createStudio();
        studio.models[model] = musicModel({ endpoint: model, provider });

        await studio.generate(buildDto({ instrumental: true, model }));

        expect(studio.state.tracks[0]).toMatchObject({
          externalProvider: host,
          status: IngredientStatus.GENERATED,
          url: `https://cdn.example.com/${host}.mp3`,
        });
      },
    );

    it('records the provider that took the job when the held route is another one', async () => {
      const studio = createStudio();
      const model = MODEL_KEYS.FAL_LYRIA3_PRO;
      studio.models[model] = musicModel({
        endpoint: model,
        provider: ModelProvider.FAL,
      });
      const modelQuote = {
        modelKey: model,
        rateVersion: 'v1',
        routedDispatch: { provider: 'replicate' },
      };
      const generate = vi
        .spyOn(studio.registry, 'generate')
        .mockResolvedValue({ externalId: 'prediction', provider: 'replicate' });

      await studio.generate(buildDto({ model }), buildRequest({ modelQuote }));

      expect(generate.mock.calls[0]?.[0]).toMatchObject({
        organizationId: 'org-1',
        quote: modelQuote,
      });
      expect(studio.state.tracks[0]).toMatchObject({
        externalId: 'prediction',
        externalProvider: 'replicate',
      });
    });

    it.each([
      [MODEL_KEYS.REPLICATE_META_MUSICGEN, ModelProvider.REPLICATE, 30],
      [MODEL_KEYS.FAL_ELEVENLABS_MUSIC, ModelProvider.FAL, 90],
      [MODEL_KEYS.FAL_LYRIA3_PRO, ModelProvider.FAL, undefined],
      [MODEL_KEYS.MUREKA_V9, ModelProvider.MUREKA, undefined],
    ])(
      'fits the length to what %s can make and leaves the request as it was',
      async (model, provider, duration) => {
        const studio = createStudio();
        studio.models[model] = musicModel({ endpoint: model, provider });
        studio.state.autoModelKey = model;
        const dto = buildDto({
          autoSelectModel: true,
          duration: 90,
          instrumental: false,
          lyrics: ' verse ',
        });

        await studio.generate(dto);

        expect(studio.state.tracks[0]).toMatchObject({ duration, model });
        expect(dto).toMatchObject({
          duration: 90,
          instrumental: false,
          lyrics: ' verse ',
        });
      },
    );
  });

  describe('the prompt the provider receives', () => {
    const lyrics = 'My explicit lyrics';

    it.each([
      [
        MODEL_KEYS.REPLICATE_META_MUSICGEN,
        ModelProvider.REPLICATE,
        (prompt: string) => ({ duration: 10, prompt, seed: 42 }),
      ],
      [
        MODEL_KEYS.FAL_ELEVENLABS_MUSIC,
        ModelProvider.FAL,
        (prompt: string) => ({
          force_instrumental: false,
          music_length_ms: 10_000,
          prompt: `${prompt}\n\nLyrics:\n${lyrics}`,
        }),
      ],
      [
        MODEL_KEYS.MUREKA_V9,
        ModelProvider.MUREKA,
        (prompt: string) => ({ instrumental: false, lyrics, prompt }),
      ],
    ])(
      'is the composed prompt for every %s output',
      async (model, provider, inputFor) => {
        const studio = createStudio();
        studio.models[model] = musicModel({ endpoint: model, provider });
        studio.state.autoModelKey = model;
        studio.enhanceWith({
          brandSound: 'Tone: warm.',
          enhancedPrompt: 'Slow jazz with brushed drums.',
        });
        const composed = `${TEXT}. Slow jazz with brushed drums.\n\nTone: warm.`;

        await studio.generate(
          buildDto({
            autoSelectModel: true,
            instrumental: false,
            lyrics,
            outputs: 2,
            seed: undefined,
          }),
        );

        const input = inputFor(composed);
        const expected = 'seed' in input ? { ...input, seed: -1 } : input;
        expect(studio.state.jobs.map((job) => job.input)).toEqual([
          expected,
          expected,
        ]);
        expect(studio.state.routed).toMatchObject([{ prompt: composed }]);
        expect(
          studio.state.tracks.map((track) => track.generationPrompt),
        ).toEqual([composed, composed]);
      },
    );

    it('keeps the words the person typed next to the prompt that was sent', async () => {
      const studio = createStudio();
      studio.enhanceWith({ enhancedPrompt: 'Warm brand jazz' });

      await studio.generate();

      expect(studio.state.prompts).toEqual([
        expect.objectContaining({
          original: TEXT,
          renderedPrompt: `${TEXT}. Warm brand jazz`,
        }),
      ]);
    });

    it('carries the chosen style and mood when enhancement is off', async () => {
      const studio = createStudio();

      await studio.generate(buildDto({ mood: 'dreamy', style: 'synthwave' }));

      const [job] = studio.state.jobs;
      expect(job?.input.prompt).toContain(TEXT);
      expect(job?.input.prompt).toMatch(/synthwave/i);
      expect(job?.input.prompt).toMatch(/dreamy/i);
      expect(studio.state.tracks[0]?.generationPrompt).toBe(job?.input.prompt);
    });

    it('is the typed text when the style is blank', async () => {
      const studio = createStudio();

      await studio.generate(buildDto({ style: '   ' }));

      expect(studio.state.jobs[0]?.input.prompt).toBe(TEXT);
    });

    it('takes the style without a brand', async () => {
      const studio = createStudio();

      await studio.generate(buildDto({ style: 'jazz' }), buildRequest(), {
        ...user,
        brandId: '',
      });

      expect(studio.state.jobs[0]?.input.prompt).toBe(`${TEXT} (style: jazz)`);
    });

    it('refuses a chosen skill without a brand', async () => {
      const studio = createStudio();

      await expect(
        studio.generate(
          buildDto({ requestedSkillSlugs: ['sound'] }),
          buildRequest(),
          { ...user, brandId: '' },
        ),
      ).rejects.toThrow('A selected skill is unavailable');

      expect(studio.state.jobs).toEqual([]);
    });

    describe('when the brand has a lot to say', () => {
      const brandSound = Array.from(
        { length: 9 },
        (_, index) => `Layer ${index} of slow tape strings.`,
      ).join(' ');
      const PICKS = 'Synthwave, dreamy mood.';

      it.each<
        [
          string,
          ModelProvider,
          number,
          Pick<Partial<CreateMusicDto>, 'instrumental' | 'lyrics'>,
        ]
      >([
        [MODEL_KEYS.MUREKA_V9, ModelProvider.MUREKA, 1_024, { lyrics }],
        [
          MODEL_KEYS.MUREKA_V9,
          ModelProvider.MUREKA,
          1_024,
          { instrumental: true },
        ],
        [MODEL_KEYS.MUREKA_V9, ModelProvider.MUREKA, 2_000, {}],
        [MODEL_KEYS.FAL_ELEVENLABS_MUSIC, ModelProvider.FAL, 4_100, { lyrics }],
        [MODEL_KEYS.FAL_LYRIA3_PRO, ModelProvider.FAL, 5_000, { lyrics }],
        [
          MODEL_KEYS.FAL_LYRIA3_PRO,
          ModelProvider.FAL,
          5_000,
          { instrumental: true },
        ],
      ])(
        '%s from %s still takes a text close to its %i characters',
        async (model, provider, limit, settings) => {
          const extra = provider === ModelProvider.FAL ? 60 : 0;
          const hint = settings.instrumental ? 20 : 0;
          for (const room of [0, 30, 100, 600]) {
            const studio = createStudio();
            studio.models[model] = musicModel({ endpoint: model, provider });
            studio.enhanceWith({
              brandSound,
              enhancedPrompt: `Slow jazz. ${'Brushed drums. '.repeat(30)}`,
            });
            const text = 'x'.repeat(
              limit - extra - hint - room - PICKS.length - 2,
            );

            await studio.generate(
              buildDto({
                ...settings,
                model,
                mood: 'dreamy',
                style: 'synthwave',
                text,
              }),
            );

            const [job] = studio.state.jobs;
            const prompt = String(job?.input.prompt);
            expect(prompt.startsWith(`${text}. ${PICKS.slice(0, -1)}`)).toBe(
              true,
            );
            expect(prompt.length).toBeLessThanOrEqual(limit);
            // A brand sentence is sent whole or not at all.
            expect(prompt).not.toMatch(/Layer \d(?! of slow tape strings\.)/);
            if (settings.lyrics)
              expect(
                provider === ModelProvider.MUREKA
                  ? job?.input.lyrics
                  : prompt.split('Lyrics:\n')[1],
              ).toBe(lyrics);
            const [track] = studio.state.tracks;
            const receipt =
              track?.generationHarness as GenerationHarnessReceipt;
            expect(receipt.enhancedPrompt).toBe(track?.generationPrompt);
            expect(prompt).toContain(receipt.brandSound ?? '');
          }
        },
      );
    });

    it('stays instrumental, whatever lyrics are left in the request', async () => {
      const prompts: Record<string, unknown> = {};
      for (const [model, provider] of [
        [MODEL_KEYS.FAL_ELEVENLABS_MUSIC, ModelProvider.FAL],
        [MODEL_KEYS.FAL_LYRIA3_PRO, ModelProvider.FAL],
        [MODEL_KEYS.MUREKA_V9, ModelProvider.MUREKA],
      ]) {
        const studio = createStudio();
        studio.models[model] = musicModel({ endpoint: model, provider });
        studio.enhanceWith({
          enhancedPrompt: 'Jazz. Instrumental only.',
          slotProvenance: { genre: 'enhanced', vocals: 'user' },
          structuredPrompt: {
            assetType: 'music',
            genre: 'jazz',
            vocals: 'Instrumental only',
          },
        });

        await studio.generate(buildDto({ instrumental: true, lyrics, model }));

        prompts[model] = studio.state.jobs[0]?.input;
      }

      const prompt = `${TEXT}. Jazz. Instrumental only.`;
      expect(prompts).toEqual({
        [MODEL_KEYS.FAL_ELEVENLABS_MUSIC]: {
          force_instrumental: true,
          music_length_ms: 10_000,
          prompt,
        },
        [MODEL_KEYS.FAL_LYRIA3_PRO]: {
          prompt: `${prompt} (instrumental, no vocals or lyrics)`,
        },
        [MODEL_KEYS.MUREKA_V9]: {
          instrumental: true,
          lyrics: undefined,
          prompt,
        },
      });
    });

    it('does not let enhancement decide against vocals', async () => {
      const studio = createStudio();
      studio.enhanceWith({
        enhancedPrompt: 'Jazz. Instrumental only.',
        slotProvenance: { genre: 'enhanced', vocals: 'enhanced' },
        structuredPrompt: {
          assetType: 'music',
          genre: 'jazz',
          vocals: 'Instrumental only',
        },
      });

      await studio.generate(buildDto({ lyrics }));

      expect(studio.state.jobs[0]?.input.prompt).toBe(`${TEXT}. Jazz.`);
      expect(studio.state.tracks[0]?.generationHarness).toMatchObject({
        slotProvenance: { genre: 'enhanced' },
        structuredPrompt: { assetType: 'music', genre: 'jazz' },
      });
      expect(studio.state.prompts[0]).not.toHaveProperty('vocals');
    });

    it('is composed for the person who asked, with the limits of their API key', async () => {
      const studio = createStudio();
      const asked = studio.enhanceWith({});

      await studio.generate(buildDto(), buildRequest(), {
        ...user,
        apiKeyId: 'key-1',
        isApiKey: true,
        scopes: ['brand:read'],
      } as User);

      expect(asked()).toEqual([
        expect.objectContaining({
          actorUserId: 'user-1',
          apiKeyId: 'key-1',
          brandId: 'brand-1',
          isApiKey: true,
          organizationId: 'org-1',
          scopes: ['brand:read'],
        }),
      ]);
    });

    it('stores why Auto chose the model, and nothing when the request named it', async () => {
      const studio = createStudio();
      studio.state.autoModel = {
        prioritize: 'balanced',
        reasons: ['only_available'],
      };

      await studio.generate(buildDto({ autoSelectModel: true }));
      await studio.generate(buildDto({ model: 'auto-model' }));

      expect(
        studio.state.tracks.map(
          ({ generationHarness }) =>
            (generationHarness as GenerationHarnessReceipt).autoModel,
        ),
      ).toEqual([studio.state.autoModel, undefined]);
    });
  });

  describe('refusals leave nothing behind', () => {
    it('asks for a prompt', async () => {
      const studio = createStudio();

      expect(
        await failureOf(studio.generate(buildDto({ text: undefined }))),
      ).toEqual({
        body: {
          detail: 'Prompt is required',
          title: 'Prompt validation failed',
        },
        status: HttpStatus.BAD_REQUEST,
      });
      expect(leftovers(studio)).toEqual(NOTHING);
    });

    // A malformed registry row must give a readable 400, never a TypeError
    // after the prompt and the track exist (#4733).
    it.each<[string, ModelRow | undefined]>([
      ['is not in the registry', undefined],
      ['is inactive', musicModel({ isActive: false })],
      ['makes images', musicModel({ category: ModelCategory.IMAGE })],
      ['has no provider that runs it', musicModel({ provider: 'unknown' })],
      ['has no endpoint', musicModel({ endpoint: undefined })],
      ['has a null endpoint', musicModel({ endpoint: null })],
      ['has a number as endpoint', musicModel({ endpoint: 42 })],
      ['has an empty endpoint', musicModel({ endpoint: '' })],
    ])('when the named model %s', async (_label, row) => {
      const studio = createStudio();
      if (row) studio.models['explicit-model'] = row;
      else delete studio.models['explicit-model'];

      expect(await failureOf(studio.generate())).toEqual({
        body: {
          detail: 'No active music model is available for "explicit-model"',
          title: 'Music model unavailable',
        },
        status: HttpStatus.BAD_REQUEST,
      });
      expect(leftovers(studio)).toEqual(NOTHING);
    });

    it.each([undefined, null, 42])(
      'when the registry default is %s instead of a model key',
      async (registryDefault) => {
        const studio = createStudio();
        studio.state.registryDefault = registryDefault;

        expect(
          await failureOf(studio.generate(buildDto({ model: undefined }))),
        ).toEqual({
          body: {
            detail: 'A music model key is required',
            title: 'Music model unavailable',
          },
          status: HttpStatus.BAD_REQUEST,
        });
        expect(leftovers(studio)).toEqual(NOTHING);
      },
    );

    it.each([
      [MODEL_KEYS.MUREKA_V9, ModelProvider.MUREKA, 2_000],
      [MODEL_KEYS.FAL_LYRIA3_PRO, ModelProvider.FAL, 5_000],
    ])(
      "when the person's own words and picks are longer than %s accepts",
      async (model, provider, limit) => {
        const studio = createStudio();
        studio.models[model] = musicModel({ endpoint: model, provider });

        expect(
          await failureOf(
            studio.generate(
              buildDto({ model, mood: 'dreamy', text: 'x'.repeat(limit) }),
            ),
          ),
        ).toMatchObject({
          body: { title: 'Prompt too long' },
          status: HttpStatus.BAD_REQUEST,
        });
        expect(leftovers(studio)).toEqual(NOTHING);
      },
    );

    it('when the brand is not theirs, before a model is chosen', async () => {
      const studio = createStudio();
      const refusal = new BadRequestException('foreign brand');
      vi.spyOn(studio.enhancement, 'enhance').mockRejectedValue(refusal);

      await expect(
        studio.generate(
          buildDto({ autoSelectModel: true, brandId: 'foreign-brand' }),
          buildHeldRequest(7),
        ),
      ).rejects.toBe(refusal);
      expect(studio.state.routed).toEqual([]);
      expect(leftovers(studio)).toEqual(NOTHING);
    });

    it('when skills are chosen while enhancement is off', async () => {
      const studio = createStudio();

      await expect(
        studio.generate(buildDto({ requestedSkillSlugs: ['sound'] })),
      ).rejects.toThrow('Enable enhancement or remove selected skills');
      expect(leftovers(studio)).toEqual(NOTHING);
    });

    it.each([
      ['the saved default', {}],
      ['Auto', { autoSelectModel: true }],
    ])(
      'when the balance does not cover the price on %s',
      async (_label, overrides) => {
        const studio = createStudio();
        studio.state.balance = 3;

        await expect(
          studio.generate(
            buildDto({ model: undefined, outputs: 2, ...overrides }),
            buildRequest({
              amount: 0,
              deferred: true,
              settlement: 'completion',
            }),
          ),
        ).rejects.toMatchObject({
          message: 'Insufficient credits: 14 required, 3 available',
          status: HttpStatus.PAYMENT_REQUIRED,
        });
        expect(leftovers(studio)).toEqual(NOTHING);
      },
    );
  });

  describe('which model runs', () => {
    it.each([
      ['explicit-model', 'explicit-model', 'brand-model', 'organization-model'],
      ['brand-model', undefined, 'brand-model', 'organization-model'],
      ['organization-model', undefined, undefined, 'organization-model'],
      ['registry-model', undefined, undefined, undefined],
    ])(
      '%s, for request %s, brand default %s and organization default %s',
      async (expected, model, brandDefault, organizationDefault) => {
        const studio = createStudio();
        Object.assign(studio.state, { brandDefault, organizationDefault });

        await studio.generate(buildDto({ model }));

        expect(studio.state.tracks[0]?.model).toBe(expected);
        expect(studio.state.prompts[0]?.model).toBe(expected);
        expect(studio.state.warnings).toEqual([]);
      },
    );

    it('the one Auto picks, ahead of the named model and the defaults', async () => {
      const studio = createStudio();
      studio.state.brandDefault = 'brand-model';

      await studio.generate(
        buildDto({
          autoSelectModel: true,
          outputs: 2,
          prioritize: RouterPriority.QUALITY,
        }),
      );

      expect(studio.state.routed).toEqual([
        {
          category: ModelCategory.MUSIC,
          organizationId: 'org-1',
          outputs: 2,
          prioritize: RouterPriority.QUALITY,
          prompt: TEXT,
        },
      ]);
      expect(studio.state.tracks.map(({ model }) => model)).toEqual([
        'auto-model',
        'auto-model',
      ]);
    });

    it('the registry default when the brand default is retired, with a warning', async () => {
      const studio = createStudio();
      studio.models['brand-model'] = musicModel({ isActive: false });
      studio.state.brandDefault = 'brand-model';

      await studio.generate(buildDto({ model: undefined }));

      expect(studio.state.tracks[0]?.model).toBe('registry-model');
      expect(studio.state.warnings).toEqual([
        expect.objectContaining({
          brandDefault: 'brand-model',
          resolvedModel: 'registry-model',
          source: 'registry-default',
        }),
      ]);
    });

    describe('for the content pipeline', () => {
      it('returns the registry row with the key', async () => {
        const studio = createStudio();
        studio.state.brandDefault = 'brand-model';

        expect(
          await studio.service.resolveMusicModel({
            brandId: 'brand-1',
            explicitModel: 'explicit-model',
            organizationId: 'org-1',
          }),
        ).toEqual({
          model: 'explicit-model',
          modelDocument: studio.models['explicit-model'],
        });
      });

      it('refuses a retired named model instead of swapping it', async () => {
        const studio = createStudio();
        studio.models['explicit-model'] = musicModel({ isActive: false });

        await expect(
          studio.service.resolveMusicModel({
            explicitModel: 'explicit-model',
            organizationId: 'org-1',
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
      });

      it('uses the organization default when no brand is given', async () => {
        const studio = createStudio();
        studio.state.brandDefault = 'brand-model';
        studio.state.organizationDefault = 'organization-model';

        const { model } = await studio.service.resolveMusicModel({
          organizationId: 'org-1',
        });

        expect(model).toBe('organization-model');
      });

      it('does not read the default of a brand in another organization', async () => {
        const studio = createStudio();
        studio.state.brandDefault = 'brand-model';

        await expect(
          studio.service.resolveMusicModel({
            brandId: 'brand-1',
            organizationId: 'org-2',
          }),
        ).rejects.toThrow(BadRequestException);
      });
    });
  });

  describe('several outputs', () => {
    it('makes at most four, each with its own seed, and keeps the rest when one fails', async () => {
      const studio = createStudio();
      studio.provider.replicate = async (job) => {
        if (job === 2) throw new Error('second output failed');
        return `generation-${job}`;
      };

      const response = await studio.generate(
        buildDto({ outputs: 9, seed: 100 }),
      );

      expect(studio.state.jobs.map(({ input }) => input.seed)).toEqual([
        100, 101, 102, 103,
      ]);
      expect(
        studio.state.tracks.map(({ error, externalId, status }) => ({
          error,
          externalId,
          status,
        })),
      ).toEqual([
        {
          error: undefined,
          externalId: 'generation-1',
          status: IngredientStatus.PROCESSING,
        },
        {
          error: 'second output failed',
          externalId: undefined,
          status: IngredientStatus.FAILED,
        },
        {
          error: undefined,
          externalId: 'generation-3',
          status: IngredientStatus.PROCESSING,
        },
        {
          error: undefined,
          externalId: 'generation-4',
          status: IngredientStatus.PROCESSING,
        },
      ]);
      expect(
        studio.state.activities.filter(
          ({ key }) => key === ActivityKey.MUSIC_FAILED,
        ),
      ).toHaveLength(1);
      expect(response).toMatchObject({
        data: {
          attributes: {
            pendingIngredientIds: ['music-1', 'music-2', 'music-3', 'music-4'],
          },
        },
      });
    });

    it('gives every output the same prompt, tags and generation details', async () => {
      const studio = createStudio();
      studio.enhanceWith({ enhancedPrompt: 'Warm brand jazz' });

      await studio.generate(buildDto({ outputs: 2, tags: ['tag-1'] }));

      const [first, second] = studio.state.tracks.map(
        ({ externalId, id, metadataId, ...shared }) => shared,
      );
      expect(second).toMatchObject({
        generationHarness: first?.generationHarness,
        generationPrompt: `${TEXT}. Warm brand jazz`,
        promptId: 'prompt-1',
        tagIds: ['tag-1'],
      });
    });

    it('makes one with a random seed when the request asks for none', async () => {
      const studio = createStudio();

      await studio.generate(buildDto({ outputs: 0, seed: undefined }));

      expect(studio.state.tracks).toHaveLength(1);
      expect(studio.state.jobs.map(({ input }) => input.seed)).toEqual([-1]);
    });

    it('sends the further outputs at the same time and lists them in order', async () => {
      const studio = createStudio();
      let releaseSecond!: () => void;
      const second = new Promise<void>((resolve) => {
        releaseSecond = resolve;
      });
      const finished: number[] = [];
      studio.provider.replicate = async (job) => {
        // The second job only ends after the third one has started.
        if (job === 2) await second;
        if (job === 3) releaseSecond();
        finished.push(job);
        return `generation-${job}`;
      };

      const response = await studio.generate(buildDto({ outputs: 3 }));

      expect(finished).toEqual([1, 3, 2]);
      expect(response).toMatchObject({
        data: {
          attributes: {
            pendingIngredientIds: ['music-1', 'music-2', 'music-3'],
          },
        },
      });
    });
  });

  describe('credits', () => {
    const withPool = (studio: Studio, amount: number) =>
      studio.state.holds.set('request', {
        amount,
        id: 'reservation-1',
        status: 'RESERVED',
      });

    it('holds an equal share for each accepted output and charges nothing yet', async () => {
      const studio = createStudio();
      const request = buildHeldRequest(21);

      const response = await studio.generate(buildDto({ outputs: 3 }), request);
      await studio.settle(request, response);

      expect(Object.fromEntries(studio.state.holds)).toEqual({
        'music-1': { amount: 7, id: 'hold-music-1', status: 'RESERVED' },
        'music-2': { amount: 7, id: 'hold-music-2', status: 'RESERVED' },
        'music-3': { amount: 7, id: 'hold-music-3', status: 'RESERVED' },
      });
      expect(studio.state.charges).toEqual([]);
    });

    it('holds the share before the provider id is saved, so a fast webhook finds it', async () => {
      const studio = createStudio();

      await studio.generate(buildDto(), buildHeldRequest(7));

      expect(studio.state.tracks[0]).toMatchObject({
        externalId: 'generation-1',
        wasHeldWhenProviderIdSaved: true,
      });
    });

    it('gives the whole hold back when the provider accepts nothing', async () => {
      const studio = createStudio();
      studio.provider.replicate = async () => '';
      withPool(studio, 21);
      const request = buildHeldRequest(21);

      const response = await studio.generate(buildDto({ outputs: 3 }), request);
      await studio.settle(request, response);

      expect([...studio.state.holds.values()]).toEqual([
        { amount: 21, id: 'reservation-1', status: 'RELEASED' },
      ]);
      expect(studio.state.charges).toEqual([]);
      expect(studio.state.tracks.map(({ status }) => status)).toEqual([
        IngredientStatus.FAILED,
      ]);
    });

    it('gives the share back when the finished audio cannot be saved', async () => {
      const studio = createStudio();
      const model = MODEL_KEYS.FAL_ELEVENLABS_MUSIC;
      studio.models[model] = musicModel({
        endpoint: model,
        provider: ModelProvider.FAL,
      });
      studio.media.finalize = async () => {
        throw new Error('Failed to download provider audio');
      };

      await studio.generate(buildDto({ model }), buildHeldRequest(7));

      expect(studio.state.holds.get('music-1')?.status).toBe('RELEASED');
      expect(studio.state.tracks[0]).toMatchObject({
        error: 'Failed to download provider audio',
        status: IngredientStatus.FAILED,
      });
    });
  });

  describe('waiting for the result', () => {
    it.each([false, true])(
      'reports the first refusal with its reason (wait=%s)',
      async (waitForCompletion) => {
        const studio = createStudio();
        studio.provider.replicate = async () => {
          throw new BadRequestException({
            detail: 'Provider refused the request',
          });
        };
        const response = await studio.generate(
          buildDto({ outputs: 3, waitForCompletion }),
        );
        expect(response.data).toMatchObject({
          id: 'music-1',
          attributes: {
            status: IngredientStatus.FAILED,
            generationError: 'Provider refused the request',
          },
        });
        expect(studio.state.tracks).toHaveLength(1);
      },
    );

    it('returns the saved result when the provider finished during submission', async () => {
      const studio = createStudio();
      const model = MODEL_KEYS.FAL_ELEVENLABS_MUSIC;
      studio.models[model] = musicModel({
        endpoint: model,
        provider: ModelProvider.FAL,
      });
      const response = await studio.generate(
        buildDto({ model, waitForCompletion: false }),
      );
      expect(response.data).toMatchObject({
        id: 'music-1',
        attributes: { status: IngredientStatus.GENERATED },
      });
    });

    it('answers with the finished track', async () => {
      const studio = createStudio();
      const model = MODEL_KEYS.FAL_ELEVENLABS_MUSIC;
      studio.models[model] = musicModel({
        endpoint: model,
        provider: ModelProvider.FAL,
      });

      expect(
        await studio.generate(buildDto({ model, waitForCompletion: true })),
      ).toMatchObject({
        data: {
          attributes: { status: IngredientStatus.GENERATED },
          id: 'music-1',
        },
      });
    });

    it('answers 504 when the track is not ready in time', async () => {
      const studio = createStudio();

      expect(
        await failureOf(studio.generate(buildDto({ waitForCompletion: true }))),
      ).toEqual({
        body: {
          detail:
            'Music generation did not complete within 3 minutes. Current status: PROCESSING',
          title: 'Generation timeout',
        },
        status: HttpStatus.GATEWAY_TIMEOUT,
      });
    });
  });
});
