import type { ImageGenerationContext } from '@api/collections/images/services/image-generation.types';
import { completeImageGeneration } from '@api/collections/images/services/image-generation-completion.util';
import { imageDispatchClaimsFixture } from '@api/collections/images/services/image-generation-dispatch-claim.fixture';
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
import {
  ReplicateProviderError,
  ReplicateSubmissionRefusedError,
  toReplicateProviderError,
} from '@api/services/integrations/replicate/errors/replicate-provider.error';
import {
  AgentFailureReason,
  IngredientStatus,
  ModelProvider,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { quoteModelBillablePricing } from '@genfeedai/pricing';
import { createMockLogger } from '@libs/logger/logger.mock';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('ImageGenerationProviderDispatchService', () => {
  const activitiesService = {
    record: vi.fn().mockResolvedValue({ id: 'activity-1' }),
  };
  const failedGenerationService = {
    notifyFailedImageGeneration: vi.fn(),
  };
  const filesClientService = {
    uploadToS3: vi.fn().mockResolvedValue({
      height: 1080,
      publicUrl: 'https://cdn.example.com/generated.png',
      s3Key: 'images/generated.png',
      size: 1024,
      width: 1920,
    }),
  };
  const falService = {
    generateImage: vi.fn(),
  };
  const imagesService = {
    findOne: vi.fn().mockResolvedValue({ status: IngredientStatus.PROCESSING }),
    patch: vi.fn(),
    patchAll: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
  };
  const klingAIService = {
    queueGenerateImage: vi.fn(),
  };
  const leonardoaiService = {
    generateImage: vi.fn(),
  };
  const loggerService = createMockLogger();
  const metadataService = {
    prisma: {
      modelProviderOffer: { findFirst: vi.fn() },
      providerRoutingSetting: { findUnique: vi.fn().mockResolvedValue(null) },
    },
    patch: vi.fn(),
  };
  const replicateService = {
    cancelPrediction: vi.fn().mockResolvedValue(undefined),
    generateTextToImage: vi.fn(),
    getPrediction: vi.fn().mockResolvedValue({
      output: ['https://replicate.example.com/generated.png'],
      status: 'succeeded',
    }),
  };
  const sharedService = {
    createMediaDocuments: vi.fn(),
  };
  const higgsFieldService = {
    generateTextToImage: vi.fn(),
    waitForImageCompletion: vi.fn(),
  };
  const websocketService = {
    publishBackgroundTaskUpdate: vi.fn(),
    publishVideoComplete: vi.fn(),
  };

  const providerRegistry = new ImageGenerationProviderRegistryService(
    new KlingAiImageGenerationProviderAdapter(klingAIService as never),
    new FalImageGenerationProviderAdapter(falService as never),
    new FliqImageGenerationProviderAdapter({} as never),
    new LeonardoImageGenerationProviderAdapter(leonardoaiService as never),
    new ReplicateImageGenerationProviderAdapter(replicateService as never),
    new SdxlImageGenerationProviderAdapter(),
    new HiggsFieldImageGenerationProviderAdapter(higgsFieldService as never),
  );
  const generationEventWebhookService = {
    emitGenerationCompleted: vi.fn().mockResolvedValue(undefined),
    emitGenerationFailed: vi.fn().mockResolvedValue(undefined),
  };
  const mediaGenerationCostService = {
    recordGenerationCost: vi.fn().mockResolvedValue(undefined),
  };
  const generationBilling = {
    bindOutput: vi.fn().mockResolvedValue(undefined),
    deferPoolRelease: vi.fn(),
    hasPool: vi.fn().mockReturnValue(false),
    releaseOutput: vi.fn().mockResolvedValue('no-hold'),
    releasePool: vi.fn().mockResolvedValue(undefined),
    rememberAcceptedOutput: vi.fn().mockResolvedValue(undefined),
    settleOutput: vi.fn().mockResolvedValue('no-hold'),
  };
  const mediaReceipts = {
    open: vi.fn().mockResolvedValue(undefined),
    recordAccepted: vi.fn().mockResolvedValue(undefined),
  };
  const dispatchClaims = imageDispatchClaimsFixture();
  const service = new ImageGenerationProviderDispatchService(
    activitiesService as never,
    new ImageGenerationFailureEventsService(
      failedGenerationService as never,
      generationEventWebhookService as never,
    ),
    filesClientService as never,
    generationBilling as never,
    mediaGenerationCostService as never,
    imagesService as never,
    loggerService,
    metadataService as never,
    providerRegistry,
    sharedService as never,
    websocketService as never,
    // The real recorder over a mocked receipt store: assertions see the
    // exact receipt input each output opens with.
    new ImageGenerationReceiptsService(
      mediaReceipts as never,
      providerRegistry,
    ),
    dispatchClaims as never,
  );

  it('delegates frozen Crun generation through the existing registry with the original arguments', async () => {
    const result = { data: { id: 'crun-output' } };
    const delegate = vi
      .spyOn(providerRegistry, 'generateCrunQuoted')
      .mockResolvedValueOnce(result as never);
    const user = { userId: 'user', organizationId: 'org' };
    const dto = { model: 'crun/google/nano-banana-pro' };
    const request = { user };
    try {
      await expect(
        service.generateCrunQuoted(
          user as never,
          dto as never,
          request as never,
          false,
        ),
      ).resolves.toBe(result);
      expect(delegate).toHaveBeenCalledWith(user, dto, request, false);
    } finally {
      delegate.mockRestore();
    }
  });
  it('preserves Crun rejection status for missing adapter and unsupported context', () => {
    const user = { userId: 'user', organizationId: 'org' };
    const dto = { model: 'crun/google/nano-banana-pro' };
    const request = {};
    for (const [unsupported, status, code] of [
      [false, 503, 'CRUN_MODEL_UNAVAILABLE'],
      [true, 400, 'CRUN_INVALID_INPUT'],
    ] as const) {
      try {
        service.generateCrunQuoted(
          user as never,
          dto as never,
          request as never,
          unsupported,
        );
        throw new Error('Expected rejection');
      } catch (error: unknown) {
        expect(error).toHaveProperty('status', status);
        expect(error).toHaveProperty('response', { code });
      }
    }
  });
  it('continues settlement failure through ordered cost recording and the completion event', async () => {
    const effects: string[] = [];
    const error = new Error('settlement unavailable');
    generationBilling.settleOutput.mockImplementationOnce(async () => {
      effects.push('settle');
      throw error;
    });
    mediaGenerationCostService.recordGenerationCost.mockImplementationOnce(
      async () => {
        effects.push('cost');
      },
    );
    generationEventWebhookService.emitGenerationCompleted.mockImplementationOnce(
      async () => {
        effects.push('event');
      },
    );
    const context = buildContext();
    const output = {
      storageKey: 'owned/image.png',
      url: 'https://cdn.test/image.png',
      mimeType: 'image/png',
    };
    await completeImageGeneration(
      {
        generationBilling: generationBilling as never,
        loggerService,
        mediaGenerationCostService: mediaGenerationCostService as never,
        generationEventWebhookService: generationEventWebhookService as never,
      },
      context,
      'ingredient-1',
      output,
      { width: 1280, height: 720 },
    );
    expect(effects).toEqual(['settle', 'cost', 'event']);
    expect(loggerService.error).toHaveBeenCalledWith(
      'Image credit settlement failed',
      error,
      { ingredientId: 'ingredient-1' },
    );
    expect(
      generationEventWebhookService.emitGenerationCompleted,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ generationId: 'ingredient-1', output }),
    );
  });
  const buildContext = (
    overrides: Partial<ImageGenerationContext> = {},
  ): ImageGenerationContext =>
    ({
      brand: { id: 'brand-1' },
      brandPromptBranding: {},
      createImageDto: {
        height: 1080,
        model: MODEL_KEYS.KLINGAI_V2,
        prompt: 'A cinematic sunrise',
        seed: 42,
        width: 1920,
      },
      height: 1080,
      ingredientData: { id: 'ingredient-1', parent: 'parent-1' },
      metadataData: { id: 'metadata-1' },
      model: MODEL_KEYS.KLINGAI_V2,
      outputs: 1,
      pendingIngredientIds: ['ingredient-1'],
      promptBuilderBrand: { label: 'Brand' },
      promptData: { id: 'prompt-1', original: 'A cinematic sunrise' },
      providerInput: { prompt: 'provider prompt' },
      brandId: 'brand-1',
      organizationId: 'organization-1',
      userId: 'user-1',
      referenceImageUrl: 'https://cdn.example.com/reference.png',
      referenceImageUrls: ['https://cdn.example.com/reference.png'],
      request: {},
      style: 'cinematic',
      user: {
        brandId: 'brand-1',
        id: 'auth-provider-user',
        organizationId: 'organization-1',
        userId: 'user-1',
      },
      waitForCompletion: false,
      websocketUrl: '/images/ingredient-1',
      width: 1920,
      abortSignal: new AbortController().signal,
      ...overrides,
    }) as unknown as ImageGenerationContext;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    'out-of-credit',
    'throttle',
    'accepted-then-throttled',
    'disconnected',
    'invalid-input',
  ] as const)(
    'routes image fallback once while retaining one admission: %s',
    async (failure) => {
      const quote = quoteModelBillablePricing(
        billableProfile(),
        {
          modelKey: 'test/model',
          provider: 'replicate',
          outputs: 1,
          requests: 1,
        },
        1,
        '2026-10-23T00:00:00.000Z',
      );
      if (quote.status !== 'priced') throw new Error(quote.reason);
      const routed = {
        offerId: 'primary',
        executionModelKey: 'test/model',
        endpoint: 'test/model',
        provider: 'replicate',
        schemaFamily: null,
        fallback: {
          offerId: 'backup',
          executionModelKey: 'fal/test',
          endpoint: 'fal/test',
          provider: 'fal',
          schemaFamily: null,
          rateVersion: quote.snapshot.rateVersion,
          providerCostUsd: 0.02,
        },
      };
      metadataService.prisma.modelProviderOffer.findFirst.mockImplementation(
        async ({ where }) => {
          const target = where.id === 'primary' ? routed : routed.fallback;
          return {
            model: { pinnedProvider: null },
            executionModel: {
              provider: target.provider,
              endpoint: target.endpoint,
              reviewedProviderContractVersion: quote.snapshot.rateVersion,
              providerInputSchema: {
                type: 'object',
                properties: { prompt: { type: 'string' } },
                required: ['prompt'],
                additionalProperties: false,
              },
            },
          };
        },
      );
      const error =
        failure === 'invalid-input'
          ? new BadRequestException('invalid input')
          : failure === 'disconnected'
            ? new Error('lost connection')
            : toReplicateProviderError({
                response: { status: failure === 'out-of-credit' ? 402 : 429 },
              });
      const retry = failure === 'out-of-credit' || failure === 'throttle';
      const primary = vi
        .fn()
        .mockRejectedValue(
          retry && error instanceof ReplicateProviderError
            ? new ReplicateSubmissionRefusedError(error)
            : error,
        );
      const backup = vi
        .fn()
        .mockResolvedValue({ kind: 'external-id', externalId: 'backup-job' });
      const prepare = vi
        .spyOn(providerRegistry, 'prepare')
        .mockImplementation(async (request) => ({
          additionalActivityFailure: 'fail',
          additionalFailureLabel: 'additional output',
          additionalPlaceholderFailureLabel: 'additional placeholder',
          completionKind: 'poll-single',
          failureLabel: 'image generation',
          generate: request.modelProvider === 'replicate' ? primary : backup,
          outputStrategy: 'single',
          trackAdditionalOutputsInResponse: false,
        }));
      const context = buildContext({
        model: 'test/model',
        request: {
          creditsConfig: {
            modelQuote: { ...quote.snapshot, routedDispatch: routed },
            amount: quote.snapshot.credits,
            reservationId: 'hold-1',
            settlement: 'completion',
          },
        } as never,
      });
      try {
        const plan = await service.dispatch(context);
        if (!retry) await expect(plan?.generationPromise).rejects.toBe(error);
        else {
          await plan?.generationPromise;
          expect(context.model).toBe('test/model');
          expect(context.modelProvider).toBe('fal');
        }
        expect(primary).toHaveBeenCalledTimes(1);
        expect(backup).toHaveBeenCalledTimes(retry ? 1 : 0);
        expect(generationBilling.bindOutput).toHaveBeenCalledTimes(1);
      } finally {
        prepare.mockRestore();
      }
    },
  );

  it('routes KlingAI with the existing request and metadata normalization', async () => {
    klingAIService.queueGenerateImage.mockImplementation(async () => {
      expect(metadataService.patch).toHaveBeenCalledWith(
        'metadata-1',
        expect.objectContaining({ externalProvider: 'klingai' }),
      );
      return 'kling-job-1';
    });
    const context = buildContext();

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(klingAIService.queueGenerateImage).toHaveBeenCalledWith(
      'A cinematic sunrise',
      expect.objectContaining({
        height: 1080,
        model: MODEL_KEYS.KLINGAI_V2,
        reference: 'https://cdn.example.com/reference.png',
        style: 'cinematic',
        width: 1920,
      }),
    );
    expect(metadataService.patch).toHaveBeenCalledWith(
      'metadata-1',
      expect.objectContaining({
        externalId: 'kling-job-1',
        promptId: 'prompt-1',
      }),
    );
    expect(plan?.kind).toBe('poll-single');
  });

  it('records realized provider dimensions instead of requested dimensions', async () => {
    replicateService.generateTextToImage.mockResolvedValue('replicate-job');
    filesClientService.uploadToS3.mockResolvedValueOnce({
      height: 720,
      publicUrl: 'https://cdn.example.com/provider-adjusted.png',
      s3Key: 'images/provider-adjusted.png',
      size: 1024,
      width: 1280,
    });
    const context = buildContext({
      height: 1080,
      model: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
      width: 1920,
    });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(
      mediaGenerationCostService.recordGenerationCost,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        height: 720,
        ingredientId: 'ingredient-1',
        width: 1280,
      }),
    );
  });

  it('writes the submission marker before the provider is called and binds the output', async () => {
    const order: string[] = [];
    dispatchClaims.markSubmissionStarted.mockImplementation(async () => {
      order.push('marker');
    });
    klingAIService.queueGenerateImage.mockImplementation(async () => {
      order.push('provider');
      return 'kling-job-1';
    });

    const plan = await service.dispatch(buildContext());
    await plan?.generationPromise;

    expect(order).toEqual(['marker', 'provider']);
    expect(dispatchClaims.bindOutput).toHaveBeenCalledWith(
      expect.anything(),
      'ingredient-1',
    );
  });

  it('does not call the provider when the submission marker cannot be written', async () => {
    dispatchClaims.markSubmissionStarted.mockRejectedValueOnce(
      new Error('db down'),
    );

    const plan = await service.dispatch(buildContext());
    await expect(plan?.generationPromise).rejects.toThrow('db down');

    expect(klingAIService.queueGenerateImage).not.toHaveBeenCalled();
  });

  it('emits a generation failure webhook when the provider throws', async () => {
    klingAIService.queueGenerateImage.mockRejectedValueOnce(
      new Error('Kling unreachable'),
    );
    const context = buildContext({ model: MODEL_KEYS.KLINGAI_V2 });

    const plan = await service.dispatch(context);
    await expect(plan?.generationPromise).rejects.toThrow('Kling unreachable');

    expect(
      failedGenerationService.notifyFailedImageGeneration,
    ).toHaveBeenCalled();
    expect(
      generationEventWebhookService.emitGenerationFailed,
    ).toHaveBeenCalledWith({
      brandId: 'brand-1',
      errorMessage: 'Kling unreachable',
      generationId: 'ingredient-1',
      kind: 'image',
      model: MODEL_KEYS.KLINGAI_V2,
      organizationId: 'organization-1',
    });
  });

  it('fails the placeholder and releases the hold when output admission is rejected', async () => {
    generationBilling.bindOutput.mockRejectedValueOnce(
      new Error('Generation quote hold has ended'),
    );
    const context = buildContext({
      model: MODEL_KEYS.KLINGAI_V2,
      request: {
        creditsConfig: {
          amount: 4,
          reservationId: 'hold-1',
          settlement: 'completion',
        },
      } as never,
    });

    await expect(service.dispatch(context)).rejects.toThrow(
      'Generation quote hold has ended',
    );

    expect(imagesService.patchAll).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ingredient-1',
        status: IngredientStatus.PROCESSING,
      }),
      expect.objectContaining({
        generationError: 'Generation quote hold has ended',
        status: IngredientStatus.FAILED,
      }),
    );
    expect(
      failedGenerationService.notifyFailedImageGeneration,
    ).toHaveBeenCalled();
    expect(generationBilling.releasePool).toHaveBeenCalledOnce();
    expect(klingAIService.queueGenerateImage).not.toHaveBeenCalled();
  });

  it('preserves completion when failure loses the terminal claim', async () => {
    const failure = new Error('provider rejected');
    klingAIService.queueGenerateImage.mockRejectedValueOnce(failure);
    imagesService.patchAll
      .mockResolvedValueOnce({ modifiedCount: 0 })
      .mockResolvedValueOnce({ modifiedCount: 0 });
    const plan = await service.dispatch(
      buildContext({ model: MODEL_KEYS.KLINGAI_V2 }),
    );
    await expect(plan?.generationPromise).rejects.toBe(failure);
    expect(imagesService.patchAll).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'organization-1',
        isDeleted: false,
        status: IngredientStatus.PROCESSING,
      }),
      expect.objectContaining({ status: IngredientStatus.FAILED }),
    );
    expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
    expect(
      failedGenerationService.notifyFailedImageGeneration,
    ).not.toHaveBeenCalled();
    expect(
      generationEventWebhookService.emitGenerationFailed,
    ).not.toHaveBeenCalled();
  });

  it('recovers a provider ID after metadata failure and keeps its hold', async () => {
    klingAIService.queueGenerateImage.mockResolvedValueOnce('accepted-image');
    metadataService.patch.mockImplementation(async (_id, metadata) => {
      if (metadata.externalId) throw new Error('metadata unavailable');
    });
    const plan = await service.dispatch(buildContext());
    await plan?.generationPromise;
    expect(generationBilling.rememberAcceptedOutput).toHaveBeenCalledWith({
      ingredientId: 'ingredient-1',
      externalId: 'accepted-image',
      organizationId: 'organization-1',
      userId: 'user-1',
    });
    expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
    expect(
      failedGenerationService.notifyFailedImageGeneration,
    ).not.toHaveBeenCalled();
    metadataService.patch.mockReset();
  });

  it.each(['network-outage', 'confirmed-failure'])(
    'uses the second output identity for early acceptance and handles %s after polling',
    async (outcome) => {
      replicateService.generateTextToImage
        .mockReset()
        .mockResolvedValueOnce('first-job')
        .mockResolvedValueOnce('second-job');
      replicateService.getPrediction.mockReset().mockResolvedValueOnce({
        status: 'succeeded',
        output: ['https://provider.example/first.png'],
      });
      if (outcome === 'network-outage')
        replicateService.getPrediction.mockRejectedValueOnce(
          new Error('poll network outage'),
        );
      else
        replicateService.getPrediction.mockResolvedValueOnce({
          status: 'failed',
          error: 'provider confirmed failure',
        });
      sharedService.createMediaDocuments.mockResolvedValueOnce({
        ingredientData: { id: 'ingredient-2' },
        metadataData: { id: 'metadata-2' },
      });
      const identities = new Map<string, string>();
      metadataService.patch.mockImplementation(async (id, metadata) => {
        if (metadata.externalId) identities.set(id, metadata.externalId);
      });
      const context = buildContext({
        model: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
        outputs: 2,
        request: {
          creditsConfig: {
            amount: 6,
            isByokBypass: true,
            byokApiKeyOverride: 'org-key',
          },
        } as never,
      });
      const plan = await service.dispatch(context);
      await expect(plan?.generationPromise).rejects.toThrow(
        outcome === 'network-outage'
          ? 'poll network outage'
          : 'provider confirmed failure',
      );
      expect(identities.get('metadata-1')).toBe('first-job');
      expect(identities.get('metadata-2')).toBe('second-job');
      expect(
        generationBilling.bindOutput.mock.calls.map(
          ([, output]) => output.ingredientId,
        ),
      ).toEqual(['ingredient-1', 'ingredient-2']);
      if (outcome === 'network-outage') {
        expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
        expect(
          failedGenerationService.notifyFailedImageGeneration,
        ).not.toHaveBeenCalled();
      } else {
        expect(generationBilling.releaseOutput).toHaveBeenCalledExactlyOnceWith(
          'ingredient-2',
          'organization-1',
        );
        expect(imagesService.patchAll).toHaveBeenCalledWith(
          expect.objectContaining({
            id: 'ingredient-2',
            status: IngredientStatus.PROCESSING,
            organizationId: 'organization-1',
            isDeleted: false,
          }),
          expect.objectContaining({ status: IngredientStatus.FAILED }),
        );
      }
      metadataService.patch.mockReset();
      replicateService.getPrediction.mockReset().mockResolvedValue({
        status: 'succeeded',
        output: ['https://provider.example/generated.png'],
      });
    },
  );

  it('fans out Fal outputs and tracks each placeholder', async () => {
    falService.generateImage
      .mockResolvedValueOnce({ url: 'https://fal.example.com/primary.png' })
      .mockResolvedValueOnce({ url: 'https://fal.example.com/second.png' });
    sharedService.createMediaDocuments.mockResolvedValue({
      ingredientData: { id: 'ingredient-2', parent: 'parent-1' },
      metadataData: { id: 'metadata-2' },
    });
    const context = buildContext({
      model: MODEL_KEYS.FAL_NANO_BANANA_2,
      outputs: 2,
    });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(falService.generateImage).toHaveBeenCalledTimes(2);
    expect(falService.generateImage).toHaveBeenCalledWith(
      MODEL_KEYS.FAL_NANO_BANANA_2,
      {
        image_size: { height: 1080, width: 1920 },
        image_url: 'https://cdn.example.com/reference.png',
        prompt: 'A cinematic sunrise',
        seed: 42,
      },
      undefined,
      expect.any(Function),
      expect.any(Function),
    );
    expect(context.pendingIngredientIds).toEqual([
      'ingredient-1',
      'ingredient-2',
    ]);
    expect(activitiesService.record).toHaveBeenCalledTimes(1);
    expect(plan?.kind).toBe('background-only');
  });

  it('links every additional output to the admitted character', async () => {
    falService.generateImage
      .mockResolvedValueOnce({ url: 'https://fal.example.com/primary.png' })
      .mockResolvedValueOnce({ url: 'https://fal.example.com/second.png' });
    sharedService.createMediaDocuments.mockResolvedValue({
      ingredientData: { id: 'ingredient-2', parent: 'parent-1' },
      metadataData: { id: 'metadata-2' },
    });
    const context = buildContext({
      model: MODEL_KEYS.FAL_NANO_BANANA_2,
      outputs: 2,
      personaId: 'persona-1',
    });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ personaId: 'persona-1' }),
    );
  });

  it('routes a non-prefix Fal partner endpoint by provider identity', async () => {
    falService.generateImage.mockResolvedValueOnce({
      url: 'https://fal.example.com/partner.png',
    });
    const context = buildContext({
      model: 'fal/google/nano-banana-2-lite',
      modelEndpoint: 'google/nano-banana-2-lite',
      modelProvider: ModelProvider.FAL,
    });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(falService.generateImage).toHaveBeenCalledWith(
      'google/nano-banana-2-lite',
      expect.objectContaining({ prompt: 'A cinematic sunrise' }),
      undefined,
      expect.any(Function),
      expect.any(Function),
    );
    expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
  });

  it('keeps a colliding endpoint on Replicate when its provider is Replicate', async () => {
    replicateService.generateTextToImage.mockResolvedValue('replicate-job');
    const context = buildContext({
      model: 'google/nano-banana-2-lite',
      modelEndpoint: 'google/nano-banana-2-lite',
      modelProvider: ModelProvider.REPLICATE,
    });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(replicateService.generateTextToImage).toHaveBeenCalledWith(
      'google/nano-banana-2-lite',
      expect.any(Object),
      undefined,
      expect.any(Function),
    );
    expect(falService.generateImage).not.toHaveBeenCalled();
  });

  it('routes Leonardo with its existing request and polling result', async () => {
    leonardoaiService.generateImage.mockResolvedValue('leonardo-job');
    const context = buildContext({ model: MODEL_KEYS.LEONARDOAI });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(leonardoaiService.generateImage).toHaveBeenCalledWith(
      'A cinematic sunrise',
      expect.objectContaining({
        height: 1080,
        style: 'cinematic',
        width: 1920,
      }),
    );
    expect(metadataService.patch).toHaveBeenCalledWith(
      'metadata-1',
      expect.objectContaining({ externalId: 'leonardo-job' }),
    );
    expect(plan?.kind).toBe('poll-single');
  });

  it('keeps the existing SDXL no-external-generation behavior typed', async () => {
    const context = buildContext({ model: MODEL_KEYS.SDXL });

    await expect(service.dispatch(context)).resolves.toBeNull();

    expect(falService.generateImage).not.toHaveBeenCalled();
    expect(klingAIService.queueGenerateImage).not.toHaveBeenCalled();
    expect(leonardoaiService.generateImage).not.toHaveBeenCalled();
    expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
  });

  it('routes Higgsfield Soul with the resolved outputUrls, finalizing like any external-id provider', async () => {
    higgsFieldService.generateTextToImage.mockResolvedValue({
      requestId: 'higgsfield-req-1',
    });
    higgsFieldService.waitForImageCompletion.mockResolvedValue({
      imageUrls: ['https://higgsfield.example.com/generated.png'],
    });
    filesClientService.uploadToS3.mockResolvedValueOnce({
      height: 1024,
      publicUrl: 'https://cdn.example.com/images/generated.png',
      s3Key: 'images/generated.png',
      size: 2048,
      thumbnailKey: 'images/generated-thumb.webp',
      thumbnailUrl: 'https://cdn.example.com/images/generated-thumb.webp',
      width: 1024,
    });
    const context = buildContext({ model: MODEL_KEYS.HIGGSFIELD_SOUL });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    // Soul 2 has no documented image_reference field. Output count still has
    // to reach the adapter so a batch request is not silently collapsed to 1.
    expect(higgsFieldService.generateTextToImage).toHaveBeenCalledWith({
      aspectRatio: '16:9',
      batchSize: 1,
      modelKey: MODEL_KEYS.HIGGSFIELD_SOUL,
      onProviderSubmissionStarted: expect.any(Function),
      organizationId: 'organization-1',
      prompt: 'A cinematic sunrise',
    });
    expect(higgsFieldService.waitForImageCompletion).toHaveBeenCalledWith(
      'higgsfield-req-1',
      { organizationId: 'organization-1' },
    );
    expect(imagesService.patchAll).toHaveBeenCalledWith(
      {
        id: 'ingredient-1',
        organizationId: 'organization-1',
        isDeleted: false,
        status: IngredientStatus.PROCESSING,
      },
      expect.objectContaining({
        s3Key: 'images/generated.png',
        status: IngredientStatus.GENERATED,
        thumbnailKey: 'images/generated-thumb.webp',
      }),
    );
    expect(plan?.kind).toBe('poll-single');
  });

  it('opens a receipt per batch output before dispatch and records each indexed acceptance', async () => {
    const model = MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_LITE;
    mediaReceipts.open.mockClear();
    mediaReceipts.recordAccepted.mockClear();
    // Receipt writes run detached: one that never settles cannot hold dispatch.
    mediaReceipts.open.mockReturnValue(new Promise(() => undefined));
    replicateService.generateTextToImage.mockImplementation(async () => {
      expect(mediaReceipts.open).toHaveBeenCalledTimes(2);
      return 'replicate-job';
    });
    replicateService.getPrediction.mockResolvedValue({
      output: [
        'https://replicate.example.com/generated-1.png',
        'https://replicate.example.com/generated-2.png',
      ],
      status: 'succeeded',
    });
    sharedService.createMediaDocuments.mockResolvedValueOnce({
      ingredientData: { id: 'ingredient-2', parent: 'parent-1' },
      metadataData: { id: 'metadata-2' },
    });
    const context = buildContext({
      model,
      outputs: 2,
      generationHarness: {
        originalPrompt: 'A cinematic sunrise',
        enhancedPrompt: 'A cinematic sunrise over brand-blue water',
        status: 'applied',
        source: 'brand',
        brandId: 'brand-1',
        appliedPacks: [],
      },
    });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(mediaReceipts.open.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({
        organizationId: 'organization-1',
        brandId: 'brand-1',
        actorId: 'user-1',
        ingredientId: 'ingredient-1',
        parentIngredientId: 'ingredient-1',
        mediaKind: 'image',
        provider: 'replicate',
        model,
        originalPrompt: 'A cinematic sunrise',
        enhancedPrompt: 'A cinematic sunrise over brand-blue water',
        compiledPrompt: 'provider prompt',
        generationParameters: {
          width: 1920,
          height: 1080,
          outputs: 2,
          style: 'cinematic',
        },
      }),
      expect.objectContaining({
        ingredientId: 'ingredient-2',
        parentIngredientId: 'ingredient-1',
      }),
    ]);
    expect(
      mediaReceipts.recordAccepted.mock.calls.map(([input]) => input),
    ).toEqual(
      expect.arrayContaining([
        {
          organizationId: 'organization-1',
          ingredientId: 'ingredient-1',
          provider: 'replicate',
          model,
          externalId: 'replicate-job_0',
        },
        {
          organizationId: 'organization-1',
          ingredientId: 'ingredient-2',
          provider: 'replicate',
          model,
          externalId: 'replicate-job_1',
        },
      ]),
    );
    expect(imagesService.patchAll).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'ingredient-2' }),
      expect.objectContaining({ status: IngredientStatus.GENERATED }),
    );
    mediaReceipts.open.mockResolvedValue(undefined);
  });

  it('normalizes batch Replicate outputs into indexed placeholders', async () => {
    const model = MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_LITE;
    replicateService.generateTextToImage.mockResolvedValue('replicate-job');
    replicateService.getPrediction.mockResolvedValue({
      output: [
        'https://replicate.example.com/generated-1.png',
        'https://replicate.example.com/generated-2.png',
        'https://replicate.example.com/generated-3.png',
      ],
      status: 'succeeded',
    });
    sharedService.createMediaDocuments
      .mockResolvedValueOnce({
        ingredientData: { id: 'ingredient-2', parent: 'parent-1' },
        metadataData: { id: 'metadata-2' },
      })
      .mockResolvedValueOnce({
        ingredientData: { id: 'ingredient-3', parent: 'parent-1' },
        metadataData: { id: 'metadata-3' },
      });
    const context = buildContext({ model, outputs: 3 });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(replicateService.generateTextToImage).toHaveBeenCalledWith(
      model,
      context.providerInput,
      undefined,
      expect.any(Function),
    );
    expect(replicateService.generateTextToImage).toHaveBeenCalledTimes(1);
    expect(metadataService.patch.mock.calls).toEqual(
      expect.arrayContaining([
        [
          'metadata-1',
          expect.objectContaining({ externalId: 'replicate-job_0' }),
        ],
        [
          'metadata-2',
          expect.objectContaining({ externalId: 'replicate-job_1' }),
        ],
        [
          'metadata-3',
          expect.objectContaining({ externalId: 'replicate-job_2' }),
        ],
      ]),
    );
    expect(plan?.pollIds).toEqual([
      'ingredient-1',
      'ingredient-2',
      'ingredient-3',
    ]);
    expect(filesClientService.uploadToS3).toHaveBeenCalledTimes(3);
    expect(imagesService.patchAll).toHaveBeenCalledWith(
      {
        id: 'ingredient-1',
        organizationId: 'organization-1',
        isDeleted: false,
        status: IngredientStatus.PROCESSING,
      },
      expect.objectContaining({ status: IngredientStatus.GENERATED }),
    );
  });

  it('reads live admitted edit documents in delayed submission and output callbacks', async () => {
    const model = MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5;
    replicateService.generateTextToImage.mockImplementation(
      async (
        _model: string,
        _input: unknown,
        _apiKey: unknown,
        onSubmission?: () => void,
      ) => {
        expect(
          generationBilling.bindOutput.mock.calls.map(
            (call) => call[1].ingredientId,
          ),
        ).toEqual(['ingredient-1', 'ingredient-2', 'ingredient-3']);
        onSubmission?.();
        return 'replicate-job';
      },
    );
    replicateService.getPrediction.mockResolvedValue({
      output: [
        'https://replicate.example.com/generated-1.png',
        'https://replicate.example.com/generated-2.png',
        'https://replicate.example.com/generated-3.png',
      ],
      status: 'succeeded',
    });
    sharedService.createMediaDocuments
      .mockResolvedValueOnce({
        ingredientData: { id: 'ingredient-2', parent: 'parent-1' },
        metadataData: { id: 'metadata-2' },
      })
      .mockResolvedValueOnce({
        ingredientData: { id: 'ingredient-3', parent: 'parent-1' },
        metadataData: { id: 'metadata-3' },
      });
    const context = buildContext({
      model,
      outputs: 3,
      editing: {
        sourceIds: ['source'],
        sourceUrls: ['https://cdn.example.com/source.png'],
        size: 'source',
        width: 1920,
        height: 1080,
        recipe: {
          operation: 'image-edit',
          contractVersion: 'ideogram-4-5-edit-2026-10-01',
          model,
          sourceIds: ['source'],
          size: 'source',
          quality: 'medium',
          outputs: 3,
        },
      },
    });

    Object.assign(context.request, { creditsConfig: { amount: 60 } });
    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(replicateService.generateTextToImage).toHaveBeenCalledWith(
      model,
      context.providerInput,
      undefined,
      expect.any(Function),
    );
    expect(replicateService.generateTextToImage).toHaveBeenCalledTimes(1);
    expect(metadataService.patch.mock.calls).toEqual(
      expect.arrayContaining([
        [
          'metadata-1',
          expect.objectContaining({ externalId: 'replicate-job_0' }),
        ],
        [
          'metadata-2',
          expect.objectContaining({ externalId: 'replicate-job_1' }),
        ],
        [
          'metadata-3',
          expect.objectContaining({ externalId: 'replicate-job_2' }),
        ],
      ]),
    );
    expect(metadataService.patch).toHaveBeenCalledWith('metadata-1', {
      result: JSON.stringify([
        'https://replicate.example.com/generated-1.png',
        'https://replicate.example.com/generated-2.png',
        'https://replicate.example.com/generated-3.png',
      ]),
    });
    expect(generationBilling.releasePool).toHaveBeenCalledOnce();
    expect(plan?.pollIds).toEqual([
      'ingredient-1',
      'ingredient-2',
      'ingredient-3',
    ]);
    expect(filesClientService.uploadToS3).toHaveBeenCalledTimes(3);
    expect(imagesService.patchAll).toHaveBeenCalledWith(
      {
        id: 'ingredient-1',
        organizationId: 'organization-1',
        isDeleted: false,
        status: IngredientStatus.PROCESSING,
      },
      expect.objectContaining({ status: IngredientStatus.GENERATED }),
    );
  });

  it('persists the Replicate job id before local polling so Stop can cancel it', async () => {
    const model = MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4;
    replicateService.generateTextToImage.mockResolvedValue('replicate-job');
    replicateService.getPrediction.mockImplementation(async () => {
      expect(metadataService.patch).toHaveBeenCalledWith(
        'metadata-1',
        expect.objectContaining({
          externalId: 'replicate-job',
          externalProvider: 'replicate',
        }),
      );
      return {
        output: ['https://replicate.example.com/generated.png'],
        status: 'succeeded',
      };
    });
    const context = buildContext({ model });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(replicateService.generateTextToImage).toHaveBeenCalledTimes(1);
  });

  it('dispatches FLUX Schnell from the compiled brief instead of rebuilding prompt context', async () => {
    const compiledDispatch = {
      aspect_ratio: '16:9',
      disable_safety_checker: false,
      go_fast: true,
      num_inference_steps: 4,
      num_outputs: 1,
      output_format: 'jpg',
      output_quality: 80,
      prompt: 'a sunset over the ocean',
    };
    replicateService.generateTextToImage.mockResolvedValue('replicate-job');
    const context = buildContext({
      compiledDispatch,
      model: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
    });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(replicateService.generateTextToImage).toHaveBeenCalledWith(
      MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
      compiledDispatch,
      undefined,
      expect.any(Function),
    );
  });

  it('forwards the resolved BYOK apiKeyOverride from creditsConfig into the Replicate dispatch call (#5294)', async () => {
    const model = MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4;
    replicateService.generateTextToImage.mockResolvedValue(
      'replicate-byok-job',
    );
    replicateService.getPrediction.mockResolvedValue({
      output: ['https://replicate.example.com/generated.png'],
      status: 'succeeded',
    });
    const context = buildContext({
      model,
      request: {
        creditsConfig: {
          byokApiKeyOverride: 'org-replicate-key',
          isByokBypass: true,
          provider: 'replicate',
        },
      } as unknown as ImageGenerationContext['request'],
    });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(replicateService.generateTextToImage).toHaveBeenCalledWith(
      model,
      context.providerInput,
      'org-replicate-key',
      expect.any(Function),
    );
    expect(replicateService.getPrediction).toHaveBeenCalledWith(
      'replicate-byok-job',
      'org-replicate-key',
    );
  });

  it.each(['before-result', 'during-upload'])(
    'recovers an exact processing timeout %s and settles only the final terminal claim',
    async (timing) => {
      const model = MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4;
      replicateService.generateTextToImage.mockResolvedValueOnce('late-job');
      replicateService.getPrediction.mockResolvedValueOnce({
        status: 'succeeded',
        output: ['https://replicate.delivery/pbxt/late.png'],
      });
      imagesService.findOne.mockResolvedValueOnce({
        status:
          timing === 'before-result'
            ? IngredientStatus.FAILED
            : IngredientStatus.PROCESSING,
        generationError:
          timing === 'before-result'
            ? INGREDIENT_PROCESSING_TIMEOUT_ERROR
            : null,
      });
      imagesService.patchAll
        .mockResolvedValueOnce({ modifiedCount: 0 })
        .mockResolvedValueOnce({ modifiedCount: 1 })
        .mockResolvedValueOnce({ modifiedCount: 1 });
      const plan = await service.dispatch(buildContext({ model }));
      await plan?.generationPromise;
      expect(filesClientService.uploadToS3).toHaveBeenCalledOnce();
      expect(imagesService.patchAll).toHaveBeenCalledWith(
        {
          id: 'ingredient-1',
          organizationId: 'organization-1',
          isDeleted: false,
          status: IngredientStatus.FAILED,
          generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
        },
        { status: IngredientStatus.PROCESSING, generationError: null },
      );
      expect(generationBilling.settleOutput).toHaveBeenCalledExactlyOnceWith(
        'ingredient-1',
        'organization-1',
      );
      expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
    },
  );

  it('leaves an image the user cancelled during upload failed when the provider result lands (#9735)', async () => {
    const model = MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4;
    replicateService.generateTextToImage.mockResolvedValueOnce('late-job');
    replicateService.getPrediction.mockResolvedValueOnce({
      status: 'succeeded',
      output: ['https://replicate.delivery/pbxt/late.png'],
    });
    imagesService.findOne.mockResolvedValueOnce({
      generationError: null,
      status: IngredientStatus.PROCESSING,
    });
    imagesService.patchAll.mockResolvedValue({ modifiedCount: 0 });

    const plan = await service.dispatch(buildContext({ model }));
    await plan?.generationPromise;

    expect(generationBilling.settleOutput).not.toHaveBeenCalled();
    expect(websocketService.publishVideoComplete).not.toHaveBeenCalled();
  });

  it.each(['provider failed', INGREDIENT_PROCESSING_TIMEOUT_ERROR])(
    'records confirmed provider failure after a processing timeout without leaving a reopenable marker (%s)',
    async (message) => {
      replicateService.generateTextToImage.mockResolvedValueOnce(
        'late-failure',
      );
      replicateService.getPrediction.mockResolvedValueOnce({
        status: 'failed',
        error: message,
      });
      imagesService.patchAll
        .mockResolvedValueOnce({ modifiedCount: 0 })
        .mockResolvedValueOnce({ modifiedCount: 1 })
        .mockResolvedValueOnce({ modifiedCount: 1 });
      const plan = await service.dispatch(
        buildContext({ model: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4 }),
      );
      await expect(plan?.generationPromise).rejects.toThrow(message);
      expect(imagesService.patchAll).toHaveBeenCalledWith(
        expect.objectContaining({
          status: IngredientStatus.FAILED,
          generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
        }),
        { status: IngredientStatus.PROCESSING, generationError: null },
      );
      expect(imagesService.patchAll).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: IngredientStatus.PROCESSING }),
        expect.objectContaining({
          status: IngredientStatus.FAILED,
          isGenerationFailureConfirmed: true,
          generationError:
            message === INGREDIENT_PROCESSING_TIMEOUT_ERROR
              ? 'Generation failed'
              : message,
        }),
      );
      expect(generationBilling.releaseOutput).toHaveBeenCalledExactlyOnceWith(
        'ingredient-1',
        'organization-1',
      );
      expect(generationBilling.settleOutput).not.toHaveBeenCalled();
    },
  );

  it.each(['Cancelled by user', 'Provider rejected the prompt'])(
    'does not recover a failed image with a different terminal reason (%s)',
    async (generationError) => {
      replicateService.generateTextToImage.mockResolvedValueOnce(
        'terminal-job',
      );
      replicateService.getPrediction.mockResolvedValueOnce({
        status: 'succeeded',
        output: ['https://replicate.delivery/pbxt/late.png'],
      });
      imagesService.findOne.mockResolvedValueOnce({
        status: IngredientStatus.FAILED,
        generationError,
      });
      const plan = await service.dispatch(
        buildContext({ model: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4 }),
      );
      await plan?.generationPromise;
      expect(filesClientService.uploadToS3).not.toHaveBeenCalled();
      expect(imagesService.patchAll).not.toHaveBeenCalled();
      expect(generationBilling.settleOutput).not.toHaveBeenCalled();
      expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
    },
  );

  it('recovers a timed-out batch slot only after the provider confirms it was not produced', async () => {
    replicateService.generateTextToImage.mockResolvedValueOnce('partial-job');
    replicateService.getPrediction.mockResolvedValueOnce({
      status: 'succeeded',
      output: ['https://replicate.delivery/pbxt/first.png'],
    });
    sharedService.createMediaDocuments.mockResolvedValueOnce({
      ingredientData: { id: 'ingredient-2' },
      metadataData: { id: 'metadata-2' },
    });
    imagesService.findOne.mockResolvedValueOnce({
      status: IngredientStatus.PROCESSING,
    });
    let hasRecovered = false;
    imagesService.patchAll.mockImplementation(async (where, update) => {
      if (where.id !== 'ingredient-2') return { modifiedCount: 1 };
      if (
        where.status === IngredientStatus.FAILED &&
        where.generationError === INGREDIENT_PROCESSING_TIMEOUT_ERROR &&
        update.status === IngredientStatus.PROCESSING
      ) {
        hasRecovered = true;
        return { modifiedCount: 1 };
      }
      return { modifiedCount: Number(hasRecovered) };
    });
    try {
      const plan = await service.dispatch(
        buildContext({
          model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_LITE,
          outputs: 2,
        }),
      );
      await plan?.generationPromise;
      expect(hasRecovered).toBe(true);
      expect(imagesService.patchAll).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'ingredient-2',
          status: IngredientStatus.PROCESSING,
        }),
        expect.objectContaining({
          status: IngredientStatus.FAILED,
          isGenerationFailureConfirmed: true,
        }),
      );
      expect(generationBilling.releaseOutput).toHaveBeenCalledExactlyOnceWith(
        'ingredient-2',
        'organization-1',
      );
    } finally {
      imagesService.patchAll
        .mockReset()
        .mockResolvedValue({ modifiedCount: 1 });
    }
  });

  it('skips finalize when the ingredient is no longer processing', async () => {
    const model = MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4;
    replicateService.generateTextToImage.mockResolvedValue('replicate-job');
    imagesService.findOne.mockResolvedValue({
      status: IngredientStatus.FAILED,
    });
    const context = buildContext({ model });

    const plan = await service.dispatch(context);
    await plan?.generationPromise;

    expect(filesClientService.uploadToS3).not.toHaveBeenCalled();
  });
  it.each(['placeholder', 'binding'])(
    'records proven non-submission when native batch %s creation fails',
    async (failurePoint) => {
      const quote = quoteModelBillablePricing(
        billableProfile(),
        {
          modelKey: 'test/model',
          provider: 'replicate',
          outputs: 2,
          requests: 1,
        },
        1,
        '2026-09-30T00:00:00.000Z',
      );
      if (quote.status !== 'priced') throw new Error(quote.reason);
      const context = buildContext({
        model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_LITE,
        outputs: 2,
        request: {
          creditsConfig: {
            modelQuote: quote.snapshot,
            amount: quote.snapshot.credits,
            reservationId: 'hold-1',
            settlement: 'completion',
          },
        } as never,
      });
      const error = new Error('batch preparation failed');
      if (failurePoint === 'placeholder')
        sharedService.createMediaDocuments.mockRejectedValueOnce(error);
      else {
        sharedService.createMediaDocuments.mockResolvedValueOnce({
          ingredientData: { id: 'ingredient-2' },
          metadataData: { id: 'metadata-2' },
        });
        generationBilling.bindOutput
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce(error);
      }
      const plan = await service.dispatch(context);
      await expect(plan?.generationPromise).rejects.toBe(error);
      expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
      expect(imagesService.patchAll).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'ingredient-1' }),
        expect.objectContaining({
          status: IngredientStatus.FAILED,
          isGenerationFailureConfirmed: true,
        }),
      );
      expect(generationBilling.releaseOutput).toHaveBeenCalledWith(
        'ingredient-1',
        'organization-1',
      );
    },
  );

  it('releases every edit document hold and its pool once when child admission fails', async () => {
    const model = MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5;
    sharedService.createMediaDocuments
      .mockResolvedValueOnce({
        ingredientData: { id: 'ingredient-2' },
        metadataData: { id: 'metadata-2' },
      })
      .mockResolvedValueOnce({
        ingredientData: { id: 'ingredient-3' },
        metadataData: { id: 'metadata-3' },
      });
    const error = new Error('third hold rejected');
    generationBilling.bindOutput
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(error);
    const context = buildContext({
      model,
      outputs: 3,
      editing: {
        sourceIds: ['source'],
        sourceUrls: ['https://cdn.example.com/source.png'],
        size: 'source',
        width: 1920,
        height: 1080,
        recipe: {
          operation: 'image-edit',
          contractVersion: 'ideogram-4-5-edit-2026-10-01',
          model,
          sourceIds: ['source'],
          size: 'source',
          quality: 'medium',
          outputs: 3,
        },
      },
    });

    Object.assign(context.request, { creditsConfig: { amount: 60 } });

    await expect(service.dispatch(context)).rejects.toBe(error);
    expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
    expect(generationBilling.releaseOutput.mock.calls).toEqual([
      ['ingredient-1', 'organization-1'],
      ['ingredient-2', 'organization-1'],
      ['ingredient-3', 'organization-1'],
    ]);
    expect(generationBilling.releasePool).toHaveBeenCalledOnce();
  });

  it('persists every surplus output URL and stops sequential fanout without charging beyond the quote', async () => {
    replicateService.generateTextToImage.mockResolvedValue('job-surplus');
    const urls = Array.from(
      { length: 4 },
      (_, index) => `https://replicate.delivery/image-${index}.png`,
    );
    replicateService.getPrediction.mockResolvedValue({
      status: 'succeeded',
      output: urls,
    });
    const context = buildContext({
      model: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
      outputs: 2,
    });
    const plan = await service.dispatch(context);
    await expect(plan?.generationPromise).rejects.toThrow(
      'cardinality exceeds',
    );
    expect(replicateService.generateTextToImage).toHaveBeenCalledTimes(1);
    expect(metadataService.patch).toHaveBeenCalledWith(
      'metadata-1',
      expect.objectContaining({
        result: JSON.stringify(urls),
        error: expect.stringContaining('recovery'),
      }),
    );
    expect(filesClientService.uploadToS3).not.toHaveBeenCalled();
    expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
  });

  it('ends an unconfigured image placeholder and releases its quote instead of retaining progress', async () => {
    const quote = quoteModelBillablePricing(
      billableProfile(),
      {
        modelKey: 'test/model',
        provider: 'replicate',
        outputs: 1,
        requests: 1,
      },
      1,
      '2026-09-30T00:00:00.000Z',
    );
    if (quote.status !== 'priced') throw new Error(quote.reason);
    const error = new MissingProviderKeyException('Replicate', 'REPLICATE_KEY');
    replicateService.generateTextToImage.mockRejectedValueOnce(error);
    const context = buildContext({
      model: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
    });
    Object.assign(context.request, {
      creditsConfig: {
        modelQuote: quote.snapshot,
        amount: quote.snapshot.credits,
        reservationId: 'hold-1',
        settlement: 'completion',
      },
    });
    const plan = await service.dispatch(context);
    await expect(plan?.generationPromise).rejects.toBe(error);
    expect(imagesService.patchAll).toHaveBeenCalledWith(
      {
        id: 'ingredient-1',
        organizationId: 'organization-1',
        isDeleted: false,
        status: IngredientStatus.PROCESSING,
      },
      expect.objectContaining({
        generationError: 'Missing provider key: REPLICATE_KEY',
        status: IngredientStatus.FAILED,
        isGenerationFailureConfirmed: true,
      }),
    );
    expect(generationBilling.releaseOutput).toHaveBeenCalledExactlyOnceWith(
      'ingredient-1',
      'organization-1',
    );
    expect(
      failedGenerationService.notifyFailedImageGeneration,
    ).toHaveBeenCalledWith(
      'ingredient-1',
      '/images/ingredient-1',
      context.user,
      expect.any(String),
      'Missing provider key: REPLICATE_KEY',
    );
    expect(
      generationEventWebhookService.emitGenerationFailed,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        errorMessage: 'Missing provider key: REPLICATE_KEY',
      }),
    );
  });

  it('records confirmed failure and releases group funding after a Replicate create credit rejection', async () => {
    const quote = quoteModelBillablePricing(
      billableProfile(),
      {
        modelKey: 'test/model',
        provider: 'replicate',
        outputs: 1,
        requests: 1,
      },
      1,
      '2026-09-30T00:00:00.000Z',
    );
    if (quote.status !== 'priced') throw new Error(quote.reason);
    const error = new ReplicateProviderError(
      AgentFailureReason.INSUFFICIENT_CREDITS,
      'rejected',
      { statusCode: 402, isRetryable: false },
    );
    replicateService.generateTextToImage.mockRejectedValueOnce(error);
    const context = buildContext({
      model: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
      request: {
        creditsConfig: {
          modelQuote: quote.snapshot,
          amount: quote.snapshot.credits,
          settlement: 'completion',
          reservationId: 'hold-1',
        },
      } as never,
    });
    const plan = await service.dispatch(context);
    await expect(plan?.generationPromise).rejects.toBe(error);
    expect(imagesService.patchAll).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ingredient-1',
        status: IngredientStatus.PROCESSING,
      }),
      expect.objectContaining({
        status: IngredientStatus.FAILED,
        isGenerationFailureConfirmed: true,
      }),
    );
    expect(generationBilling.releaseOutput).toHaveBeenCalledExactlyOnceWith(
      'ingredient-1',
      'organization-1',
    );
  });
  it.each([false, true])(
    'retains group funding only after the image remote submission boundary (%s)',
    async (submitted) => {
      const quote = quoteModelBillablePricing(
        billableProfile(),
        {
          modelKey: 'test/model',
          provider: 'replicate',
          outputs: 1,
          requests: 1,
        },
        1,
        '2026-09-30T00:00:00.000Z',
      );
      if (quote.status !== 'priced') throw new Error(quote.reason);
      const error = new Error(
        submitted
          ? 'ambiguous create network failure'
          : 'local credentials unavailable',
      );
      replicateService.generateTextToImage.mockImplementationOnce(
        async (_model, _input, _key, onSubmissionStarted) => {
          if (submitted) onSubmissionStarted();
          throw error;
        },
      );
      const context = buildContext({
        model: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
        request: {
          creditsConfig: {
            modelQuote: quote.snapshot,
            amount: quote.snapshot.credits,
            reservationId: 'hold-1',
            settlement: 'completion',
          },
        } as never,
      });
      const plan = await service.dispatch(context);
      await expect(plan?.generationPromise).rejects.toBe(error);
      if (submitted) {
        expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
        expect(imagesService.patchAll).not.toHaveBeenCalled();
      } else {
        expect(generationBilling.releaseOutput).toHaveBeenCalledExactlyOnceWith(
          'ingredient-1',
          'organization-1',
        );
        expect(imagesService.patchAll).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'ingredient-1' }),
          expect.objectContaining({
            isGenerationFailureConfirmed: true,
            status: IngredientStatus.FAILED,
          }),
        );
      }
    },
  );

  it('dispatches additional sequential outputs concurrently while preserving output order and per-output isolation', async () => {
    let docIndex = 1;
    sharedService.createMediaDocuments.mockImplementation(async () => {
      docIndex += 1;
      return {
        ingredientData: { id: `ingredient-${docIndex}` },
        metadataData: { id: `metadata-${docIndex}` },
      };
    });

    let inFlightAdditional = 0;
    let maxConcurrentAdditional = 0;
    let releaseOutput2!: () => void;
    let output3Started!: () => void;
    const output2Gate = new Promise<void>((resolve) => {
      releaseOutput2 = resolve;
    });
    const output3StartedPromise = new Promise<void>((resolve) => {
      output3Started = resolve;
    });

    let callIndex = 0;
    replicateService.generateTextToImage.mockImplementation(async () => {
      callIndex += 1;
      const current = callIndex;
      if (current === 1) {
        return 'job-1';
      }
      inFlightAdditional += 1;
      maxConcurrentAdditional = Math.max(
        maxConcurrentAdditional,
        inFlightAdditional,
      );
      if (current === 2) {
        await output2Gate;
      } else if (current === 3) {
        output3Started();
      }
      inFlightAdditional -= 1;
      return `job-${current}`;
    });
    replicateService.getPrediction.mockImplementation(
      async (jobId: string) => ({
        output: [`https://replicate.delivery/${jobId}.png`],
        status: 'succeeded',
      }),
    );

    const context = buildContext({
      model: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
      outputs: 3,
    });

    const plan = await service.dispatch(context);
    await output3StartedPromise;
    expect(maxConcurrentAdditional).toBe(2);
    releaseOutput2();

    await plan?.generationPromise;
    expect(plan?.pollIds).toEqual([
      'ingredient-1',
      'ingredient-2',
      'ingredient-3',
    ]);
  });

  it('records each concurrent sequential output externalProvider from its own accepting provider when a sibling falls back', async () => {
    const quote = quoteModelBillablePricing(
      billableProfile(),
      {
        modelKey: 'test/model',
        provider: 'replicate',
        outputs: 3,
        requests: 3,
      },
      1,
      '2026-10-23T00:00:00.000Z',
    );
    if (quote.status !== 'priced') throw new Error(quote.reason);
    const routed = {
      offerId: 'primary',
      executionModelKey: 'test/model',
      endpoint: 'test/model',
      provider: 'replicate',
      schemaFamily: null,
      fallback: {
        offerId: 'backup',
        executionModelKey: 'fal/test',
        endpoint: 'fal/test',
        provider: 'fal',
        schemaFamily: null,
        rateVersion: quote.snapshot.rateVersion,
        providerCostUsd: 0.02,
      },
    };
    metadataService.prisma.modelProviderOffer.findFirst.mockImplementation(
      async ({ where }) => {
        const target = where.id === 'primary' ? routed : routed.fallback;
        return {
          model: { pinnedProvider: null },
          executionModel: {
            provider: target.provider,
            endpoint: target.endpoint,
            reviewedProviderContractVersion: quote.snapshot.rateVersion,
            providerInputSchema: {
              type: 'object',
              properties: { prompt: { type: 'string' } },
              required: ['prompt'],
              additionalProperties: false,
            },
          },
        };
      },
    );

    let docIndex = 1;
    sharedService.createMediaDocuments.mockImplementation(async () => {
      docIndex += 1;
      return {
        ingredientData: { id: `ingredient-${docIndex}` },
        metadataData: { id: `metadata-${docIndex}` },
      };
    });

    let releaseOutput2Primary!: () => void;
    let output3FallbackDone!: () => void;
    const output2PrimaryGate = new Promise<void>((resolve) => {
      releaseOutput2Primary = resolve;
    });
    const output3FallbackDonePromise = new Promise<void>((resolve) => {
      output3FallbackDone = resolve;
    });

    let primaryCallCount = 0;
    const primary = vi.fn().mockImplementation(async () => {
      primaryCallCount += 1;
      const call = primaryCallCount;
      if (call === 1) {
        return { kind: 'external-id', externalId: 'primary-job-1' };
      }
      if (call === 2) {
        await output2PrimaryGate;
        return { kind: 'external-id', externalId: 'primary-job-2' };
      }
      const refused = toReplicateProviderError({ response: { status: 402 } });
      if (!(refused instanceof ReplicateProviderError)) throw refused;
      throw new ReplicateSubmissionRefusedError(refused);
    });
    const backup = vi.fn().mockImplementation(async () => {
      output3FallbackDone();
      return { kind: 'external-id', externalId: 'backup-job-3' };
    });

    const prepare = vi
      .spyOn(providerRegistry, 'prepare')
      .mockImplementation(async (request) => ({
        additionalActivityFailure: 'fail',
        additionalFailureLabel: 'additional output',
        additionalPlaceholderFailureLabel: 'additional placeholder',
        completionKind: 'poll-multiple',
        failureLabel: 'image generation',
        generate: request.modelProvider === 'replicate' ? primary : backup,
        outputStrategy: 'sequential',
        trackAdditionalOutputsInResponse: false,
      }));

    const context = buildContext({
      model: 'test/model',
      outputs: 3,
      request: {
        creditsConfig: {
          modelQuote: { ...quote.snapshot, routedDispatch: routed },
          amount: quote.snapshot.credits,
          reservationId: 'hold-1',
          settlement: 'completion',
        },
      } as never,
    });

    try {
      const plan = await service.dispatch(context);
      await output3FallbackDonePromise;
      releaseOutput2Primary();
      await plan?.generationPromise;

      const patchCalls = metadataService.patch.mock.calls as Array<
        [string, { externalId?: string; externalProvider?: string }]
      >;
      const output2ExternalIdPatch = patchCalls.find(
        ([metadataId, entity]) =>
          metadataId === 'metadata-2' && entity.externalId === 'primary-job-2',
      );
      const output3ExternalIdPatch = patchCalls.find(
        ([metadataId, entity]) =>
          metadataId === 'metadata-3' && entity.externalId === 'backup-job-3',
      );
      expect(output2ExternalIdPatch?.[1]).toMatchObject({
        externalId: 'primary-job-2',
        externalProvider: 'replicate',
      });
      expect(output3ExternalIdPatch?.[1]).toMatchObject({
        externalId: 'backup-job-3',
        externalProvider: 'fal',
      });
      expect(mediaReceipts.recordAccepted).toHaveBeenCalledWith(
        expect.objectContaining({
          externalId: 'primary-job-2',
          ingredientId: 'ingredient-2',
          provider: 'replicate',
        }),
      );
      expect(mediaReceipts.recordAccepted).toHaveBeenCalledWith(
        expect.objectContaining({
          externalId: 'backup-job-3',
          ingredientId: 'ingredient-3',
          provider: 'fal',
        }),
      );
    } finally {
      prepare.mockRestore();
    }
  });
});
