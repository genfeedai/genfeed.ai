import type { ImageGenerationContext } from '@api/collections/images/services/image-generation.types';
import { ImageGenerationDispatchClaimService } from '@api/collections/images/services/image-generation-dispatch-claim.service';
import { ImageGenerationFailureEventsService } from '@api/collections/images/services/image-generation-failure-events.service';
import { ImageGenerationProviderDispatchService } from '@api/collections/images/services/image-generation-provider-dispatch.service';
import { ImageGenerationProviderRegistryService } from '@api/collections/images/services/image-generation-provider-registry.service';
import { ImageGenerationReceiptsService } from '@api/collections/images/services/image-generation-receipts.service';
import { FalImageGenerationProviderAdapter } from '@api/collections/images/services/providers/fal-image-generation-provider.adapter';
import { FliqImageGenerationProviderAdapter } from '@api/collections/images/services/providers/fliq-image-generation-provider.adapter';
import { HiggsFieldImageGenerationProviderAdapter } from '@api/collections/images/services/providers/higgsfield-image-generation-provider.adapter';
import { KlingAiImageGenerationProviderAdapter } from '@api/collections/images/services/providers/klingai-image-generation-provider.adapter';
import { LeonardoImageGenerationProviderAdapter } from '@api/collections/images/services/providers/leonardo-image-generation-provider.adapter';
import { ReplicateImageGenerationProviderAdapter } from '@api/collections/images/services/providers/replicate-image-generation-provider.adapter';
import { SdxlImageGenerationProviderAdapter } from '@api/collections/images/services/providers/sdxl-image-generation-provider.adapter';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { MissingProviderKeyException } from '@api/helpers/exceptions/missing-provider-key/missing-provider-key.exception';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { FAL_IMAGE_STANDBY_REGISTRATIONS } from '@api/seeds/model-provider-offers.seed';
import type { FalRequestEnqueued } from '@api/services/integrations/fal/services/fal-request-ref';
import { toReplicateProviderError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { buildFlux3ImageInput } from '@api/services/prompt-builder/builders/replicate/flux-3-image.builder';
import { IngredientStatus, ModelProvider } from '@genfeedai/contracts';
import {
  FAL_IMAGE_STANDBY_OFFERS,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import { quoteModelBillablePricing } from '@genfeedai/pricing';
import { createMockLogger } from '@libs/logger/logger.mock';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ORG = 'org-1';
const ACTION = 'action-1';
const CDN = 'https://cdn.genfeed.ai';
const PROMPT = 'A cinematic sunrise';
const REFERENCE = `${CDN}/reference.png`;
/** What one picture holds of the request's credits. */
const SHARE = 10;

const KLING = MODEL_KEYS.KLINGAI_V2;
const FAL_MODEL = MODEL_KEYS.FAL_NANO_BANANA_2;
const IMAGEN = MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4;
/** Takes one output per provider call. */
const FLUX = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL;
/** Takes every output in one provider call. */
const BATCH_MODEL = MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_LITE;
const EDIT_MODEL = MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5;
const ROUTED_MODEL = 'test/model';

const { FAILED, GENERATED, PROCESSING } = IngredientStatus;

type Row = Record<string, unknown> & { id: string };
type Image = Row & { metadata: Row };
type Job = {
  /** Outputs whose credits were held when the provider got the job. */
  held: string[];
  input: Record<string, unknown>;
  /** The key of the organization, when it pays the provider itself. */
  key?: string;
  model: string;
  provider: string;
  /** Outputs with an opened receipt when the provider got the job. */
  receipts: string[];
  /** The images as they were stored when the provider got the job. */
  stored: Image[];
  /** How far the request's claim said it was when the provider got the job. */
  submission: unknown;
};
type Prediction = { error?: string; output?: unknown; status: string };

const picture = (id: string, index = 0) =>
  `https://replicate/${id}-${index}.png`;

const quoteFor = (outputs = 1) => {
  const quote = quoteModelBillablePricing(
    billableProfile(),
    { modelKey: ROUTED_MODEL, outputs, provider: 'replicate', requests: 1 },
    1,
    '2026-10-23T00:00:00.000Z',
  );
  if (quote.status !== 'priced') throw new Error(quote.reason);
  return quote.snapshot;
};

/** A price that names Replicate first and fal when Replicate refuses. */
const routedQuote = (outputs = 1) => {
  const quote = quoteFor(outputs);
  return {
    ...quote,
    routedDispatch: {
      endpoint: ROUTED_MODEL,
      executionModelKey: ROUTED_MODEL,
      fallback: {
        endpoint: 'fal/test',
        executionModelKey: 'fal/test',
        offerId: 'backup',
        provider: 'fal',
        providerCostUsd: 0.02,
        rateVersion: quote.rateVersion,
        schemaFamily: null,
      },
      offerId: 'primary',
      provider: 'replicate',
      schemaFamily: null,
    },
  };
};

const editOf = (outputs: number) => ({
  height: 1080,
  recipe: {
    contractVersion: 'ideogram-4-5-edit-2026-10-01',
    model: EDIT_MODEL,
    operation: 'image-edit',
    outputs,
    quality: 'medium',
    size: 'source',
    sourceIds: ['source'],
  },
  size: 'source',
  sourceIds: ['source'],
  sourceUrls: [`${CDN}/source.png`],
  width: 1920,
});

/**
 * The dispatch service on in-memory storage. The provider registry, its
 * adapters, the request claims and the receipt recorder are the real ones;
 * provider clients, tables, the wallet and notices only keep what they get.
 */
function createWorld(crun?: object) {
  const images: Image[] = [];
  const jobs: Job[] = [];
  const polls: Array<{ id: string; key?: string }> = [];
  const cancelled: string[] = [];
  const uploads: string[] = [];
  const claims: Row[] = [];
  const receipts: Array<
    Record<string, unknown> & { accepted: Array<Record<string, unknown>> }
  > = [];
  const holds = new Map<string, { credits: number; state: string }>();
  const pool = { left: 0, state: 'open' };
  const costs: Array<Record<string, unknown>> = [];
  const recovered: Array<Record<string, unknown>> = [];
  const failures: Array<Record<string, unknown>> = [];
  const events: Array<Record<string, unknown>> = [];
  const finished: Array<Record<string, unknown>> = [];
  const activities: Array<Record<string, unknown>> = [];
  const tasks: Array<Record<string, unknown>> = [];
  const errors: unknown[][] = [];
  const warnings: unknown[][] = [];
  const predictions = new Map<string, Job>();
  const abort = new AbortController();
  const offers = new Map<string, Record<string, unknown>>(
    Object.entries({
      backup: {
        endpoint: 'fal/test',
        properties: { output_format: { default: 'png', type: 'string' } },
        provider: 'fal',
      },
      primary: {
        endpoint: ROUTED_MODEL,
        properties: {},
        provider: 'replicate',
      },
    }).map(([id, { endpoint, properties, provider }]) => [
      id,
      {
        endpoint,
        provider,
        providerInputSchema: {
          additionalProperties: false,
          properties: { prompt: { type: 'string' }, ...properties },
          required: ['prompt'],
          type: 'object',
        },
        reviewedProviderContractVersion: quoteFor().rateVersion,
      },
    ]),
  );
  const world = {
    /** What the provider answers a job with: its id, or an error. */
    answer: async (_job: Job, position: number): Promise<string> =>
      `job-${position}`,
    /** Runs before the provider client sends anything. */
    beforeSubmission: () => {},
    isPictureTableFull: false,
    onActivity: () => {},
    onClaimWrite: (_change: Record<string, unknown>) => {},
    onMetadataWrite: (_id: string, _change: Record<string, unknown>) => {},
    onOfferRead: (_id: string) => {},
    onRecovery: () => {},
    onSettlement: () => {},
    onUpload: (_id: string) => {},
    /** What the provider says about a job it took. */
    poll: async (id: string, job: Job): Promise<Prediction> => ({
      output: Array.from(
        { length: Number(job.input.max_images ?? job.input.num_images ?? 1) },
        (_, index) => picture(id, index),
      ),
      status: 'succeeded',
    }),
    /** Outputs whose credits cannot be held. */
    refusedHolds: new Set<string>(),
  };

  const logger = Object.assign(createMockLogger(), {
    error: (...entry: unknown[]) => {
      errors.push(entry);
    },
    warn: (...entry: unknown[]) => {
      warnings.push(entry);
    },
  });
  const matches = (row: Row, query: Record<string, unknown>) =>
    Object.entries(query).every(
      ([field, wanted]) => wanted === undefined || row[field] === wanted,
    );
  const change = (row: Row, data: object) => {
    for (const [field, value] of Object.entries(data))
      if (value !== undefined) row[field] = value;
  };
  const addImage = (data: Record<string, unknown>): Image => {
    const position = images.length + 1;
    const image: Image = {
      ...structuredClone(data),
      id: `image-${position}`,
      isDeleted: false,
      metadata: { id: `metadata-${position}` },
      organizationId: ORG,
      status: PROCESSING,
    };
    images.push(image);
    return image;
  };
  const imagesService = {
    findOne: async (query: Record<string, unknown>) =>
      images.find((image) => matches(image, query)) ?? null,
    patch: async (id: string, data: object) => {
      for (const image of images) if (image.id === id) change(image, data);
    },
    patchAll: async (query: Record<string, unknown>, data: object) => {
      const found = images.filter((image) => matches(image, query));
      for (const image of found) change(image, data);
      return { modifiedCount: found.length };
    },
  };
  const dispatchClaims = new ImageGenerationDispatchClaimService({
    creditReservation: { findFirst: async () => null },
    ingredient: {
      findMany: async ({
        where: { id, isDeleted },
      }: {
        where: { id: { in: string[] }; isDeleted: boolean };
      }) =>
        images.filter(
          (image) => id.in.includes(image.id) && image.isDeleted === isDeleted,
        ),
    },
    mediaGenerationDispatch: {
      createMany: async ({ data: [row] }: { data: [Row] }) => {
        const { category, organizationId, sourceActionId } = row;
        const key = { category, organizationId, sourceActionId };
        if (claims.some((claim) => matches(claim, key))) return { count: 0 };
        claims.push({ ...row });
        return { count: 1 };
      },
      findUnique: async ({
        where: { organizationId_category_sourceActionId: key },
      }: {
        where: { organizationId_category_sourceActionId: object };
      }) => claims.find((claim) => matches(claim, { ...key })) ?? null,
      updateMany: async ({
        data,
        where,
      }: {
        data: Record<string, unknown>;
        where: Record<string, unknown>;
      }) => {
        world.onClaimWrite(data);
        const found = claims.filter((claim) => matches(claim, where));
        const pushed = data.ingredientIds as { push?: string[] } | undefined;
        for (const claim of found)
          change(claim, {
            ...data,
            ingredientIds: [
              ...(claim.ingredientIds as string[]),
              ...(pushed?.push ?? []),
            ],
          });
        return { count: found.length };
      },
    },
  } as never);

  const submit = async (
    provider: string,
    model: string,
    input: Record<string, unknown>,
    key?: string,
    onStarted?: () => unknown,
  ) => {
    world.beforeSubmission();
    await onStarted?.();
    const job: Job = {
      held: [...holds].flatMap(([id, { state }]) =>
        state === 'held' ? [id] : [],
      ),
      input,
      key,
      model,
      provider,
      receipts: receipts.map(({ ingredientId }) => String(ingredientId)),
      stored: structuredClone(images),
      submission: claims[0]?.submission,
    };
    jobs.push(job);
    const id = await world.answer(job, jobs.length);
    predictions.set(id, job);
    return id;
  };
  const closeHold = async (id: string, organizationId: string, to: string) => {
    const hold = holds.get(id);
    if (organizationId !== ORG || !hold) return 'no-hold';
    if (hold.state === 'held') hold.state = to;
    return hold.state;
  };

  const providerRegistry = new ImageGenerationProviderRegistryService(
    new KlingAiImageGenerationProviderAdapter({
      queueGenerateImage: (prompt: string, options: object) =>
        submit('klingai', KLING, { ...options, prompt }),
    } as never),
    new FalImageGenerationProviderAdapter({
      generateImage: async (
        endpoint: string,
        input: Record<string, unknown>,
        key?: string,
        onStarted?: () => unknown,
        onEnqueued?: FalRequestEnqueued,
      ) => {
        const requestId = await submit('fal', endpoint, input, key, onStarted);
        await onEnqueued?.({ endpoint, requestId });
        return { url: `https://fal/${requestId}.png` };
      },
    } as never),
    new FliqImageGenerationProviderAdapter({} as never),
    new LeonardoImageGenerationProviderAdapter({
      generateImage: (prompt: string, options: object) =>
        submit('leonardo', MODEL_KEYS.LEONARDOAI, { ...options, prompt }),
    } as never),
    new ReplicateImageGenerationProviderAdapter({
      cancelPrediction: async (id: string) => {
        cancelled.push(id);
      },
      generateTextToImage: (
        model: string,
        input: Record<string, unknown>,
        key?: string,
        onStarted?: () => unknown,
      ) => submit('replicate', model, input, key, onStarted),
      getPrediction: async (id: string, key?: string) => {
        polls.push({ id, key });
        const job = predictions.get(id);
        if (!job) throw new Error(`Unknown prediction ${id}`);
        return world.poll(id, job);
      },
    } as never),
    new SdxlImageGenerationProviderAdapter(),
    new HiggsFieldImageGenerationProviderAdapter({
      generateTextToImage: async ({
        modelKey,
        onProviderSubmissionStarted,
        ...input
      }: Record<string, unknown> & {
        modelKey: string;
        onProviderSubmissionStarted?: () => unknown;
      }) => ({
        requestId: await submit(
          'higgsfield',
          modelKey,
          input,
          undefined,
          onProviderSubmissionStarted,
        ),
      }),
      waitForImageCompletion: async (id: string) => ({
        imageUrls: [`https://higgsfield/${id}.png`],
      }),
    } as never),
    crun as never,
  );
  const service = new ImageGenerationProviderDispatchService(
    {
      record: async (activity: Record<string, unknown>) => {
        world.onActivity();
        activities.push(activity);
        return { id: `activity-${activities.length}` };
      },
    } as never,
    new ImageGenerationFailureEventsService(
      {
        notifyFailedImageGeneration: async (
          id: string,
          path: string,
          user: { userId: string },
          _room: string,
          message: string,
        ) => {
          failures.push({ id, message, path, userId: user.userId });
        },
      } as never,
      {
        emitGenerationCompleted: async (event: Record<string, unknown>) => {
          events.push({ ...event, type: 'completed' });
        },
        emitGenerationFailed: async (event: Record<string, unknown>) => {
          events.push({ ...event, type: 'failed' });
        },
      } as never,
    ),
    {
      uploadToS3: async (
        id: string,
        folder: string,
        { url }: { url: string },
      ) => {
        uploads.push(url);
        world.onUpload(id);
        return {
          height: 720,
          publicUrl: `${CDN}/${folder}/${id}.png`,
          s3Key: `${folder}/${id}.png`,
          size: 1024,
          thumbnailKey: `${folder}/${id}-thumb.webp`,
          width: 1280,
        };
      },
    } as never,
    {
      bindOutput: async (
        _request: unknown,
        { credits, ingredientId }: { credits: number; ingredientId: string },
      ) => {
        if (
          pool.state !== 'open' ||
          pool.left < credits ||
          world.refusedHolds.has(ingredientId)
        )
          throw new Error('Generation quote hold has ended');
        pool.left -= credits;
        holds.set(ingredientId, { credits, state: 'held' });
      },
      deferPoolRelease: (request: { creditsConfig?: object }) => {
        Object.assign(request.creditsConfig ?? {}, {
          isPoolReleaseDeferred: true,
        });
      },
      releaseOutput: (id: string, organizationId: string) =>
        closeHold(id, organizationId, 'released'),
      releasePool: async () => {
        pool.state = 'closed';
      },
      rememberAcceptedOutput: async (output: Record<string, unknown>) => {
        world.onRecovery();
        recovered.push(output);
      },
      settleOutput: async (id: string, organizationId: string) => {
        world.onSettlement();
        return closeHold(id, organizationId, 'charged');
      },
    } as never,
    {
      recordGenerationCost: async (cost: Record<string, unknown>) => {
        costs.push(cost);
      },
    } as never,
    imagesService as never,
    logger,
    {
      patch: async (id: string, data: Record<string, unknown>) => {
        world.onMetadataWrite(id, data);
        for (const { metadata } of images)
          if (metadata.id === id) change(metadata, data);
      },
      prisma: {
        modelProviderOffer: {
          findFirst: async ({ where: { id } }: { where: { id: string } }) => {
            world.onOfferRead(id);
            const executionModel = offers.get(id);
            return executionModel
              ? { executionModel, model: { pinnedProvider: null } }
              : null;
          },
        },
        providerRoutingSetting: { findUnique: async () => null },
      },
    } as never,
    providerRegistry,
    {
      createMediaDocuments: async (
        _user: unknown,
        data: Record<string, unknown>,
      ) => {
        if (world.isPictureTableFull) throw new Error('No room for a picture');
        const { id, metadata } = addImage(data);
        return { ingredientData: { id }, metadataData: { id: metadata.id } };
      },
    } as never,
    {
      publishBackgroundTaskUpdate: async (task: Record<string, unknown>) => {
        tasks.push(task);
      },
      publishVideoComplete: async (path: string, data: object) => {
        finished.push({ ...data, path });
      },
    } as never,
    new ImageGenerationReceiptsService(
      {
        // Receipts are written on the side: no request may wait for one.
        open: (receipt: Record<string, unknown>) => {
          receipts.push({ ...receipt, accepted: [] });
          return new Promise(() => {});
        },
        recordAccepted: ({
          ingredientId,
          ...accepted
        }: Record<string, unknown>) => {
          const receipt = receipts.find(
            (candidate) => candidate.ingredientId === ingredientId,
          );
          // As in the receipts table, only the first acceptance is written.
          if (receipt?.accepted.length === 0) {
            receipt.accepted.push(accepted);
          }
          return new Promise(() => {});
        },
      } as never,
      providerRegistry,
    ),
    dispatchClaims,
  );

  /** A saved, claimed and funded request for the first picture. */
  const request = async (
    overrides: Record<string, unknown> = {},
    funding: Record<string, unknown> = {},
  ): Promise<ImageGenerationContext> => {
    const outputs = Number(overrides.outputs ?? 1);
    const { id, metadata } = addImage({});
    pool.left = SHARE * outputs;
    const context = {
      abortSignal: abort.signal,
      brand: { id: 'brand-1' },
      brandPromptBranding: {},
      createImageDto: { prompt: PROMPT, seed: 42, sourceActionId: ACTION },
      height: 1080,
      ingredientData: { id, parentId: 'parent-1' },
      metadataData: { id: metadata.id },
      model: KLING,
      outputs,
      pendingIngredientIds: [id],
      promptBuilderBrand: { label: 'Brand' },
      promptData: { id: 'prompt-1', original: PROMPT },
      providerInput: { prompt: 'provider prompt' },
      referenceIds: [],
      referenceImageUrl: REFERENCE,
      referenceImageUrls: [REFERENCE],
      request: {
        creditsConfig: {
          amount: SHARE * outputs,
          reservationId: 'pool-1',
          settlement: 'completion',
          ...funding,
        },
      },
      style: 'cinematic',
      user: { id: 'auth-1', organizationId: ORG, userId: 'user-1' },
      waitForCompletion: false,
      websocketUrl: `/images/${id}`,
      width: 1920,
      ...overrides,
    } as unknown as ImageGenerationContext;
    await dispatchClaims.claim(context);
    return context;
  };

  return Object.assign(world, {
    abort,
    activities,
    cancelled,
    claims,
    costs,
    errors,
    events,
    failures,
    finished,
    holds,
    images,
    jobs,
    offers,
    polls,
    pool,
    receipts,
    recovered,
    request,
    /** What the same request gets when it is sent again: its images, or a new run. */
    repeat: () => dispatchClaims.findReplay(ORG, ACTION),
    /** Dispatches a request and waits until its work has ended. */
    run: async (
      overrides?: Record<string, unknown>,
      funding?: Record<string, unknown>,
    ) => {
      const context = await request(overrides, funding);
      const plan = await service.dispatch(context);
      const answer = await plan?.generationPromise;
      return { answer, context, plan };
    },
    service,
    /** Ends a picture from outside the request. */
    stop: (id: string, generationError: string) => {
      Object.assign(images.find((image) => image.id === id) ?? {}, {
        generationError,
        status: FAILED,
      });
    },
    tasks,
    uploads,
    warnings,
  });
}
type World = ReturnType<typeof createWorld>;

const statusesOf = ({ images }: World) => images.map(({ status }) => status);
const holdsOf = ({ holds }: World) => [...holds.values()].map((h) => h.state);
const externalIdsOf = ({ images }: World) =>
  images.map(({ metadata }) => metadata.externalId);

/** The first picture failed for good: refunded, reported, free to try again. */
const expectFailed = async (world: World, message: string) => {
  expect(world.images[0]).toMatchObject({
    generationError: message,
    isGenerationFailureConfirmed: true,
    status: FAILED,
  });
  expect(world.holds.get('image-1')?.state ?? 'released').toBe('released');
  expect(world.failures).toContainEqual({
    id: 'image-1',
    message,
    path: '/images/image-1',
    userId: 'user-1',
  });
  expect(world.events).toContainEqual(
    expect.objectContaining({
      errorMessage: message,
      generationId: 'image-1',
      type: 'failed',
    }),
  );
  expect(await world.repeat()).toBeNull();
};

/** Nobody knows whether the provider took the job, so nothing may be undone. */
const expectUncertain = async (world: World) => {
  expect(statusesOf(world)).toEqual([PROCESSING]);
  expect(holdsOf(world)).toEqual(['held']);
  expect(world.failures).toEqual([]);
  expect(world.events).toEqual([]);
  expect(await world.repeat()).toEqual({ ingredientIds: ['image-1'] });
};

describe('ImageGenerationProviderDispatchService', () => {
  beforeEach(() => {
    // Without a public webhook address, Replicate jobs are always polled.
    vi.stubEnv('GENFEEDAI_WEBHOOKS_URL', '');
  });

  describe('provider choice', () => {
    it('sends KlingAI the typed prompt, the size and the reference', async () => {
      const world = createWorld();

      const { answer, plan } = await world.run();

      expect(plan?.kind).toBe('poll-single');
      expect(answer).toBe('job-1');
      expect(world.jobs).toMatchObject([
        {
          input: {
            height: 1080,
            model: KLING,
            prompt: PROMPT,
            reference: REFERENCE,
            style: 'cinematic',
            width: 1920,
          },
          provider: 'klingai',
          // Known before the job starts, so a cancel can find the provider.
          stored: [{ metadata: { externalProvider: 'klingai' } }],
        },
      ]);
      expect(world.images).toMatchObject([
        {
          metadata: { externalId: 'job-1', promptId: 'prompt-1' },
          status: PROCESSING,
        },
      ]);
      expect(holdsOf(world)).toEqual(['held']);
    });

    it('sends Leonardo the typed prompt, the size and the style', async () => {
      const world = createWorld();

      const { plan } = await world.run({ model: MODEL_KEYS.LEONARDOAI });

      expect(plan?.kind).toBe('poll-single');
      expect(world.jobs).toMatchObject([
        {
          input: {
            height: 1080,
            prompt: PROMPT,
            style: 'cinematic',
            width: 1920,
          },
          provider: 'leonardo',
        },
      ]);
      expect(externalIdsOf(world)).toEqual(['job-1']);
    });

    it('saves the picture Higgsfield returns, with its thumbnail', async () => {
      const world = createWorld();

      const { plan } = await world.run({ model: MODEL_KEYS.HIGGSFIELD_SOUL });

      expect(plan?.kind).toBe('poll-single');
      expect(world.jobs).toMatchObject([
        { model: MODEL_KEYS.HIGGSFIELD_SOUL, submission: 'started' },
      ]);
      expect(world.jobs[0].input).toEqual({
        aspectRatio: '16:9',
        batchSize: 1,
        organizationId: ORG,
        prompt: PROMPT,
      });
      expect(world.uploads).toEqual(['https://higgsfield/job-1.png']);
      expect(world.images).toMatchObject([
        {
          s3Key: 'images/image-1.png',
          status: GENERATED,
          thumbnailKey: 'images/image-1-thumb.webp',
        },
      ]);
    });

    it('sends a fal partner model to its own endpoint', async () => {
      const world = createWorld();

      await world.run({
        model: 'fal/google/nano-banana-2-lite',
        modelEndpoint: 'google/nano-banana-2-lite',
        modelProvider: ModelProvider.FAL,
      });

      expect(world.jobs).toMatchObject([
        {
          input: { prompt: PROMPT },
          model: 'google/nano-banana-2-lite',
          provider: 'fal',
        },
      ]);
    });

    it('keeps the same endpoint on Replicate when Replicate sells it', async () => {
      const world = createWorld();

      await world.run({
        model: 'google/nano-banana-2-lite',
        modelEndpoint: 'google/nano-banana-2-lite',
        modelProvider: ModelProvider.REPLICATE,
      });

      expect(world.jobs).toMatchObject([
        { model: 'google/nano-banana-2-lite', provider: 'replicate' },
      ]);
    });

    it('starts nothing for SDXL, which no provider runs', async () => {
      const world = createWorld();

      const { plan } = await world.run({ model: MODEL_KEYS.SDXL });

      expect(plan).toBeNull();
      expect(world.jobs).toEqual([]);
      expect(world.holds.size).toBe(0);
      expect(statusesOf(world)).toEqual([PROCESSING]);
    });

    it('sends FLUX Schnell the compiled brief as it is', async () => {
      const world = createWorld();
      const compiledDispatch = {
        aspect_ratio: '16:9',
        num_outputs: 1,
        output_format: 'jpg',
        prompt: 'a sunset over the ocean',
      };

      await world.run({ compiledDispatch, model: FLUX });

      expect(world.jobs).toMatchObject([{ model: FLUX }]);
      expect(world.jobs[0].input).toEqual(compiledDispatch);
    });

    it("starts and follows the job with the organization's own key (#5294)", async () => {
      const world = createWorld();

      await world.run(
        { model: IMAGEN },
        {
          byokApiKeyOverride: 'org-key',
          isByokBypass: true,
          provider: 'replicate',
        },
      );

      expect(world.jobs).toMatchObject([{ key: 'org-key', model: IMAGEN }]);
      expect(world.polls).toEqual([{ id: 'job-1', key: 'org-key' }]);
      expect(statusesOf(world)).toEqual([GENERATED]);
    });

    it('answers a quoted Crun request with the pictures Crun made', async () => {
      const { service } = createWorld({
        generateQuoted: async (
          { organizationId }: { organizationId: string },
          { model }: { model: string },
        ) => ({ data: { id: 'crun-image', model, organizationId } }),
      });
      const model = 'crun/google/nano-banana-pro';

      expect(
        await service.generateCrunQuoted(
          { organizationId: ORG } as never,
          { model } as never,
          {} as never,
          false,
        ),
      ).toEqual({ data: { id: 'crun-image', model, organizationId: ORG } });
    });

    it.each([
      [false, 503, 'CRUN_MODEL_UNAVAILABLE'],
      [true, 400, 'CRUN_INVALID_INPUT'],
    ])(
      'refuses a Crun quote it cannot run (unsupported context: %s)',
      (hasUnsupportedContext, status, code) => {
        const { service } = createWorld();
        const quote = () =>
          service.generateCrunQuoted(
            {} as never,
            { model: 'crun/google/nano-banana-pro' } as never,
            {} as never,
            hasUnsupportedContext,
          );

        expect(quote).toThrow(
          expect.objectContaining({ response: { code }, status }),
        );
      },
    );
  });

  describe('a finished picture', () => {
    it('is saved, charged, priced at its real size and announced', async () => {
      const world = createWorld();

      const { plan } = await world.run({ model: IMAGEN });

      expect(plan).toMatchObject({
        kind: 'poll-multiple',
        pollIds: ['image-1'],
      });
      expect(world.images).toMatchObject([
        {
          metadata: {
            externalId: 'job-1',
            externalProvider: 'replicate',
            height: 720,
            result: picture('job-1'),
            size: 1024,
            width: 1280,
          },
          promptId: 'prompt-1',
          s3Key: 'images/image-1.png',
          status: GENERATED,
        },
      ]);
      expect([...world.holds]).toEqual([
        ['image-1', { credits: SHARE, state: 'charged' }],
      ]);
      expect(world.costs).toEqual([
        {
          brandId: 'brand-1',
          category: 'image',
          height: 720,
          ingredientId: 'image-1',
          modelKey: IMAGEN,
          organizationId: ORG,
          width: 1280,
        },
      ]);
      expect(world.finished).toEqual([
        {
          id: 'image-1',
          ingredientId: 'image-1',
          path: '/images/image-1',
          status: 'completed',
        },
      ]);
      expect(world.events).toEqual([
        {
          brandId: 'brand-1',
          generationId: 'image-1',
          kind: 'image',
          model: IMAGEN,
          organizationId: ORG,
          output: {
            mimeType: null,
            storageKey: 'images/image-1.png',
            url: `${CDN}/images/image-1.png`,
          },
          type: 'completed',
        },
      ]);
    });

    it('stays finished, priced and announced when charging it fails', async () => {
      const world = createWorld();
      const error = new Error('settlement unavailable');
      world.onSettlement = () => {
        throw error;
      };

      await world.run({ model: IMAGEN });

      expect(statusesOf(world)).toEqual([GENERATED]);
      expect(world.costs).toHaveLength(1);
      expect(world.events).toMatchObject([{ type: 'completed' }]);
      expect(world.errors).toEqual([
        ['Image credit settlement failed', error, { ingredientId: 'image-1' }],
      ]);
    });

    it('has its job id stored before the wait, so Stop can cancel it', async () => {
      const world = createWorld();
      let waiting: unknown;
      const { poll } = world;
      world.poll = (id, job) => {
        waiting = structuredClone(world.images[0].metadata);
        return poll(id, job);
      };

      await world.run({ model: IMAGEN });

      expect(waiting).toMatchObject({
        externalId: 'job-1',
        externalProvider: 'replicate',
      });
    });

    it('is cancelled at the provider when the request is stopped', async () => {
      const world = createWorld();
      world.poll = async () => {
        world.abort.abort();
        return { status: 'processing' };
      };

      await expect(world.run({ model: IMAGEN })).rejects.toThrow();

      expect(world.cancelled).toEqual(['job-1']);
      expect(world.uploads).toEqual([]);
      // The stop itself ends the picture; the dispatch must not call it failed.
      expect(statusesOf(world)).toEqual([PROCESSING]);
      expect(world.failures).toEqual([]);
      expect(world.errors).toEqual([]);
    });
  });

  describe('before the provider gets the job', () => {
    it('holds the credits, opens the receipt and marks the request as sent', async () => {
      const world = createWorld();

      await world.run();

      expect(world.jobs).toMatchObject([
        { held: ['image-1'], receipts: ['image-1'], submission: 'started' },
      ]);
    });

    it('sends nothing when that mark cannot be written', async () => {
      const world = createWorld();
      world.onClaimWrite = ({ submission }) => {
        if (submission) throw new Error('db down');
      };

      await expect(world.run()).rejects.toThrow('db down');

      expect(world.jobs).toEqual([]);
      await expectFailed(world, 'db down');
    });

    it('sends nothing when another request took over the claim', async () => {
      const world = createWorld();
      const context = await world.request();
      world.claims[0].ingredientId = 'image-of-another-request';

      await expect(world.service.dispatch(context)).rejects.toMatchObject({
        response: { code: 'IMAGE_SUBMISSION_UNRESOLVED' },
      });

      expect(world.jobs).toEqual([]);
      expect(statusesOf(world)).toEqual([FAILED]);
      expect(world.claims).toMatchObject([{ state: 'active' }]);
    });

    it('fails the picture and frees the credits when they cannot be held', async () => {
      const world = createWorld();
      world.refusedHolds.add('image-1');

      await expect(world.run()).rejects.toThrow(
        'Generation quote hold has ended',
      );

      expect(world.jobs).toEqual([]);
      expect(world.pool).toEqual({ left: SHARE, state: 'closed' });
      await expectFailed(world, 'Generation quote hold has ended');
    });

    it('fails a picture its caller could not link', async () => {
      const world = createWorld();
      const error = new Error('link failed');

      await expect(
        world.service.failPlaceholderBeforeDispatch(
          await world.request(),
          error,
        ),
      ).rejects.toBe(error);

      await expectFailed(world, 'link failed');
    });
  });

  describe('a failed job', () => {
    it('fails the picture, returns its credits and says why', async () => {
      const world = createWorld();
      world.answer = async () => {
        throw new Error('Kling unreachable');
      };

      await expect(world.run()).rejects.toThrow('Kling unreachable');

      await expectFailed(world, 'Kling unreachable');
      expect(world.events).toEqual([
        {
          brandId: 'brand-1',
          errorMessage: 'Kling unreachable',
          generationId: 'image-1',
          kind: 'image',
          model: KLING,
          organizationId: ORG,
          type: 'failed',
        },
      ]);
    });

    it('leaves a picture alone that was finished in the meantime', async () => {
      const world = createWorld();
      world.answer = async () => {
        Object.assign(world.images[0], { status: GENERATED });
        throw new Error('provider rejected');
      };

      await expect(world.run()).rejects.toThrow('provider rejected');

      expect(world.images).toMatchObject([{ status: GENERATED }]);
      expect(world.images[0].generationError).toBeUndefined();
      expect(holdsOf(world)).toEqual(['held']);
      expect(world.failures).toEqual([]);
      expect(world.events).toEqual([]);
    });

    it('is refunded when no provider key is configured', async () => {
      const world = createWorld();
      world.beforeSubmission = () => {
        throw new MissingProviderKeyException('Replicate', 'REPLICATE_KEY');
      };

      await expect(
        world.run({ model: IMAGEN }, { modelQuote: quoteFor() }),
      ).rejects.toThrow(MissingProviderKeyException);

      expect(world.jobs).toEqual([]);
      await expectFailed(world, 'Missing provider key: REPLICATE_KEY');
    });

    it('is refunded when Replicate refuses it for lack of credit', async () => {
      const world = createWorld();
      const refusal = toReplicateProviderError({ response: { status: 402 } });
      world.answer = async () => {
        throw refusal;
      };

      await expect(
        world.run({ model: IMAGEN }, { modelQuote: quoteFor() }),
      ).rejects.toBe(refusal);

      await expectFailed(world, refusal.message);
    });

    it('keeps its credits when the connection was lost after it was sent', async () => {
      const world = createWorld();
      world.answer = async () => {
        throw new Error('socket hang up');
      };

      await expect(
        world.run({ model: IMAGEN }, { modelQuote: quoteFor() }),
      ).rejects.toThrow('socket hang up');

      await expectUncertain(world);
    });

    it('keeps its credits when following an accepted job fails', async () => {
      const world = createWorld();
      world.poll = async () => {
        throw new Error('poll network outage');
      };

      await expect(world.run({ model: IMAGEN })).rejects.toThrow(
        'poll network outage',
      );

      await expectUncertain(world);
    });
  });

  it('keeps an answer it cannot read, so the picture can be recovered', async () => {
    const world = createWorld();
    const output = { file: picture('job-1') };
    world.poll = async () => ({ output, status: 'succeeded' });

    await expect(world.run({ model: IMAGEN })).rejects.toThrow();

    expect(world.images[0].metadata).toMatchObject({
      error: expect.stringContaining('recovery'),
      result: JSON.stringify(output),
    });
    await expectUncertain(world);
  });

  describe('a job id that cannot be stored', () => {
    const failing = () => {
      const world = createWorld();
      world.onMetadataWrite = (_id, { externalId }) => {
        if (externalId) throw new Error('metadata unavailable');
      };
      return world;
    };

    it('is handed to the recovery, and the picture keeps its credits', async () => {
      const world = failing();

      await world.run();

      expect(world.recovered).toEqual([
        {
          externalId: 'job-1',
          ingredientId: 'image-1',
          organizationId: ORG,
          userId: 'user-1',
        },
      ]);
      await expectUncertain(world);
    });

    it('does not fail the picture when the recovery is down too', async () => {
      const world = failing();
      world.onRecovery = () => {
        throw new Error('queue unavailable');
      };

      await world.run();

      expect(world.errors.at(-1)).toEqual([
        'Accepted image attachment recovery failed; retain its funding',
        new Error('queue unavailable'),
        { externalId: 'job-1', ingredientId: 'image-1' },
      ]);
      await expectUncertain(world);
    });
  });

  describe('a picture that timed out while its job was running', () => {
    const timeOut = (world: World, id = 'image-1') =>
      world.stop(id, INGREDIENT_PROCESSING_TIMEOUT_ERROR);

    it.each(['the result came', 'the upload ran'])(
      'is still saved and charged once when it timed out before %s',
      async (moment) => {
        const world = createWorld();
        if (moment === 'the upload ran') world.onUpload = () => timeOut(world);
        else {
          const { poll } = world;
          world.poll = (id, job) => {
            timeOut(world);
            return poll(id, job);
          };
        }

        await world.run({ model: IMAGEN });

        expect(world.uploads).toEqual([picture('job-1')]);
        expect(world.images).toMatchObject([
          { generationError: null, status: GENERATED },
        ]);
        expect(holdsOf(world)).toEqual(['charged']);
        expect(world.events).toMatchObject([{ type: 'completed' }]);
      },
    );

    it.each([
      ['provider failed', 'provider failed'],
      // The marker itself would let a later result reopen the picture.
      [INGREDIENT_PROCESSING_TIMEOUT_ERROR, 'Generation failed'],
    ])(
      'is failed for good when the provider reports "%s"',
      async (error, stored) => {
        const world = createWorld();
        world.poll = async () => {
          timeOut(world);
          return { error, status: 'failed' };
        };

        await expect(world.run({ model: IMAGEN })).rejects.toThrow(error);

        expect(world.images).toMatchObject([
          {
            generationError: stored,
            isGenerationFailureConfirmed: true,
            status: FAILED,
          },
        ]);
        expect(holdsOf(world)).toEqual(['released']);
      },
    );

    it('is refunded when the batch turns out not to contain it', async () => {
      const world = createWorld();
      world.poll = async (id) => {
        timeOut(world, 'image-2');
        return { output: [picture(id)], status: 'succeeded' };
      };

      await world.run({ model: BATCH_MODEL, outputs: 2 });

      expect(world.images).toMatchObject([
        { status: GENERATED },
        {
          generationError:
            'Provider completed without producing this requested output',
          isGenerationFailureConfirmed: true,
          status: FAILED,
        },
      ]);
      expect(holdsOf(world)).toEqual(['charged', 'released']);
    });
  });

  describe('a picture that was already ended', () => {
    it.each(['Cancelled by user', 'Provider rejected the prompt'])(
      'is not brought back by a late result: %s',
      async (reason) => {
        const world = createWorld();
        const { poll } = world;
        world.poll = (id, job) => {
          world.stop('image-1', reason);
          return poll(id, job);
        };

        await world.run({ model: IMAGEN });

        expect(world.uploads).toEqual([]);
        expect(world.images).toMatchObject([
          { generationError: reason, status: FAILED },
        ]);
        expect(holdsOf(world)).toEqual(['held']);
        expect(world.events).toEqual([]);
      },
    );

    it('stays cancelled when that happened during the upload (#9735)', async () => {
      const world = createWorld();
      world.onUpload = (id) => world.stop(id, 'Cancelled by user');

      await world.run({ model: IMAGEN });

      expect(world.images).toMatchObject([
        { generationError: 'Cancelled by user', status: FAILED },
      ]);
      expect(holdsOf(world)).toEqual(['held']);
      expect(world.finished).toEqual([]);
      expect(world.events).toEqual([]);
    });
  });

  describe('several pictures in separate jobs', () => {
    it('gives each fal picture its own job, credits and row', async () => {
      const world = createWorld();

      const { context, plan } = await world.run({
        model: FAL_MODEL,
        outputs: 2,
        personaId: 'persona-1',
      });

      expect(plan?.kind).toBe('background-only');
      expect(context.pendingIngredientIds).toEqual(['image-1', 'image-2']);
      const input = {
        image_size: { height: 1080, width: 1920 },
        image_url: REFERENCE,
        prompt: PROMPT,
        seed: 42,
      };
      expect(world.jobs.map((job) => job.input)).toEqual([input, input]);
      // The first picture is already paid for when the second job starts.
      expect(world.jobs.map(({ held }) => held)).toEqual([
        ['image-1'],
        ['image-2'],
      ]);
      expect(world.uploads).toEqual([
        'https://fal/job-1.png',
        'https://fal/job-2.png',
      ]);
      expect(world.images).toMatchObject([
        { status: GENERATED },
        {
          brandId: 'brand-1',
          generationPrompt: PROMPT,
          generationSeed: 42,
          parentId: 'parent-1',
          // Every output shows the character the request was admitted with.
          personaId: 'persona-1',
          promptId: 'prompt-1',
          status: GENERATED,
        },
      ]);
      expect([...world.holds.values()]).toEqual([
        { credits: SHARE, state: 'charged' },
        { credits: SHARE, state: 'charged' },
      ]);
      expect(world.pool).toEqual({ left: 0, state: 'closed' });
      // The first picture's activity belongs to the caller.
      expect(world.activities).toMatchObject([
        { entityId: 'image-2', organizationId: ORG, userId: 'user-1' },
      ]);
      expect(world.tasks).toMatchObject([
        { status: 'processing', taskId: 'image-2' },
      ]);
    });

    it('stores where fal queued each job before the picture is ready', async () => {
      const world = createWorld();
      const queued: unknown[] = [];
      world.onMetadataWrite = (id, { externalId }) => {
        if (externalId) queued.push([id, externalId]);
      };

      await world.run({
        model: FAL_MODEL,
        modelEndpoint: 'fal-ai/test',
        outputs: 2,
      });

      expect(queued).toEqual([
        ['metadata-1', 'fal-request:fal-ai/test:job-1'],
        ['metadata-1', 'https://fal/job-1.png'],
        ['metadata-2', 'fal-request:fal-ai/test:job-2'],
        ['metadata-2', 'https://fal/job-2.png'],
      ]);
    });

    it('runs at most four further jobs at once and keeps their order', async () => {
      const world = createWorld();
      let running = 0;
      let most = 0;
      world.answer = async (_job, position) => {
        running += 1;
        most = Math.max(most, running);
        // The earlier a job started, the later it ends.
        for (let turn = position; turn < 8; turn += 1)
          await new Promise((resolve) => setImmediate(resolve));
        running -= 1;
        return `job-${position}`;
      };

      const { plan } = await world.run({ model: FLUX, outputs: 6 });

      expect(most).toBe(4);
      expect(plan?.pollIds).toEqual(world.images.map(({ id }) => id));
      expect(externalIdsOf(world)).toEqual(
        world.images.map((_, index) => `job-${index + 1}`),
      );
      expect(world.images.map(({ metadata }) => metadata.result)).toEqual(
        world.images.map((_, index) => picture(`job-${index + 1}`)),
      );
    });

    it.each([
      ['poll network outage', PROCESSING, 'held'],
      ['provider confirmed failure', FAILED, 'released'],
    ])(
      'handles only the second picture when it ends with "%s"',
      async (message, status, hold) => {
        const world = createWorld();
        const { poll } = world;
        world.poll = async (id, job) => {
          if (id === 'job-1') return poll(id, job);
          if (hold === 'held') throw new Error(message);
          return { error: message, status: 'failed' };
        };

        await expect(world.run({ model: FLUX, outputs: 2 })).rejects.toThrow(
          message,
        );

        expect(externalIdsOf(world)).toEqual(['job-1', 'job-2']);
        expect(statusesOf(world)).toEqual([GENERATED, status]);
        expect(holdsOf(world)).toEqual(['charged', hold]);
        expect(world.failures.map(({ id }) => id)).toEqual(
          hold === 'held' ? [] : ['image-2'],
        );
        expect(world.pool.state).toBe('closed');
        // The first picture exists, so the request must not run again.
        expect(await world.repeat()).toEqual({
          ingredientIds: ['image-1', 'image-2'],
        });
      },
    );

    it('starts no further job when the first one fails', async () => {
      const world = createWorld();
      world.answer = async () => {
        throw new Error('provider rejected');
      };

      await expect(world.run({ model: FLUX, outputs: 3 })).rejects.toThrow(
        'provider rejected',
      );

      expect(world.jobs).toHaveLength(1);
      expect(world.images).toHaveLength(1);
      expect(world.pool).toEqual({ left: 2 * SHARE, state: 'closed' });
      await expectFailed(world, 'provider rejected');
    });

    it('keeps the first picture when a further one cannot be saved', async () => {
      const world = createWorld();
      const context = await world.request({ model: FLUX, outputs: 2 });
      world.isPictureTableFull = true;

      const plan = await world.service.dispatch(context);
      await expect(plan?.generationPromise).rejects.toThrow(
        'No room for a picture',
      );

      expect(world.jobs).toHaveLength(1);
      expect(statusesOf(world)).toEqual([GENERATED]);
      expect(holdsOf(world)).toEqual(['charged']);
      expect(world.failures).toEqual([]);
      expect(world.pool.state).toBe('closed');
    });

    it.each([
      [FAL_MODEL, false],
      [FLUX, true],
    ])(
      'keeps a finished %s picture whose activity failed (request fails: %s)',
      async (model, isRejected) => {
        const world = createWorld();
        world.onActivity = () => {
          throw new Error('feed down');
        };

        const outcome = await world
          .run({ model, outputs: 2 })
          .then(() => 'done')
          .catch((error: Error) => error.message);

        expect(outcome).toBe(isRejected ? 'feed down' : 'done');
        expect(statusesOf(world)).toEqual([GENERATED, GENERATED]);
        expect(holdsOf(world)).toEqual(['charged', 'charged']);
        expect(world.failures).toEqual([]);
      },
    );

    it('keeps every URL and starts nothing more when a job returns too many', async () => {
      const world = createWorld();
      const urls = [0, 1, 2, 3].map((index) => picture('job-1', index));
      world.poll = async () => ({ output: urls, status: 'succeeded' });

      await expect(world.run({ model: FLUX, outputs: 2 })).rejects.toThrow(
        'cardinality exceeds',
      );

      expect(world.jobs).toHaveLength(1);
      expect(world.images[0].metadata).toMatchObject({
        error: expect.stringContaining('recovery'),
        result: JSON.stringify(urls),
      });
      expect(world.uploads).toEqual([]);
      await expectUncertain(world);
    });
  });

  describe('several pictures in one job', () => {
    it('gives every picture its own file, job id and credits', async () => {
      const world = createWorld();
      const providerInput = { max_images: 3, prompt: 'provider prompt' };

      const { answer, plan } = await world.run({
        model: BATCH_MODEL,
        outputs: 3,
        providerInput,
      });

      expect(answer).toBe('job-1');
      expect(plan?.pollIds).toEqual(['image-1', 'image-2', 'image-3']);
      expect(world.jobs).toMatchObject([
        {
          held: ['image-1', 'image-2', 'image-3'],
          input: providerInput,
          model: BATCH_MODEL,
          submission: 'started',
        },
      ]);
      expect(world.images).toMatchObject(
        [0, 1, 2].map((index) => ({
          metadata: {
            externalId: `job-1_${index}`,
            externalProvider: 'replicate',
            result: picture('job-1', index),
          },
          status: GENERATED,
        })),
      );
      expect([...world.holds.values()]).toEqual(
        Array(3).fill({ credits: SHARE, state: 'charged' }),
      );
      expect(world.pool.state).toBe('closed');
      expect(world.tasks.map(({ taskId }) => taskId)).toEqual([
        'image-2',
        'image-3',
      ]);
    });

    it('opens a receipt for each picture first and notes what was accepted', async () => {
      const world = createWorld();

      await world.run({
        generationHarness: {
          appliedPacks: [],
          brandId: 'brand-1',
          enhancedPrompt: `${PROMPT} over brand-blue water`,
          originalPrompt: PROMPT,
          source: 'brand',
          status: 'applied',
        },
        model: BATCH_MODEL,
        outputs: 2,
        providerInput: { max_images: 2, prompt: 'provider prompt' },
      });

      expect(world.jobs[0].receipts).toEqual(['image-1', 'image-2']);
      expect(world.receipts).toMatchObject(
        [0, 1].map((index) => ({
          accepted: [
            {
              externalId: `job-1_${index}`,
              model: BATCH_MODEL,
              organizationId: ORG,
              provider: 'replicate',
            },
          ],
          actorId: 'user-1',
          brandId: 'brand-1',
          compiledPrompt: 'provider prompt',
          enhancedPrompt: `${PROMPT} over brand-blue water`,
          generationParameters: {
            height: 1080,
            outputs: 2,
            style: 'cinematic',
            width: 1920,
          },
          ingredientId: `image-${index + 1}`,
          mediaKind: 'image',
          model: BATCH_MODEL,
          organizationId: ORG,
          originalPrompt: PROMPT,
          parentIngredientId: 'image-1',
          provider: 'replicate',
        })),
      );
    });

    it.each(['a picture cannot be saved', 'its credits cannot be held'])(
      'sends nothing and refunds all when %s',
      async (cause) => {
        const world = createWorld();
        const context = await world.request(
          { model: BATCH_MODEL, outputs: 2 },
          { modelQuote: quoteFor(2) },
        );
        world.isPictureTableFull = cause === 'a picture cannot be saved';
        world.refusedHolds.add('image-2');
        const message = world.isPictureTableFull
          ? 'No room for a picture'
          : 'Generation quote hold has ended';

        const plan = await world.service.dispatch(context);
        await expect(plan?.generationPromise).rejects.toThrow(message);

        expect(world.jobs).toEqual([]);
        expect(new Set(statusesOf(world))).toEqual(new Set([FAILED]));
        expect(world.pool.state).toBe('closed');
        await expectFailed(world, message);
      },
    );

    it('keeps the credits of all when the connection was lost after it was sent', async () => {
      const world = createWorld();
      world.answer = async () => {
        throw new Error('socket hang up');
      };

      await expect(
        world.run(
          { model: BATCH_MODEL, outputs: 2 },
          { modelQuote: quoteFor(2) },
        ),
      ).rejects.toThrow('socket hang up');

      expect(statusesOf(world)).toEqual([PROCESSING, PROCESSING]);
      expect(holdsOf(world)).toEqual(['held', 'held']);
      expect(world.failures).toEqual([]);
      expect(await world.repeat()).toEqual({
        ingredientIds: ['image-1', 'image-2'],
      });
    });

    describe('of an edit', () => {
      const edit = (outputs: number) => ({
        editing: editOf(outputs),
        model: EDIT_MODEL,
        outputs,
        providerInput: { num_images: outputs, prompt: 'provider prompt' },
      });

      it('saves and funds every picture before the request returns', async () => {
        const world = createWorld();
        const context = await world.request(edit(3));

        const plan = await world.service.dispatch(context);

        const ids = ['image-1', 'image-2', 'image-3'];
        expect(context.pendingIngredientIds).toEqual(ids);
        expect([...world.holds.keys()]).toEqual(ids);

        await plan?.generationPromise;

        expect(world.jobs).toMatchObject([{ held: ids, model: EDIT_MODEL }]);
        expect(plan?.pollIds).toEqual(ids);
        expect(world.images).toMatchObject(
          [0, 1, 2].map((index) => ({
            metadata: {
              externalId: `job-1_${index}`,
              result: picture('job-1', index),
            },
            status: GENERATED,
          })),
        );
        expect(world.images[2]).toMatchObject({
          height: 1080,
          providerData: { imageEdit: editOf(3).recipe },
          sourceActionId: ACTION,
          width: 1920,
        });
        expect(holdsOf(world)).toEqual(['charged', 'charged', 'charged']);
        expect(world.pool.state).toBe('closed');
      });

      it('refunds every picture when one cannot be funded', async () => {
        const world = createWorld();
        world.refusedHolds.add('image-3');

        await expect(world.run(edit(3))).rejects.toThrow(
          'Generation quote hold has ended',
        );

        expect(world.jobs).toEqual([]);
        expect(statusesOf(world)).toEqual([FAILED, FAILED, FAILED]);
        expect(holdsOf(world)).toEqual(['released', 'released']);
        expect(world.pool).toEqual({ left: SHARE, state: 'closed' });
        expect(await world.repeat()).toBeNull();
      });
    });
  });

  describe('a price that names a second provider', () => {
    const routed = { model: ROUTED_MODEL };
    const refusedWith = (status: number) =>
      toReplicateProviderError({ response: { status } });
    const refuse = (world: World, error: Error) => {
      world.answer = async ({ provider }, position) => {
        if (provider === 'replicate') throw error;
        return `job-${position}`;
      };
    };

    it.each([
      ['has no credit left', 402],
      ['throttles the request', 429],
    ])('moves on to it when the first one %s', async (_reason, status) => {
      const world = createWorld();
      refuse(world, refusedWith(status));

      await world.run(routed, { modelQuote: routedQuote() });

      expect(world.jobs).toMatchObject([
        {
          input: { prompt: 'provider prompt' },
          model: ROUTED_MODEL,
          provider: 'replicate',
          stored: [{ metadata: { externalProvider: 'replicate' } }],
        },
        {
          // Built from the second provider's own schema.
          input: { output_format: 'png', prompt: 'provider prompt' },
          model: 'fal/test',
          provider: 'fal',
          stored: [{ metadata: { externalProvider: 'fal' } }],
        },
      ]);
      expect(world.images).toMatchObject([
        {
          metadata: {
            externalProvider: 'fal',
            result: 'https://fal/job-2.png',
          },
          status: GENERATED,
        },
      ]);
      // One picture, one share: the second try costs the person nothing.
      expect([...world.holds]).toEqual([
        ['image-1', { credits: SHARE, state: 'charged' }],
      ]);
      expect(world.costs).toMatchObject([{ modelKey: ROUTED_MODEL }]);
    });

    it('edits the same pictures on fal when Replicate refuses FLUX.3 Edit, and charges once', async () => {
      const { endpoint } = FAL_IMAGE_STANDBY_OFFERS.FLUX_3_EDIT;
      const registration = FAL_IMAGE_STANDBY_REGISTRATIONS.find(
        (entry) => entry.endpoint === endpoint,
      );
      const source = `${CDN}/source.png`;
      const world = createWorld();
      world.offers.set('backup', {
        ...world.offers.get('backup'),
        endpoint,
        providerInputSchema: registration?.schema,
      });
      refuse(world, refusedWith(402));
      const quote = routedQuote();

      await world.run(
        {
          ...routed,
          providerInput: buildFlux3ImageInput('add a boat', [source], '2k'),
        },
        {
          modelQuote: {
            ...quote,
            routedDispatch: {
              ...quote.routedDispatch,
              fallback: {
                ...quote.routedDispatch.fallback,
                endpoint,
                executionModelKey: `fal/${endpoint}`,
              },
            },
          },
        },
      );

      expect(world.jobs).toMatchObject([
        { provider: 'replicate' },
        {
          input: {
            aspect_ratio: 'auto',
            image_urls: [source],
            prompt: 'add a boat',
            resolution: '2k',
            safety_tolerance: 2,
          },
          model: endpoint,
          provider: 'fal',
        },
      ]);
      expect([...world.holds]).toEqual([
        ['image-1', { credits: SHARE, state: 'charged' }],
      ]);
    });

    it('tries the first one again for the next picture', async () => {
      const world = createWorld();
      world.answer = async (_job, position) => {
        if (position === 1) throw refusedWith(429);
        return `job-${position}`;
      };

      await world.run(
        { ...routed, outputs: 2 },
        { modelQuote: routedQuote(2) },
      );

      expect(world.jobs.map(({ provider }) => provider)).toEqual([
        'replicate',
        'fal',
        'replicate',
      ]);
      expect(world.images).toMatchObject([
        { metadata: { externalProvider: 'fal' }, status: GENERATED },
        { metadata: { externalProvider: 'replicate' }, status: GENERATED },
      ]);
      expect(world.receipts.at(-1)).toMatchObject({
        accepted: [{ externalId: 'job-3', provider: 'replicate' }],
        ingredientId: 'image-2',
      });
    });

    it('stays with the first one when that takes the job', async () => {
      const world = createWorld();

      await world.run(routed, { modelQuote: routedQuote() });

      expect(world.jobs).toMatchObject([{ provider: 'replicate' }]);
      expect(world.images).toMatchObject([
        { metadata: { externalProvider: 'replicate' }, status: GENERATED },
      ]);
    });

    it('does not use it when the first one may already be working', async () => {
      const lost = createWorld();
      refuse(lost, new Error('lost connection'));
      await expect(
        lost.run(routed, { modelQuote: routedQuote() }),
      ).rejects.toThrow('lost connection');
      expect(lost.jobs).toHaveLength(1);
      await expectUncertain(lost);

      const throttled = createWorld();
      throttled.poll = async () => {
        throw refusedWith(429);
      };
      await expect(
        throttled.run(routed, { modelQuote: routedQuote() }),
      ).rejects.toThrow('throttled');
      expect(throttled.jobs).toHaveLength(1);
    });

    it('does not repeat a request there that the first one found invalid', async () => {
      const world = createWorld();
      world.beforeSubmission = () => {
        throw new BadRequestException('invalid input');
      };

      await expect(
        world.run(routed, { modelQuote: routedQuote() }),
      ).rejects.toThrow('invalid input');

      expect(world.jobs).toEqual([]);
      await expectFailed(world, 'invalid input');
    });

    it("does not use it for a request on the organization's own key", async () => {
      const world = createWorld();
      refuse(world, refusedWith(402));

      await expect(
        world.run(routed, {
          byokApiKeyOverride: 'org-key',
          modelQuote: routedQuote(),
        }),
      ).rejects.toThrow('insufficient credit');

      expect(world.jobs).toMatchObject([
        { key: 'org-key', provider: 'replicate' },
      ]);
    });

    it.each([
      ['is gone', undefined],
      ['has a new price', { reviewedProviderContractVersion: 'newer' }],
      ['has a new endpoint', { endpoint: 'test/other' }],
    ])('asks for a new price when the first offer %s', async (_how, change) => {
      const world = createWorld();
      const offer = world.offers.get('primary');
      if (change) world.offers.set('primary', { ...offer, ...change });
      else world.offers.delete('primary');

      await expect(
        world.run(routed, { modelQuote: routedQuote() }),
      ).rejects.toThrow('Request a fresh quote.');

      expect(world.jobs).toEqual([]);
      expect(world.holds.size).toBe(0);
    });

    it.each([
      ['is gone', undefined, 'Provider routing changed'],
      [
        'has a new price',
        { reviewedProviderContractVersion: 'newer' },
        'Fallback provider contract changed',
      ],
      [
        'has a new endpoint',
        { endpoint: 'fal/other' },
        'Fallback provider contract changed',
      ],
    ])(
      'fails and refunds the refused picture when the second offer %s',
      async (_how, change, reason) => {
        const world = createWorld();
        refuse(world, refusedWith(402));
        const offer = world.offers.get('backup');
        if (change) world.offers.set('backup', { ...offer, ...change });
        else world.offers.delete('backup');

        await expect(
          world.run(routed, { modelQuote: routedQuote() }),
        ).rejects.toThrow('insufficient credit');

        expect(world.jobs).toMatchObject([{ provider: 'replicate' }]);
        await expectFailed(world, refusedWith(402).message);
        expect(world.warnings).toEqual([
          [
            'Image fallback provider cannot be used',
            {
              error: expect.stringContaining(reason),
              ingredientId: 'image-1',
              offerId: 'backup',
              provider: 'fal',
            },
          ],
        ]);
      },
    );

    it('reports a database failure while it reads the second offer', async () => {
      const world = createWorld();
      refuse(world, refusedWith(402));
      world.onOfferRead = (id) => {
        if (id === 'backup') throw new Error('db down');
      };

      await expect(
        world.run(routed, { modelQuote: routedQuote() }),
      ).rejects.toThrow('db down');

      expect(world.jobs).toMatchObject([{ provider: 'replicate' }]);
    });

    it('notes for each picture which provider really made it', async () => {
      const world = createWorld();
      let finishSecond = () => {};
      const isThirdDone = new Promise<void>((resolve) => {
        finishSecond = resolve;
      });
      world.answer = async ({ provider }, position) => {
        if (provider === 'fal') {
          finishSecond();
          return 'fal-job';
        }
        // The second job is still running while the third moves to fal.
        if (position === 2) await isThirdDone;
        if (position === 3) throw refusedWith(402);
        return `job-${position}`;
      };

      await world.run(
        { ...routed, outputs: 3 },
        { modelQuote: routedQuote(3) },
      );

      const made = [
        ['replicate', 'job-1'],
        ['replicate', 'job-2'],
        ['fal', 'https://fal/fal-job.png'],
      ];
      expect(world.images).toMatchObject(
        made.map(([externalProvider, externalId]) => ({
          metadata: { externalId, externalProvider },
          status: GENERATED,
        })),
      );
      expect(world.receipts).toMatchObject(
        made.map(([provider, externalId]) => ({
          accepted: expect.arrayContaining([
            expect.objectContaining({ externalId, provider }),
          ]),
        })),
      );
    });
  });
});
