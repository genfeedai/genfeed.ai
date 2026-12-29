import { BrandsService } from '@api/collections/brands/services/brands.service';
import { NOW } from '@api/collections/credits/services/credits.world.testing';
import {
  createMediaBillingWorld,
  MEDIA_BRAND,
  MEDIA_ORG,
  MEDIA_USER,
  type MediaBillingWorld,
} from '@api/collections/images/services/media-billing.world.testing';
import { ModelsService } from '@api/collections/models/services/models.service';
import { PersonaGrantReadService } from '@api/collections/personas/services/persona-grant-read.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import { BatchInterpolationController } from '@api/collections/videos/controllers/batch-interpolation.controller';
import type { BatchInterpolationDto } from '@api/collections/videos/dto/batch-interpolation.dto';
import { BatchInterpolationBillingService } from '@api/collections/videos/services/batch-interpolation-billing.service';
import { BatchInterpolationReferenceService } from '@api/collections/videos/services/batch-interpolation-reference.service';
import { VideosService } from '@api/collections/videos/services/videos.service';
import type { CreditsGuardRequest } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import type { ByokService } from '@api/services/byok/byok.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  AssetCategory,
  ByokProvider,
  IngredientFormat,
  ModelCategory,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import {
  billCreditsFromProviderCost,
  calculateVideoGenerationCredits,
} from '@genfeedai/pricing';
import type { ExecutionContext } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { firstValueFrom, from } from 'rxjs';

vi.unmock('@genfeedai/prisma');
vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  usesMeteredCredits: () => true,
}));

const id = (digit: number) =>
  `${String(digit).repeat(8)}-0000-4000-8000-000000000000`;
const START_1 = id(1);
const END_1 = id(2);
const START_2 = id(5);
const END_2 = id(6);
const BANNER = id(7);
const OTHER = id(8);
const MODEL = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1;

const frameUrl = (frame: string) => `https://media.test/images/${frame}`;
const pair1 = { endImageId: END_1, prompt: 'pair one', startImageId: START_1 };
const pair2 = { endImageId: END_2, prompt: 'pair two', startImageId: START_2 };
const dto: BatchInterpolationDto = {
  cameraPrompt: 'cinematic',
  duration: 5,
  format: IngredientFormat.LANDSCAPE,
  isMergeEnabled: false,
  modelKey: MODEL,
  pairs: [pair1],
  useTemplate: false,
};

type Job = { id: string; pairIndex: number; status: string };
type Batch = {
  groupId: string;
  isMergeEnabled: boolean;
  jobs: Job[];
  totalJobs: number;
};

describe('BatchInterpolationController', () => {
  let world: MediaBillingWorld;
  let controller: BatchInterpolationController;
  let model: Row;
  /** What the prompt builder was asked for, and what it answers when set. */
  let prompts: Row[];
  let builtInput: Row | undefined;
  /** What Replicate was asked to run, with the holds open at that moment. */
  let runs: { apiKey?: string; holds: unknown[]; input: Row }[];
  let answer: () => Promise<string | null>;
  let byokKey: string | undefined;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    world = createMediaBillingWorld();
    prompts = [];
    builtInput = undefined;
    runs = [];
    answer = async () => `replicate-${runs.length}`;
    byokKey = 'org-replicate-key';
    for (const frame of [START_1, END_1, START_2, END_2])
      world.seed('ingredient', {
        category: 'IMAGE',
        id: frame,
        organizationId: MEDIA_ORG,
        status: 'GENERATED',
      });
    model = world.seed('model', {
      category: ModelCategory.VIDEO,
      cost: 5,
      hasInterpolation: true,
      id: 'model-kling',
      isActive: true,
      key: MODEL,
      organizationId: null,
    });

    const { prisma, logger } = world;
    const moduleRef = { get: () => ({}) } as unknown as ModuleRef;
    const config = { ingredientsEndpoint: 'https://media.test' } as never;
    controller = new BatchInterpolationController(
      generationKindsWithOff(),
      world.activityRecorder,
      new BrandsService(
        ...([
          prisma,
          logger,
          ...Array.from({ length: 13 }, () => ({})),
        ] as unknown as ConstructorParameters<typeof BrandsService>),
      ),
      world.service,
      world.failedGenerations,
      new BatchInterpolationReferenceService(
        {
          findOne: async (where: Row) =>
            where.id === BANNER &&
            where.category === AssetCategory.REFERENCE &&
            where.parentOrgId === MEDIA_ORG
              ? { id: BANNER }
              : null,
        } as never,
        config,
        world.ingredients,
        logger,
      ),
      logger,
      new BatchInterpolationBillingService(
        world.service,
        world.billing,
        {
          resolveApiKey: async (organizationId: string, provider: string) =>
            organizationId === MEDIA_ORG && provider === ByokProvider.REPLICATE
              ? { apiKey: byokKey }
              : undefined,
        } as unknown as ByokService,
        {
          generateTextToVideo: (_key: string, input: Row, apiKey?: string) => {
            runs.push({
              apiKey,
              holds: world.rows('creditReservation').map((row) => ({
                status: row.status,
              })),
              input,
            });
            return answer();
          },
        } as unknown as ReplicateService,
        world.metadata,
        logger,
      ),
      new ModelsService(prisma, logger),
      new PersonasService(prisma, logger, new PersonaGrantReadService(prisma)),
      new PromptsService(prisma, logger),
      {
        buildPrompt: async (_model: string, params: Row) => {
          prompts.push(params);
          return { input: builtInput ?? { prompt: params.prompt } };
        },
      } as unknown as PromptBuilderService,
      world.shared,
      new VideosService(prisma, logger, moduleRef),
      world.publisher,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const request = () => ({}) as CreditsGuardRequest;
  const byokRequest = (provider = ByokProvider.REPLICATE) =>
    ({
      creditsConfig: {
        amount: 5,
        description: 'Batch',
        isByokBypass: true,
        provider,
      },
      user: world.user,
    }) as unknown as CreditsGuardRequest;
  const create = async (
    body: Partial<BatchInterpolationDto> = {},
    req: CreditsGuardRequest = request(),
  ) => {
    const response = await controller.createBatchInterpolation(
      req as never,
      { ...dto, ...body },
      world.user,
    );
    return (response as unknown as { data: { attributes: Batch } }).data
      .attributes;
  };
  const outputs = () =>
    world.rows('ingredient').filter((row) => row.groupId !== undefined);
  const holds = () => world.rows('creditReservation');
  const metadataOf = (output: Row) =>
    world.rows('metadata').find((row) => row.id === output.metadataId) as Row;
  const activityActions = () => world.rows('activity').map((row) => row.action);
  const expectNothingMade = () => {
    expect(outputs()).toEqual([]);
    expect(world.rows('prompt')).toEqual([]);
    expect(world.rows('activity')).toEqual([]);
    expect(holds()).toEqual([]);
    expect(runs).toEqual([]);
    expect(world.published).toEqual([]);
  };
  const refusedPair = {
    jobs: [{ id: '', pairIndex: 0, status: 'failed' }],
  };

  describe('a batch that runs', () => {
    it('records the output, holds its credits before Replicate runs and leaves the hold open', async () => {
      const result = await create();

      const [output] = outputs();
      expect(result).toMatchObject({
        isMergeEnabled: false,
        jobs: [{ id: output.id, pairIndex: 0, status: 'processing' }],
        totalJobs: 1,
      });
      expect(output).toMatchObject({
        brandId: MEDIA_BRAND,
        groupId: result.groupId,
        groupIndex: 0,
        organizationId: MEDIA_ORG,
        status: 'PROCESSING',
        userId: MEDIA_USER,
      });
      expect(metadataOf(output)).toMatchObject({ externalId: 'replicate-1' });
      expect(holds()).toMatchObject([
        {
          actorUserId: MEDIA_USER,
          amount: 5,
          idempotencyKey: `interpolation:${output.id}`,
          metadata: { assetId: output.id },
          organizationId: MEDIA_ORG,
          status: 'RESERVED',
          workloadId: output.id,
          workloadType: 'media-generation',
        },
      ]);
      expect(runs).toMatchObject([{ holds: [{ status: 'RESERVED' }] }]);
      expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 5 });
      expect(world.jobs).toEqual([]);
      expect(world.published).toMatchObject([
        {
          data: {
            progress: 0,
            status: 'processing',
            taskId: output.id,
            userId: MEDIA_USER,
          },
        },
      ]);
    });

    it('records the frames as the sources of the output', async () => {
      await create();

      expect(outputs()[0].sources).toEqual({
        connect: [{ id: START_1 }, { id: END_1 }],
      });
    });

    it('uses an Asset as a frame without recording it as a source', async () => {
      const result = await create({
        pairs: [{ endImageId: BANNER, startImageId: START_1 }],
      });

      expect(result.jobs).toMatchObject([{ status: 'processing' }]);
      expect(outputs()[0].sources).toEqual({ connect: [{ id: START_1 }] });
    });

    it('gives each batch its own group', async () => {
      const first = await create();
      const second = await create();

      expect(second.groupId).not.toBe(first.groupId);
    });

    it('starts every pair without waiting for the earlier ones', async () => {
      const finish: ((value: string) => void)[] = [];
      answer = () => new Promise((resolve) => finish.push(resolve));

      const batch = create({ pairs: [pair1, pair2] });
      await vi.waitFor(() => expect(finish).toHaveLength(2));
      for (const [index, resolve] of finish.entries())
        resolve(`replicate-${index}`);

      await expect(batch).resolves.toMatchObject({
        jobs: [{ status: 'processing' }, { status: 'processing' }],
      });
    });

    it('closes a loop with a pair from the last frame back to the first', async () => {
      const result = await create({ isLoopMode: true, pairs: [pair1, pair2] });

      expect(result.totalJobs).toBe(3);
      expect(prompts).toContainEqual(
        expect.objectContaining({
          endFrame: frameUrl(START_1),
          references: [frameUrl(END_2)],
        }),
      );
    });

    it('reports that the videos are to be merged', async () => {
      await expect(
        create({ isMergeEnabled: true, pairs: [pair1, pair2] }),
      ).resolves.toMatchObject({ isMergeEnabled: true });
      expect(outputs()).toMatchObject([
        { isMergeEnabled: true },
        { isMergeEnabled: true },
      ]);
    });
  });

  describe('price', () => {
    const perSecond = { cost: 0, pricingType: 'per-second' };

    it.each([undefined, 9])(
      'holds the provider price for the asked duration, five seconds by default (%s)',
      async (duration) => {
        Object.assign(model, perSecond, { providerCostUsd: 0.1 });
        const amount = billCreditsFromProviderCost(model, {
          duration: duration ?? 5,
          height: 720,
          width: 1280,
        });

        await create({ duration });

        expect(amount).toBeGreaterThan(0);
        expect(holds()).toMatchObject([{ amount }]);
        expect(prompts).toMatchObject([{ duration: duration ?? 5 }]);
      },
    );

    it.each([null, 0.1])(
      'prices the duration and resolution the provider will render, provider USD %s',
      async (providerCostUsd) => {
        Object.assign(model, perSecond, { costPerUnit: 10, providerCostUsd });
        const size = { duration: 8, height: 1080, width: 1920 };
        builtInput = { ...size, resolution: '1080p' };
        const live = billCreditsFromProviderCost(model, size);
        const amount =
          live === null
            ? calculateVideoGenerationCredits({
                ...size,
                isBatchSupported: false,
                modelKey: MODEL,
                outputs: 1,
                pricing: model,
                resolution: '1080p',
              }).credits
            : Math.ceil(live * 2);

        await create({ duration: 9 });

        expect(holds()).toMatchObject([{ amount }]);
        expect(runs).toMatchObject([{ input: builtInput }]);
      },
    );

    it('prices a fixed-frame model by its catalog duration', async () => {
      Object.assign(model, perSecond, { costPerUnit: 10, defaultDuration: 4 });
      builtInput = { frames_per_second: 16, num_frames: 81 };

      await create({ duration: 9 });

      expect(holds()).toMatchObject([{ amount: 40 }]);
    });

    it.each([
      ['fixed frames and no catalog duration', { num_frames: 81 }],
      ['a negative duration', { duration: -1 }],
      ['an endless duration', { duration: Number.POSITIVE_INFINITY }],
      ['a zero width', { width: 0 }],
      ['a height that is no number', { height: Number.NaN }],
    ])('makes nothing when the provider input has %s', async (_case, input) => {
      Object.assign(model, perSecond, {
        costPerUnit: 10,
        defaultDuration: null,
      });
      builtInput = input;

      await expect(create()).resolves.toMatchObject(refusedPair);

      expectNothingMade();
    });

    it('makes nothing for a model with no price', async () => {
      model.cost = 0;

      await expect(create()).resolves.toMatchObject(refusedPair);

      expectNothingMade();
    });

    it('runs a free model without a hold', async () => {
      Object.assign(model, { cost: 0, isFree: true });

      await expect(create()).resolves.toMatchObject({
        jobs: [{ status: 'processing' }],
      });

      expect(runs).toHaveLength(1);
      expect(holds()).toEqual([]);
    });
  });

  describe("the organization's own key", () => {
    it('runs on that key, holds no credits and keeps what completion needs', async () => {
      await create({}, byokRequest());

      const [output] = outputs();
      expect(runs).toMatchObject([{ apiKey: 'org-replicate-key' }]);
      expect(holds()).toEqual([]);
      expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 0 });
      expect(world.jobs).toEqual([]);
      expect(output.generationBilling).toBeTruthy();
    });

    it('runs a model that has no price', async () => {
      model.cost = 0;

      await create({}, byokRequest());

      expect(runs).toMatchObject([{ apiKey: 'org-replicate-key' }]);
    });

    it('refuses a key of another provider instead of charging the platform', async () => {
      await expect(create({}, byokRequest(ByokProvider.FAL))).rejects.toThrow(
        'Replicate',
      );

      expectNothingMade();
    });

    it('refuses a missing key before anything is made', async () => {
      byokKey = undefined;

      await expect(create({}, byokRequest())).rejects.toThrow('unavailable');

      expectNothingMade();
    });
  });

  describe("the guard's hold for the whole batch", () => {
    const interceptor = () =>
      new CreditsInterceptor(world.queue, world.service, world.logger, {
        closeDispatch: async () => undefined,
      } as never);

    /** The guard's hold on this route is charged from the response. */
    const guarded = async () => {
      const req = await world.guardedRequest(5);
      delete req.creditsConfig?.settlement;
      return req as unknown as CreditsGuardRequest;
    };

    it('is given back before the pairs take their own, and is not charged later', async () => {
      const req = await guarded();
      const outer = req.creditsConfig?.reservationId;

      const result = await create({}, req);
      await interceptor().settle(req as never, result as never);

      expect(holds()).toMatchObject([
        { id: outer, status: 'RELEASED' },
        { amount: 5, status: 'RESERVED' },
      ]);
      expect(runs[0].holds).toEqual([
        { status: 'RELEASED' },
        { status: 'RESERVED' },
      ]);
      expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 5 });
      expect(world.jobs).toEqual([]);
    });

    it('is given back when the batch is refused', async () => {
      const req = await guarded();
      const context = {
        switchToHttp: () => ({ getRequest: () => req }),
      } as unknown as ExecutionContext;

      await expect(
        firstValueFrom(
          interceptor().intercept(context, {
            handle: () => from(create({ modelKey: 'unknown/model' }, req)),
          }),
        ),
      ).rejects.toMatchObject({ status: 404 });

      expect(holds()).toMatchObject([{ status: 'RELEASED' }]);
      expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 0 });
      expect(runs).toEqual([]);
    });
  });

  describe('refused batches', () => {
    it.each([
      ['a model that does not exist', { modelKey: 'unknown/model' }, 404],
      ['a negative duration', { duration: -1 }, 400],
    ])('refuses %s', async (_case, body, status) => {
      await expect(create(body)).rejects.toMatchObject({ status });

      expectNothingMade();
    });

    it('refuses a model that cannot join two frames', async () => {
      model.hasInterpolation = false;

      await expect(create()).rejects.toMatchObject({ status: 400 });

      expectNothingMade();
    });

    it('refuses a brand of another organization', async () => {
      Object.assign(
        world.rows('brand').find((row) => row.id === MEDIA_BRAND) as Row,
        {
          organizationId: OTHER,
        },
      );

      await expect(create()).rejects.toMatchObject({ status: 403 });

      expectNothingMade();
    });
  });

  describe('frames', () => {
    const persona = (brandId: string, avatarIngredientId: string) =>
      world.seed('persona', {
        availabilityMode: 'OWNING_BRAND',
        availableBrandIds: [],
        avatarIngredientId,
        brandId,
        id: id(9),
        ingredients: [],
        organizationId: MEDIA_ORG,
        references: [],
      });

    it('refuses a character the brand may not use before credits or outputs', async () => {
      persona(OTHER, END_1);

      await expect(create()).rejects.toMatchObject({ status: 404 });

      expectNothingMade();
    });

    it('links the output to the character of its frames', async () => {
      persona(MEDIA_BRAND, END_1);

      await create();

      expect(outputs()).toMatchObject([{ personaId: id(9) }]);
    });

    it("never reads another organization's frame", async () => {
      world.rows('ingredient')[0].organizationId = OTHER;

      await expect(create()).resolves.toMatchObject(refusedPair);

      expectNothingMade();
    });

    it('fails only the pair whose frame is missing', async () => {
      const result = await create({
        pairs: [{ endImageId: END_1, startImageId: OTHER }, pair2],
      });

      expect(result.jobs).toMatchObject([
        { id: '', pairIndex: 0, status: 'failed' },
        { pairIndex: 1, status: 'processing' },
      ]);
      expect(outputs()).toHaveLength(1);
    });
  });

  describe('a pair that fails after its records exist', () => {
    it('fails the prompt when the video record cannot be written', async () => {
      world.failures.push({
        error: 'database unavailable',
        statement: 'ingredient.create',
      });

      await expect(create()).resolves.toMatchObject(refusedPair);

      expect(world.rows('prompt')).toMatchObject([{ status: 'FAILED' }]);
      expect(outputs()).toEqual([]);
      expect(holds()).toEqual([]);
      expect(runs).toEqual([]);
    });

    const expectCleanedUp = (output: Row) => {
      expect(output.status).toBe('FAILED');
      expect(world.rows('prompt')).toMatchObject([{ status: 'FAILED' }]);
      expect(activityActions()).toEqual(['video-failed']);
    };

    it.each([
      ['throws', () => Promise.reject(new Error('provider down'))],
      ['accepts nothing', () => Promise.resolve(null)],
    ])(
      'releases its hold and closes its records when Replicate %s',
      async (_case, outcome) => {
        answer = outcome;

        const result = await create();

        const [output] = outputs();
        expect(result.jobs).toMatchObject([
          { id: output.id, status: 'failed' },
        ]);
        expect(holds()).toMatchObject([{ status: 'RELEASED' }]);
        expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 0 });
        expectCleanedUp(output);
      },
    );

    it('still reports the failed output when the hold cannot be released', async () => {
      answer = async () => {
        world.failures.push({
          error: 'database unavailable',
          statement: 'creditReservation.updateMany',
        });
        throw new Error('provider rejected');
      };

      const result = await create();

      const [output] = outputs();
      expect(result.jobs).toMatchObject([{ id: output.id, status: 'failed' }]);
      expect(holds()).toMatchObject([{ status: 'RESERVED' }]);
      expectCleanedUp(output);
    });

    it('sends only the funded pair to Replicate and fails the other', async () => {
      world.wallet.balance = 7;

      const result = await create({ pairs: [pair1, pair2] });

      const [first, second] = outputs();
      expect(result.jobs).toMatchObject([
        { id: first.id, status: 'processing' },
        { id: second.id, status: 'failed' },
      ]);
      expect(runs).toHaveLength(1);
      expect(holds()).toMatchObject([{ workloadId: first.id }]);
      expect(outputs().map((row) => row.status)).toEqual([
        'PROCESSING',
        'FAILED',
      ]);
      expect(world.rows('prompt').map((row) => row.status)).toEqual([
        'PROCESSING',
        'FAILED',
      ]);
      expect(activityActions().sort()).toEqual([
        'video-failed',
        'video-processing',
      ]);
    });
  });

  describe('an accepted job whose id cannot be saved', () => {
    const breakMetadata = () => {
      answer = async () => {
        world.failures.push({
          error: 'metadata unavailable',
          statement: 'metadata.update',
        });
        return 'replicate-1';
      };
    };

    it('stays processing and queues the id for recovery with its hold open', async () => {
      breakMetadata();

      const result = await create();

      const [output] = outputs();
      expect(result.jobs).toMatchObject([
        { id: output.id, status: 'processing' },
      ]);
      expect(metadataOf(output).externalId).toBeUndefined();
      expect(world.jobs).toMatchObject([
        {
          acceptedGeneration: {
            externalId: 'replicate-1',
            ingredientId: output.id,
          },
          amount: 0,
          organizationId: MEDIA_ORG,
          userId: MEDIA_USER,
        },
      ]);
      expect(holds()).toMatchObject([{ status: 'RESERVED' }]);
    });

    it('keeps the hold open and tells operators when recovery is down too', async () => {
      breakMetadata();
      world.queue.queueDeduction = async () => {
        throw new Error('queue unavailable');
      };

      const result = await create();

      expect(result.jobs).toMatchObject([{ status: 'processing' }]);
      expect(holds()).toMatchObject([{ status: 'RESERVED' }]);
      expect(world.errors).toContainEqual(
        expect.stringContaining('operator reconciliation'),
      );
    });
  });
});
