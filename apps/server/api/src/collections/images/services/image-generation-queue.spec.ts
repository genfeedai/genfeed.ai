import type { ImageGenerationContext } from '@api/collections/images/services/image-generation.types';
import { imageDispatchClaimsFixture } from '@api/collections/images/services/image-generation-dispatch-claim.fixture';
import { ImageGenerationFailureEventsService } from '@api/collections/images/services/image-generation-failure-events.service';
import {
  buildImageGenerationJobId,
  serializeImageGenerationJobData,
} from '@api/collections/images/services/image-generation-job.util';
import { ImageGenerationProviderDispatchService } from '@api/collections/images/services/image-generation-provider-dispatch.service';
import { ImageGenerationProviderRegistryService } from '@api/collections/images/services/image-generation-provider-registry.service';
import { ImageGenerationQueueService } from '@api/collections/images/services/image-generation-queue.service';
import { ImageGenerationReceiptsService } from '@api/collections/images/services/image-generation-receipts.service';
import { FalImageGenerationProviderAdapter } from '@api/collections/images/services/providers/fal-image-generation-provider.adapter';
import { FliqImageGenerationProviderAdapter } from '@api/collections/images/services/providers/fliq-image-generation-provider.adapter';
import { HiggsFieldImageGenerationProviderAdapter } from '@api/collections/images/services/providers/higgsfield-image-generation-provider.adapter';
import { KlingAiImageGenerationProviderAdapter } from '@api/collections/images/services/providers/klingai-image-generation-provider.adapter';
import { LeonardoImageGenerationProviderAdapter } from '@api/collections/images/services/providers/leonardo-image-generation-provider.adapter';
import { ReplicateImageGenerationProviderAdapter } from '@api/collections/images/services/providers/replicate-image-generation-provider.adapter';
import { SdxlImageGenerationProviderAdapter } from '@api/collections/images/services/providers/sdxl-image-generation-provider.adapter';
import {
  ActivitySource,
  ByokProvider,
  IngredientStatus,
  ModelProvider,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { ImageGenerationJobData } from '@genfeedai/contracts/queue';
import type { LoggerService } from '@libs/logger/logger.service';
import type { JobsOptions, Queue } from 'bullmq';
import { beforeEach, describe, expect, it } from 'vitest';

interface StoredIngredient {
  generationError?: string | null;
  id: string;
  metadata?: { externalId?: string | null; id?: string };
  organizationId: string;
  s3Key?: string;
  status: IngredientStatus;
}

interface StoredJob {
  data: ImageGenerationJobData;
  name: string;
  opts: JobsOptions;
  state: 'waiting' | 'completed';
}

describe('Image generation durable BullMQ queue', () => {
  let ingredients: Map<string, StoredIngredient>;
  let queuedJobs: Map<string, StoredJob>;
  let enqueueFailure: Error | null;
  let boundOutputs: Array<{ credits: number; ingredientId: string }>;
  let releasedOutputs: Array<{ ingredientId: string; organizationId: string }>;
  let settledOutputs: Array<{ ingredientId: string; organizationId: string }>;
  let releasedPools: string[];
  let failedNotifications: Array<{
    errorMessage: string;
    ingredientId: string;
  }>;
  let failedWebhooks: Array<{ errorMessage: string; generationId: string }>;
  let completedWebhooks: string[];
  let falCalls: Array<{
    apiKeyOverride?: string;
    endpoint: string;
    input: unknown;
  }>;
  let leonardoCalls: string[];
  let byokKeys: Map<string, { apiKey: string } | null>;
  let service: ImageGenerationProviderDispatchService;
  let dispatchClaims: ReturnType<typeof imageDispatchClaimsFixture>;

  const buildContext = (
    overrides: Partial<ImageGenerationContext> = {},
  ): ImageGenerationContext => {
    const ingredientId =
      overrides.ingredientData?.id?.toString() ?? 'img_primary_1';
    const organizationId = overrides.user?.organizationId ?? 'org-1';
    ingredients.set(ingredientId, {
      id: ingredientId,
      metadata: { externalId: null, id: 'meta-1' },
      organizationId,
      status: IngredientStatus.PROCESSING,
    });
    const controller = new AbortController();
    return {
      abortSignal: controller.signal,
      brand: {
        description: 'Brand desc',
        id: 'brand-1',
        label: 'Brand',
        organizationId,
        primaryColor: '#111111',
        secondaryColor: '#ffffff',
        text: 'Brand text',
      } as unknown as ImageGenerationContext['brand'],
      brandPromptBranding: {} as ImageGenerationContext['brandPromptBranding'],
      createImageDto: {
        height: 1024,
        model: MODEL_KEYS.FAL_NANO_BANANA_2,
        outputs: 1,
        text: 'A sunlit mountain ridge',
        width: 1024,
      } as ImageGenerationContext['createImageDto'],
      height: 1024,
      ingredientData: {
        id: ingredientId,
        parentId: null,
        toString: () => ingredientId,
      } as unknown as ImageGenerationContext['ingredientData'],
      metadataData: {
        id: 'meta-1',
      } as unknown as ImageGenerationContext['metadataData'],
      model: MODEL_KEYS.FAL_NANO_BANANA_2,
      modelProvider: ModelProvider.FAL,
      outputs: 1,
      pendingIngredientIds: [ingredientId],
      personaId: null,
      promptBuilderBrand: { label: 'Brand' },
      promptData: {
        id: 'prompt-1',
        original: 'A sunlit mountain ridge',
      } as unknown as ImageGenerationContext['promptData'],
      providerInput: { prompt: 'A sunlit mountain ridge' },
      referenceIds: [],
      referenceImageUrl: null,
      referenceImageUrls: [],
      request: {
        creditsConfig: {
          amount: 10,
          description: 'Image generation',
          reservationId: 'res-pool-1',
          settlement: 'completion',
          source: ActivitySource.IMAGE_GENERATION,
        },
        headers: { authorization: 'Bearer secret-token' },
        socket: { destroy: () => undefined },
        user: {
          brandId: 'brand-1',
          id: 'auth-1',
          organizationId,
          userId: 'user-1',
        },
      } as unknown as ImageGenerationContext['request'],
      user: {
        brandId: 'brand-1',
        id: 'auth-1',
        organizationId,
        userId: 'user-1',
      } as unknown as ImageGenerationContext['user'],
      waitForCompletion: false,
      websocketUrl: `/images/${ingredientId}`,
      width: 1024,
      ...overrides,
    };
  };

  beforeEach(() => {
    ingredients = new Map();
    queuedJobs = new Map();
    enqueueFailure = null;
    boundOutputs = [];
    releasedOutputs = [];
    settledOutputs = [];
    releasedPools = [];
    failedNotifications = [];
    failedWebhooks = [];
    completedWebhooks = [];
    falCalls = [];
    leonardoCalls = [];
    byokKeys = new Map();

    const logger = {
      error: () => undefined,
      log: () => undefined,
      warn: () => undefined,
    } as unknown as LoggerService;

    const fakeQueue = {
      add: async (
        name: string,
        data: ImageGenerationJobData,
        opts: JobsOptions = {},
      ) => {
        if (enqueueFailure) {
          throw enqueueFailure;
        }
        const id = String(opts.jobId ?? `auto-${queuedJobs.size + 1}`);
        if (id.includes(':')) {
          throw new Error('Custom Id cannot contain :');
        }
        queuedJobs.set(id, { data, name, opts, state: 'waiting' });
        return { id };
      },
      getJob: async (jobId: string) => {
        const record = queuedJobs.get(jobId);
        if (!record) return undefined;
        return {
          getState: async () => record.state,
          remove: async () => {
            queuedJobs.delete(jobId);
          },
        };
      },
    } as unknown as Queue<ImageGenerationJobData>;

    const providerRegistry = new ImageGenerationProviderRegistryService(
      new KlingAiImageGenerationProviderAdapter({
        queueGenerateImage: async () => 'kling-1',
      } as never),
      new FalImageGenerationProviderAdapter({
        generateImage: async (
          endpoint: string,
          input: unknown,
          apiKeyOverride?: string,
        ) => {
          falCalls.push({ apiKeyOverride, endpoint, input });
          return { url: 'https://fal.media/generated-image.png' };
        },
      } as never),
      new FliqImageGenerationProviderAdapter({} as never),
      new LeonardoImageGenerationProviderAdapter({
        generateImage: async (prompt: string) => {
          leonardoCalls.push(prompt);
          return 'leo-gen-1';
        },
      } as never),
      new ReplicateImageGenerationProviderAdapter({
        cancelPrediction: async () => undefined,
        generateTextToImage: async () => 'rep-1',
        getPrediction: async () => ({
          output: ['https://replicate.delivery/out.png'],
          status: 'succeeded',
        }),
      } as never),
      new SdxlImageGenerationProviderAdapter(),
      new HiggsFieldImageGenerationProviderAdapter({
        generateTextToImage: async () => ({ requestId: 'hf-1' }),
        waitForImageCompletion: async () => ({
          imageUrls: ['https://higgsfield.example.com/out.png'],
        }),
      } as never),
    );

    const imagesService = {
      findOne: async (where: { id: string; organizationId: string }) => {
        const row = ingredients.get(where.id);
        if (!row || row.organizationId !== where.organizationId) return null;
        return row;
      },
      patch: async (id: string, data: Record<string, unknown>) => {
        const row = ingredients.get(id);
        if (row) Object.assign(row, data);
        return row;
      },
      patchAll: async (
        where: { id: string; organizationId: string; status: IngredientStatus },
        data: Record<string, unknown>,
      ) => {
        const row = ingredients.get(where.id);
        if (
          !row ||
          row.organizationId !== where.organizationId ||
          row.status !== where.status
        ) {
          return { modifiedCount: 0 };
        }
        Object.assign(row, data);
        return { modifiedCount: 1 };
      },
    };

    const metadataService = {
      patch: async (metadataId: string, patch: { externalId?: string }) => {
        for (const row of ingredients.values()) {
          if (row.metadata?.id === metadataId && patch.externalId) {
            row.metadata.externalId = patch.externalId;
          }
        }
      },
    };

    let extraDocSeq = 0;
    const sharedService = {
      createMediaDocuments: async (
        user: { organizationId: string },
        _params: Record<string, unknown>,
      ) => {
        extraDocSeq += 1;
        const id = `img_extra_${extraDocSeq}`;
        const metadataId = `meta_extra_${extraDocSeq}`;
        ingredients.set(id, {
          id,
          metadata: { externalId: null, id: metadataId },
          organizationId: user.organizationId,
          status: IngredientStatus.PROCESSING,
        });
        return {
          ingredientData: { id, toString: () => id },
          metadataData: { id: metadataId },
        };
      },
    };

    dispatchClaims = imageDispatchClaimsFixture();
    service = new ImageGenerationProviderDispatchService(
      { record: async () => ({ id: 'act-1' }) } as never,
      new ImageGenerationFailureEventsService(
        {
          notifyFailedImageGeneration: async (
            ingredientId: string,
            _ws: string,
            _user: unknown,
            _room: string,
            errorMessage: string,
          ) => {
            failedNotifications.push({ errorMessage, ingredientId });
          },
        } as never,
        {
          emitGenerationCompleted: async (evt: { generationId: string }) => {
            completedWebhooks.push(evt.generationId);
          },
          emitGenerationFailed: async (evt: {
            errorMessage: string;
            generationId: string;
          }) => {
            failedWebhooks.push(evt);
          },
        } as never,
      ),
      {
        uploadToS3: async (id: string) => ({
          height: 1024,
          publicUrl: `https://cdn.genfeed.ai/images/${id}.png`,
          s3Key: `images/${id}.png`,
          size: 4096,
          width: 1024,
        }),
      } as never,
      {
        bindOutput: async (
          _req: unknown,
          output: { credits: number; ingredientId: string },
        ) => {
          boundOutputs.push(output);
        },
        deferPoolRelease: (req: {
          creditsConfig?: { isPoolReleaseDeferred?: boolean };
        }) => {
          if (req.creditsConfig) {
            req.creditsConfig.isPoolReleaseDeferred = true;
          }
        },
        hasPool: () => true,
        releaseOutput: async (ingredientId: string, organizationId: string) => {
          releasedOutputs.push({ ingredientId, organizationId });
          return 'released';
        },
        releasePool: async (req: {
          creditsConfig?: { reservationId?: string };
        }) => {
          if (req.creditsConfig?.reservationId) {
            releasedPools.push(req.creditsConfig.reservationId);
          }
        },
        rememberAcceptedOutput: async () => undefined,
        settleOutput: async (ingredientId: string, organizationId: string) => {
          settledOutputs.push({ ingredientId, organizationId });
          return 'queued';
        },
      } as never,
      { recordGenerationCost: async () => undefined } as never,
      imagesService as never,
      logger,
      metadataService as never,
      providerRegistry,
      sharedService as never,
      {
        publishBackgroundTaskUpdate: async () => undefined,
        publishVideoComplete: async () => undefined,
      } as never,
      new ImageGenerationReceiptsService(
        {
          open: async () => undefined,
          recordAccepted: async () => undefined,
        } as never,
        providerRegistry,
      ),
      dispatchClaims as never,
      new ImageGenerationQueueService(fakeQueue, logger),
      {
        lookupApiKey: async (orgId: string, provider: ByokProvider) =>
          byokKeys.get(`${orgId}:${provider}`) ?? null,
      } as never,
    );
  });

  it('produces a colon-free deterministic jobId and JSON-serializable payload without secrets', () => {
    const jobId = buildImageGenerationJobId('img:tenant/42');
    expect(jobId).toBe('image-gen-img_tenant_42');
    expect(jobId).not.toContain(':');

    const context = buildContext();
    (
      context.request as unknown as {
        creditsConfig: Record<string, unknown>;
      }
    ).creditsConfig = {
      amount: 10,
      byokApiKeyOverride: 'sk-live-secret-do-not-serialize',
      byokApiSecretOverride: 'sec-live-secret-do-not-serialize',
      isByokBypass: true,
      provider: ByokProvider.FAL,
      reservationId: 'res-1',
      settlement: 'completion',
    };

    const serialized = serializeImageGenerationJobData(
      context,
      undefined,
      'fal',
    );
    const json = JSON.stringify(serialized);
    const roundTripped = JSON.parse(json) as ImageGenerationJobData;

    expect(roundTripped).toEqual(serialized);
    expect(json).not.toContain('sk-live-secret-do-not-serialize');
    expect(json).not.toContain('sec-live-secret-do-not-serialize');
    expect(json).not.toContain('Bearer secret-token');
    expect(roundTripped.billing.isByokBypass).toBe(true);
    expect(roundTripped.billing.byokProvider).toBe(ByokProvider.FAL);
  });

  it('enqueues background generation onto BullMQ with attempts=1 and executes it in the worker', async () => {
    const context = buildContext({ waitForCompletion: false });

    const plan = await service.dispatch(context);

    expect(plan).not.toBeNull();
    expect(falCalls).toEqual([]);
    expect(boundOutputs).toEqual([
      { credits: 10, ingredientId: 'img_primary_1' },
    ]);

    const jobId = buildImageGenerationJobId('img_primary_1');
    const stored = queuedJobs.get(jobId);
    expect(stored).toBeDefined();
    expect(stored?.opts).toMatchObject({
      attempts: 1,
      jobId,
      removeOnComplete: { age: 86_400, count: 1000 },
      removeOnFail: { age: 604_800, count: 2000 },
    });

    // Simulate BullMQ Redis serialization round-trip into the worker.
    const roundTripped = JSON.parse(
      JSON.stringify(stored?.data),
    ) as ImageGenerationJobData;
    await service.executeQueuedJob(roundTripped);

    expect(falCalls).toHaveLength(1);
    expect(ingredients.get('img_primary_1')?.status).toBe(
      IngredientStatus.GENERATED,
    );
    expect(settledOutputs).toEqual([
      { ingredientId: 'img_primary_1', organizationId: 'org-1' },
    ]);
    expect(completedWebhooks).toEqual(['img_primary_1']);
  });

  it('keeps synchronous waitForCompletion=true callers executing inline for pollable providers', async () => {
    const context = buildContext({
      createImageDto: {
        height: 1024,
        model: MODEL_KEYS.LEONARDOAI,
        outputs: 1,
        text: 'A glowing lighthouse',
        waitForCompletion: true,
        width: 1024,
      } as ImageGenerationContext['createImageDto'],
      model: MODEL_KEYS.LEONARDOAI,
      modelProvider: undefined,
      promptData: {
        id: 'prompt-leo',
        original: 'A glowing lighthouse',
      } as unknown as ImageGenerationContext['promptData'],
      waitForCompletion: true,
    });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(queuedJobs.size).toBe(0);
    expect(leonardoCalls).toEqual(['A glowing lighthouse']);
    expect(ingredients.get('img_primary_1')?.metadata?.externalId).toBe(
      'leo-gen-1',
    );
  });

  it('marks placeholders FAILED and refunds reserved credits when enqueue fails', async () => {
    const context = buildContext({ outputs: 2, waitForCompletion: false });
    enqueueFailure = new Error('Redis queue unavailable');

    await expect(service.dispatch(context)).rejects.toThrow(
      'Redis queue unavailable',
    );

    expect(ingredients.get('img_primary_1')?.status).toBe(
      IngredientStatus.FAILED,
    );
    expect(releasedOutputs).toEqual([
      { ingredientId: 'img_primary_1', organizationId: 'org-1' },
    ]);
    expect(releasedPools).toEqual(['res-pool-1']);
    expect(failedNotifications).toEqual([
      {
        errorMessage: 'Redis queue unavailable',
        ingredientId: 'img_primary_1',
      },
    ]);
    expect(failedWebhooks).toEqual([
      expect.objectContaining({
        errorMessage: 'Redis queue unavailable',
        generationId: 'img_primary_1',
        kind: 'image',
        organizationId: 'org-1',
      }),
    ]);
    expect(falCalls).toEqual([]);
  });

  it('marks all preallocated editing batch outputs FAILED and refunds every hold when enqueue fails', async () => {
    const context = buildContext({
      createImageDto: {
        height: 1024,
        model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_LITE,
        outputs: 2,
        text: 'Edit the sky to sunset',
        width: 1024,
      } as ImageGenerationContext['createImageDto'],
      editing: {
        height: 1024,
        recipe: {
          contractVersion: '1',
          model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_LITE,
          operation: 'image-edit',
          outputs: 2,
          size: 'source',
          sourceIds: ['src-1'],
        },
        size: 'source',
        sourceIds: ['src-1'],
        sourceUrls: ['https://cdn.genfeed.ai/src-1.png'],
        width: 1024,
      },
      model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_LITE,
      modelProvider: ModelProvider.REPLICATE,
      outputs: 2,
      waitForCompletion: false,
    });
    enqueueFailure = new Error('Redis OOM');

    await expect(service.dispatch(context)).rejects.toThrow('Redis OOM');

    expect(ingredients.get('img_primary_1')?.status).toBe(
      IngredientStatus.FAILED,
    );
    expect(ingredients.get('img_extra_1')?.status).toBe(
      IngredientStatus.FAILED,
    );
    expect(releasedOutputs).toEqual(
      expect.arrayContaining([
        { ingredientId: 'img_primary_1', organizationId: 'org-1' },
        { ingredientId: 'img_extra_1', organizationId: 'org-1' },
      ]),
    );
    expect(releasedPools).toEqual(['res-pool-1']);
  });

  it('skips duplicate provider submission when the ingredient already has an externalId or terminal status', async () => {
    const context = buildContext({ waitForCompletion: false });
    await service.dispatch(context);
    const stored = queuedJobs.get(buildImageGenerationJobId('img_primary_1'));
    const jobData = JSON.parse(
      JSON.stringify(stored?.data),
    ) as ImageGenerationJobData;

    const existing = ingredients.get('img_primary_1');
    if (existing?.metadata) {
      existing.metadata.externalId = 'already-submitted-ext-id';
    }

    await service.executeQueuedJob(jobData);

    expect(falCalls).toEqual([]);
    expect(settledOutputs).toEqual([]);
  });

  it('skips a redelivered job whose provider submission already started', async () => {
    const context = buildContext({ waitForCompletion: false });
    await service.dispatch(context);
    const stored = queuedJobs.get(buildImageGenerationJobId('img_primary_1'));
    const jobData = JSON.parse(
      JSON.stringify(stored?.data),
    ) as ImageGenerationJobData;
    dispatchClaims.isSubmissionStarted.mockResolvedValue(true);

    await service.executeQueuedJob(jobData);

    expect(falCalls).toEqual([]);
    expect(settledOutputs).toEqual([]);
    expect(dispatchClaims.markSubmissionStarted).not.toHaveBeenCalled();
  });

  it('re-resolves BYOK keys inside the worker and fails closed without falling back to platform keys', async () => {
    const context = buildContext({ waitForCompletion: false });
    (
      context.request as unknown as {
        creditsConfig: Record<string, unknown>;
      }
    ).creditsConfig = {
      amount: 10,
      byokApiKeyOverride: 'org-fal-key-live',
      isByokBypass: true,
      provider: ByokProvider.FAL,
      settlement: 'completion',
    };

    await service.dispatch(context);
    const stored = queuedJobs.get(buildImageGenerationJobId('img_primary_1'));
    const jobData = JSON.parse(
      JSON.stringify(stored?.data),
    ) as ImageGenerationJobData;

    // 1. Key revoked before worker runs -> fails closed, never calls provider with platform key.
    await expect(service.executeQueuedJob(jobData)).rejects.toThrow(
      'The BYOK key that started this generation is no longer available',
    );
    expect(falCalls).toEqual([]);
    expect(ingredients.get('img_primary_1')?.status).toBe(
      IngredientStatus.FAILED,
    );

    // 2. Key present -> worker resolves it freshly and forwards it to the provider.
    ingredients.set('img_primary_1', {
      id: 'img_primary_1',
      metadata: { externalId: null, id: 'meta-1' },
      organizationId: 'org-1',
      status: IngredientStatus.PROCESSING,
    });
    byokKeys.set(`org-1:${ByokProvider.FAL}`, { apiKey: 'org-fal-key-live' });

    await service.executeQueuedJob(jobData);

    expect(falCalls).toHaveLength(1);
    expect(falCalls[0]?.apiKeyOverride).toBe('org-fal-key-live');
    expect(ingredients.get('img_primary_1')?.status).toBe(
      IngredientStatus.GENERATED,
    );
  });
});
