import type { FalGenerationCompletionInput } from '@api/collections/credits/services/generation-quote-group.service';
import type { VideoGenerationContext } from '@api/collections/videos/services/video-generation.types';
import { videoDispatchClaimsFixture } from '@api/collections/videos/services/video-generation-dispatch-claim.fixture';
import { VideoGenerationAlreadyClaimedError } from '@api/collections/videos/services/video-generation-dispatch-claim.service';
import { VideoGenerationExecutionService } from '@api/collections/videos/services/video-generation-execution.service';
import type { StoredMediaFinalizationObserver } from '@api/endpoints/webhooks/webhooks.service';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import { HEYGEN_SCHEMA_FIXTURES } from '@api/seeds/fixtures/heygen-rate-schemas';
import { MEDIA_OFFER_REGISTRATIONS } from '@api/seeds/model-provider-offers.seed';
import {
  BeatApiConfirmedFailureError,
  BeatApiSubmissionUncertainError,
} from '@api/services/integrations/beatapi/beatapi.service';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { FalRequestFailedError } from '@api/services/integrations/fal/errors/fal-request-failed.error';
import { FliqSubmissionRejectedError } from '@api/services/integrations/fliq/fliq.service';
import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import { HiggsFieldProviderError } from '@api/services/integrations/higgsfield/errors/higgsfield-provider.error';
import { KlingSubmissionRejectedError } from '@api/services/integrations/klingai/services/klingai.service';
import {
  ReplicatePredictionFailedError,
  ReplicateProviderError,
  toReplicateProviderError,
} from '@api/services/integrations/replicate/errors/replicate-provider.error';
import kling45Input from '@api/services/prompt-builder/builders/replicate/fixtures/kling-v4.5-preview.input.json';
import { AgentFailureReason, IngredientCategory } from '@genfeedai/contracts';
import type { IFileMetadata } from '@genfeedai/contracts/interfaces';
import { quoteModelBillablePricing } from '@genfeedai/pricing';
import { HttpException, HttpStatus } from '@nestjs/common';

function buildContext(
  overrides: Partial<VideoGenerationContext> = {},
): VideoGenerationContext {
  return {
    brand: { id: 'brand-1', organizationId: 'org-1' },
    createVideoDto: { outputs: 1 },
    height: 1080,
    ingredientData: { id: 'ingredient-1' },
    metadataData: { id: 'metadata-1' },
    model: 'replicate/model',
    pendingIngredientIds: [],
    promptData: { id: 'prompt-1', original: 'prompt' },
    promptInput: { prompt: 'a video' },
    promptParams: { prompt: 'a video' },
    referenceImageUrls: [],
    referenceIds: [],
    user: { id: 'user-1', organizationId: 'org-1', userId: 'user-1' },
    width: 1920,
    ...overrides,
  } as unknown as VideoGenerationContext;
}

describe('VideoGenerationExecutionService', () => {
  it('leaves the winning concurrent request credit pool open', async () => {
    const state = createHarness();
    const pool = { isOpen: true };
    state.generationBilling.releasePool.mockImplementation(async () => {
      pool.isOpen = false;
    });
    const context = buildContext({
      request: {} as never,
      pendingIngredientIds: ['losing-output'],
    });
    await expect(
      state.service.failPlaceholderBeforeDispatch(
        context,
        new VideoGenerationAlreadyClaimedError(),
      ),
    ).rejects.toMatchObject({
      response: { code: 'VIDEO_SUBMISSION_UNRESOLVED' },
    });
    expect(pool.isOpen).toBe(true);
  });

  function createHarness() {
    const activitiesService = {
      record: vi.fn().mockResolvedValue({ id: 'activity-1' }),
    };
    const failedGenerationService = {
      handleFailedVideoGeneration: vi.fn().mockResolvedValue(undefined),
      notifyFailedGeneration: vi.fn().mockResolvedValue(undefined),
    };
    const generationBilling = {
      recordProviderCompletion: vi.fn().mockResolvedValue(undefined),
      bindOutput: vi.fn().mockResolvedValue(undefined),
      hasPool: vi.fn().mockReturnValue(false),
      releaseOutput: vi.fn().mockResolvedValue('no-hold'),
      releasePool: vi.fn().mockResolvedValue(undefined),
      rememberAcceptedOutput: vi.fn().mockResolvedValue(undefined),
      settleOutput: vi.fn().mockResolvedValue('no-hold'),
    };
    const loggerService = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };
    const metadataService = {
      patch: vi.fn().mockResolvedValue(undefined),
      prisma: {
        modelProviderOffer: { findFirst: vi.fn() },
        providerRoutingSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      },
    };
    const providerDispatchService = {
      dispatch: vi.fn(),
      providerFor: vi.fn().mockReturnValue('replicate'),
    };
    const replicatePollQueueService = { schedule: vi.fn() };
    const sharedService = { createMediaDocuments: vi.fn() };
    const videosService = {
      patch: vi.fn(),
      patchAll: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const webhooksService = {
      processMediaForIngredient: vi.fn().mockResolvedValue(undefined),
    };
    const websocketService = {
      publishBackgroundTaskUpdate: vi.fn().mockResolvedValue(undefined),
    };

    const mediaReceipts = {
      open: vi.fn().mockResolvedValue(undefined),
      recordAccepted: vi.fn().mockResolvedValue(undefined),
    };
    const higgsFieldPollQueueService = { schedule: vi.fn() };
    const voyagerPollQueueService = { schedule: vi.fn() };
    const dispatchClaims = videoDispatchClaimsFixture();
    const service = new VideoGenerationExecutionService(
      activitiesService as never,
      failedGenerationService as never,
      generationBilling as never,
      loggerService as never,
      metadataService as never,
      providerDispatchService as never,
      new VideoGenerationPollSchedulerService(
        replicatePollQueueService as never,
        higgsFieldPollQueueService as never,
        voyagerPollQueueService as never,
        { schedule: vi.fn() } as never,
        loggerService as never,
      ),
      sharedService as never,
      videosService as never,
      websocketService as never,
      webhooksService as never,
      mediaReceipts as never,
      dispatchClaims as never,
    );

    return {
      dispatchClaims,
      higgsFieldPollQueueService,
      mediaReceipts,
      generationBilling,
      metadataService,
      videosService,
      webhooksService,
      providerDispatchService,
      replicatePollQueueService,
      sharedService,
      voyagerPollQueueService,
      failedGenerationService,
      service,
    };
  }

  it('returns an accepted placeholder when the first poll enqueue is unavailable', async () => {
    const state = createHarness();
    state.providerDispatchService.dispatch.mockResolvedValue({
      completion: 'polling',
      externalId: 'accepted-request',
      provider: 'replicate',
    });
    state.replicatePollQueueService.schedule.mockRejectedValue(
      new Error('Redis unavailable'),
    );
    await expect(
      state.service.execute(buildContext()),
    ).resolves.toBeUndefined();
    expect(state.metadataService.patch).toHaveBeenCalledWith(
      'metadata-1',
      expect.objectContaining({
        externalId: 'accepted-request',
        externalProvider: 'replicate',
      }),
    );
    expect(state.generationBilling.releaseOutput).not.toHaveBeenCalled();
    expect(
      state.failedGenerationService.notifyFailedGeneration,
    ).not.toHaveBeenCalled();
  });
  it.each([
    new FliqSubmissionRejectedError('Fliq rejected submission'),
    new HeyGenSubmissionRejectedError(),
    new KlingSubmissionRejectedError('Kling refused submission'),
  ])(
    'releases admitted funding when a started request is explicitly rejected (%s)',
    async (rejection) => {
      const state = createHarness();
      state.providerDispatchService.dispatch.mockImplementation(
        async (params) => {
          params.onProviderSubmissionStarted();
          throw rejection;
        },
      );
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
      const context = buildContext({
        pendingIngredientIds: ['ingredient-1'],
        request: {
          creditsConfig: {
            modelQuote: quote.snapshot,
            amount: quote.snapshot.credits,
            settlement: 'completion',
            reservationId: 'hold-1',
          },
        } as never,
      });
      await expect(state.service.execute(context)).rejects.toBeDefined();
      expect(state.videosService.patchAll).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'ingredient-1', status: 'PROCESSING' }),
        expect.objectContaining({
          status: 'FAILED',
          isGenerationFailureConfirmed: true,
        }),
      );
      expect(state.generationBilling.releaseOutput).toHaveBeenCalledWith(
        'ingredient-1',
        'org-1',
      );
    },
  );

  it.each([
    ['fal/google/gemini-omni-flash', 'google/gemini-omni-flash/v1.2'],
    ['fal/bytedance/seedance-2.6/text-to-video', 'bytedance/seedance-2.6'],
  ])(
    'keeps %s frame requests on the prepared fal image endpoint',
    async (key, version) => {
      const state = createHarness();
      const endpoint = `${version}/text-to-video`;
      state.metadataService.prisma.modelProviderOffer.findFirst.mockResolvedValue(
        {
          model: { pinnedProvider: null },
          executionModel: {
            provider: 'fal',
            endpoint,
            reviewedProviderContractVersion: 'v1',
          },
        },
      );
      const preparedFalDispatch = {
        endpoint: `${version}/image-to-video`,
        input: {
          image_url: 'https://example.org/still.jpg',
          prompt: 'Waves',
          resolution: '720p',
          duration: 10,
        },
      };
      const modelQuote = {
        credits: 123,
        quantities: { duration: 10 },
        rateVersion: 'v1',
        routedDispatch: {
          offerId: 'omni',
          executionModelKey: key,
          provider: 'fal',
          endpoint,
        },
      };
      const context = buildContext({
        model: key,
        preparedFalDispatch,
        request: { creditsConfig: { modelQuote } } as never,
      });
      state.providerDispatchService.dispatch.mockImplementation(
        async (params) => {
          await params.onProviderSubmissionStarted();
          return {
            completion: 'polling',
            externalId: 'accepted',
            provider: 'fal',
          };
        },
      );
      await state.service.execute(context);
      expect(
        state.providerDispatchService.dispatch.mock.calls[0][0]
          .preparedFalDispatch,
      ).toEqual(preparedFalDispatch);
    },
  );
  it.each(['heygen', 'fal'])(
    'preserves the first frame and spoken prompt on a %s refusal for HeyGen Video 1',
    async (primary) => {
      const state = createHarness();
      const key = 'fal/heygen/heygen-video/text-to-video';
      const direct = 'heygen/heygen-video-1';
      const fal = {
        offerId: 'fal',
        provider: 'fal',
        endpoint: key.slice(4),
        executionModelKey: key,
        rateVersion: 'v1',
      };
      const heygen = {
        offerId: 'heygen',
        provider: 'heygen',
        endpoint: direct,
        executionModelKey: direct,
        rateVersion: 'v1',
      };
      const [first, second] = primary === 'fal' ? [fal, heygen] : [heygen, fal];
      state.metadataService.prisma.modelProviderOffer.findFirst.mockImplementation(
        async ({ where }) => ({
          model: { pinnedProvider: null },
          executionModel: {
            provider: where.id,
            endpoint: where.id === 'fal' ? fal.endpoint : direct,
            reviewedProviderContractVersion: 'v1',
            providerInputSchema:
              HEYGEN_SCHEMA_FIXTURES[direct].openapi.components.schemas.Input,
          },
        }),
      );
      const common = {
        prompt: 'She says "Hello".',
        duration: 10,
        resolution: '1080p',
        prompt_enhancement: 'disabled',
      };
      const frame = 'https://example.org/still.jpg';
      const preparedFalDispatch = {
        endpoint: 'heygen/heygen-video/image-to-video',
        input: { ...common, image_url: frame },
      };
      const modelQuote = {
        credits: 90,
        quantities: { duration: 10 },
        rateVersion: 'v1',
        routedDispatch: { ...first, fallback: second },
      };
      const context = buildContext({
        model: key,
        preparedFalDispatch,
        request: { creditsConfig: { modelQuote } } as never,
      });
      const requests: Record<string, unknown>[] = [];
      state.providerDispatchService.dispatch.mockImplementation(
        async (params) => {
          await params.onProviderSubmissionStarted();
          requests.push(params);
          if (params.modelProvider === primary)
            throw primary === 'heygen'
              ? new HeyGenSubmissionRejectedError()
              : new FalOutOfCreditError({ isCustomerKey: false });
          return {
            completion: 'polling',
            externalId: 'accepted',
            provider: second.provider,
          };
        },
      );
      await state.service.execute(context);
      expect(requests.map((r) => r.modelProvider)).toEqual([
        primary,
        second.provider,
      ]);
      expect(
        requests.find((r) => r.modelProvider === 'fal')?.preparedFalDispatch,
      ).toEqual(preparedFalDispatch);
      expect(
        requests.find((r) => r.modelProvider === 'heygen')?.promptParams,
      ).toEqual({ ...common, image: frame });
      expect(context.modelProvider).toBe(second.provider);
    },
  );
  it.each(['replicate', 'fal'])(
    'preserves both Kling frames and sound on a %s refusal',
    async (primary) => {
      const state = createHarness();
      const fal = {
        offerId: 'fal',
        executionModelKey: 'fal/kling/v4.5-preview/text-to-video',
        endpoint: 'kling/v4.5-preview/text-to-video',
        provider: 'fal',
        rateVersion: 'v1',
      };
      const replicate = {
        offerId: 'replicate',
        executionModelKey: 'kwaivgi/kling-v4.5-preview',
        endpoint: 'kwaivgi/kling-v4.5-preview',
        provider: 'replicate',
        rateVersion: 'v1',
      };
      const [first, second] =
        primary === 'replicate' ? [replicate, fal] : [fal, replicate];
      state.metadataService.prisma.modelProviderOffer.findFirst.mockImplementation(
        async ({ where }) => ({
          model: { pinnedProvider: null },
          executionModel: {
            provider: where.id,
            endpoint: where.id === 'fal' ? fal.endpoint : replicate.endpoint,
            reviewedProviderContractVersion: 'v1',
            providerInputSchema: kling45Input,
          },
        }),
      );
      const common = {
        duration: 10,
        resolution: '1080p',
        prompt: 'Waves. Sound: gulls',
      };
      const native = {
        ...common,
        start_image_url: 'https://example.org/a.png',
        end_image_url: 'https://example.org/b.png',
        enable_safety_checker: true,
      };
      const image = {
        endpoint: 'kling/v4.5-preview/image-to-video',
        input: native,
      };
      const quote = {
        credits: 296,
        quantities: { duration: 10, selectors: { resolution: '1080p' } },
        rateVersion: 'v1',
        routedDispatch: { ...first, fallback: second },
      };
      const context = buildContext({
        model: fal.executionModelKey,
        preparedFalDispatch: image,
        request: { creditsConfig: { modelQuote: quote } } as never,
      });
      const requests: Record<string, unknown>[] = [];
      state.providerDispatchService.dispatch.mockImplementation(
        async (params) => {
          await params.onProviderSubmissionStarted();
          requests.push(params);
          if (params.modelProvider === primary)
            throw primary === 'replicate'
              ? toReplicateProviderError({ response: { status: 402 } })
              : new FalOutOfCreditError({ isCustomerKey: false });
          return {
            completion: 'polling',
            externalId: 'accepted',
            provider: second.provider,
          };
        },
      );
      await state.service.execute(context);
      expect(requests.map((request) => request.modelProvider)).toEqual([
        first.provider,
        second.provider,
      ]);
      expect(
        requests.find((request) => request.modelProvider === 'fal')
          ?.preparedFalDispatch,
      ).toEqual(image);
      expect(
        requests.find((request) => request.modelProvider === 'replicate')
          ?.promptParams,
      ).toEqual({
        ...common,
        start_image: native.start_image_url,
        end_image: native.end_image_url,
      });
      expect(context.modelProvider).toBe(second.provider);
      expect(quote.credits).toBe(296);
    },
  );
  it('gives Replicate the original H3 frames and hold when fal has no credit', async () => {
    const state = createHarness();
    const row = MEDIA_OFFER_REGISTRATIONS.find(
      (entry) => entry.endpoint === 'minimax/h3/image-to-video',
    );
    if (!row) throw new Error('Missing H3 image route');
    const key = 'minimax/h3';
    state.metadataService.prisma.modelProviderOffer.findFirst.mockImplementation(
      async ({ where }) => ({
        model: { pinnedProvider: null },
        executionModel: {
          provider: where.id,
          endpoint: where.id === 'fal' ? row.endpoint : key,
          reviewedProviderContractVersion: 'v1',
          providerInputSchema: row.schema,
        },
      }),
    );
    const options = {
      prompt: 'From dawn to dusk',
      duration: 10,
      resolution: '768P',
    };
    const promptParams = {
      ...options,
      first_frame_image: 'https://example.org/a.jpg',
      last_frame_image: 'https://example.org/b.jpg',
      ratio: 'adaptive',
      reference_audio_urls: [],
      reference_image_urls: [],
      reference_video_urls: [],
    };
    const context = buildContext({
      model: key,
      promptParams,
      request: {
        creditsConfig: {
          amount: 120,
          reservationId: 'hold-1',
          settlement: 'completion',
          modelQuote: {
            credits: 120,
            quantities: { duration: 10, selectors: { resolution: '768P' } },
            rateVersion: 'v1',
            routedDispatch: {
              offerId: 'fal',
              executionModelKey: row.key,
              endpoint: row.endpoint,
              provider: 'fal',
              fallback: {
                offerId: 'replicate',
                executionModelKey: key,
                endpoint: key,
                provider: 'replicate',
                providerCostUsd: 0.8,
                rateVersion: 'v1',
              },
            },
          },
        },
      } as never,
    });
    const sent: unknown[] = [];
    state.providerDispatchService.dispatch.mockImplementation(
      async (params) => {
        await params.onProviderSubmissionStarted();
        sent.push([params.modelProvider, params.promptParams]);
        if (params.modelProvider === 'fal')
          throw new FalOutOfCreditError({ isCustomerKey: false });
        return {
          completion: 'polling',
          externalId: 'accepted',
          provider: 'replicate',
        };
      },
    );
    await state.service.execute(context);
    expect(sent).toEqual([
      [
        'fal',
        {
          ...options,
          image_url: promptParams.first_frame_image,
          end_image_url: promptParams.last_frame_image,
        },
      ],
      ['replicate', promptParams],
    ]);
    expect(context.request).toMatchObject({
      creditsConfig: {
        amount: 120,
        modelQuote: { credits: 120 },
        reservationId: 'hold-1',
      },
    });
  });
  it('never sends a refused own-key video to the fallback on the platform account', async () => {
    const state = createHarness();
    const offer = (provider: string) => ({
      endpoint: `${provider}/model`,
      executionModelKey: `${provider}/model`,
      offerId: provider,
      provider,
      rateVersion: 'v1',
      schemaFamily: null,
    });
    state.metadataService.prisma.modelProviderOffer.findFirst.mockImplementation(
      async ({ where }) => ({
        executionModel: {
          endpoint: `${where.id}/model`,
          provider: where.id,
          providerInputSchema: {
            properties: { prompt: { type: 'string' } },
            type: 'object',
          },
          reviewedProviderContractVersion: 'v1',
        },
        model: { pinnedProvider: null },
      }),
    );
    const sent: unknown[] = [];
    state.providerDispatchService.dispatch.mockImplementation(
      async (params) => {
        await params.onProviderSubmissionStarted();
        sent.push([params.modelProvider, params.apiKeyOverride]);
        throw toReplicateProviderError({ response: { status: 402 } });
      },
    );

    await expect(
      state.service.execute(
        buildContext({
          model: 'replicate/model',
          request: {
            creditsConfig: {
              byokApiKeyOverride: 'org-replicate-key',
              isByokBypass: true,
              modelQuote: {
                quantities: {},
                rateVersion: 'v1',
                routedDispatch: {
                  ...offer('replicate'),
                  fallback: offer('fal'),
                },
              },
              provider: 'replicate',
            },
          } as never,
        }),
      ),
    ).rejects.toBeInstanceOf(HttpException);
    expect(sent).toEqual([['replicate', 'org-replicate-key']]);
  });

  it('retries an exhausted Replicate throttle with the frozen fallback and completes the same admitted output', async () => {
    const state = createHarness();
    const priced = quoteModelBillablePricing(
      billableProfile({ key: 'replicate/model' }),
      {
        modelKey: 'replicate/model',
        provider: 'replicate',
        outputs: 1,
        requests: 1,
      },
      1,
      '2026-10-23T00:00:00.000Z',
    );
    if (priced.status !== 'priced') throw new Error(priced.reason);
    const modelQuote = {
      ...priced.snapshot,
      routedDispatch: {
        offerId: 'primary',
        executionModelKey: 'replicate/model',
        provider: 'replicate',
        endpoint: 'replicate/model',
        schemaFamily: null,
        fallback: {
          offerId: 'fallback',
          executionModelKey: 'fal/model',
          provider: 'fal',
          endpoint: 'fal/model',
          schemaFamily: null,
          rateVersion: 'fallback-v1',
          providerCostUsd: 0.2,
        },
      },
    };
    state.metadataService.prisma.modelProviderOffer.findFirst.mockImplementation(
      async ({ where }) => ({
        model: { pinnedProvider: null },
        executionModel: {
          provider: where.id === 'primary' ? 'replicate' : 'fal',
          reviewedProviderContractVersion:
            where.id === 'primary' ? null : 'fallback-v1',
          endpoint: where.id === 'primary' ? 'replicate/model' : 'fal/model',
          providerInputSchema: {
            type: 'object',
            properties: { prompt: { type: 'string' } },
            required: ['prompt'],
          },
        },
      }),
    );
    state.providerDispatchService.dispatch
      .mockRejectedValueOnce(
        toReplicateProviderError({ response: { status: 429 } }),
      )
      .mockResolvedValueOnce({
        completion: 'remote-output',
        externalId: 'https://cdn.example.com/result.mp4',
        provider: 'fal',
      });
    const context = buildContext({
      request: {
        creditsConfig: {
          modelQuote,
          amount: modelQuote.credits,
          settlement: 'completion',
          reservationId: 'hold-1',
        },
      } as unknown as VideoGenerationContext['request'],
    });
    await state.service.execute(context);
    expect(state.providerDispatchService.dispatch).toHaveBeenCalledTimes(2);
    expect(
      state.providerDispatchService.dispatch.mock.calls[1][0],
    ).toMatchObject({ modelProvider: 'fal', modelEndpoint: 'fal/model' });
    expect(state.generationBilling.bindOutput).toHaveBeenCalledTimes(1);
    expect(
      state.webhooksService.processMediaForIngredient,
    ).toHaveBeenCalledTimes(1);
    expect(
      (
        context.request as unknown as {
          creditsConfig?: { modelQuote?: { credits?: number } };
        }
      ).creditsConfig?.modelQuote?.credits,
    ).toBe(modelQuote.credits);
    expect(state.generationBilling.releaseOutput).not.toHaveBeenCalled();
  });

  it.each([
    'pre-dispatch',
    'metadata-write',
    'adapter-preflight',
    'credit-rejection',
    'ambiguous-submission',
  ])(
    'closes only proven non-submission, preserving a group after %s failure',
    async (path) => {
      const state = createHarness();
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
      const context = buildContext({
        pendingIngredientIds: ['ingredient-1'],
        request: {
          creditsConfig: {
            modelQuote: quote.snapshot,
            amount: quote.snapshot.credits,
            settlement: 'completion',
            reservationId: 'hold-1',
          },
        } as never,
      });
      const error =
        path === 'credit-rejection'
          ? new ReplicateProviderError(
              AgentFailureReason.INSUFFICIENT_CREDITS,
              'rejected',
              { statusCode: 402, isRetryable: false },
            )
          : new Error('failure');
      if (path === 'pre-dispatch')
        await expect(
          state.service.failPlaceholderBeforeDispatch(context, error),
        ).rejects.toBe(error);
      else {
        if (path === 'metadata-write')
          state.metadataService.patch.mockRejectedValueOnce(error);
        else
          state.providerDispatchService.dispatch.mockImplementation(
            async (params) => {
              if (path !== 'adapter-preflight')
                params.onProviderSubmissionStarted();
              throw error;
            },
          );
        if (path === 'credit-rejection')
          await expect(state.service.execute(context)).rejects.toBeInstanceOf(
            HttpException,
          );
        else await expect(state.service.execute(context)).rejects.toBe(error);
      }
      if (path !== 'ambiguous-submission') {
        if (path === 'metadata-write')
          expect(state.providerDispatchService.dispatch).not.toHaveBeenCalled();
        expect(state.videosService.patchAll).toHaveBeenCalledWith(
          expect.objectContaining({ status: 'PROCESSING' }),
          expect.objectContaining({
            status: 'FAILED',
            isGenerationFailureConfirmed: true,
          }),
        );
        expect(
          state.generationBilling.releaseOutput,
        ).toHaveBeenCalledExactlyOnceWith('ingredient-1', 'org-1');
        expect(
          state.videosService.patchAll.mock.invocationCallOrder[0],
        ).toBeLessThan(
          state.generationBilling.releaseOutput.mock.invocationCallOrder[0],
        );
      } else {
        expect(state.videosService.patchAll).not.toHaveBeenCalled();
        expect(state.generationBilling.releaseOutput).not.toHaveBeenCalled();
      }
      expect(
        state.failedGenerationService.handleFailedVideoGeneration,
      ).not.toHaveBeenCalled();
      if (path === 'pre-dispatch')
        expect(
          state.generationBilling.releasePool,
        ).toHaveBeenCalledExactlyOnceWith(context.request);
      else expect(state.generationBilling.releasePool).not.toHaveBeenCalled();
    },
  );

  it('closes unbound request admission even when no output was bound', async () => {
    const state = createHarness();
    const context = buildContext({
      request: {
        creditsConfig: { reservationId: 'hold-1', settlement: 'completion' },
        user: { organizationId: 'org-1', userId: 'user-1' },
      } as never,
    });
    const error = new Error('reference changed before dispatch');

    await expect(
      state.service.failPlaceholderBeforeDispatch(context, error),
    ).rejects.toBe(error);

    expect(state.generationBilling.releasePool).toHaveBeenCalledExactlyOnceWith(
      context.request,
    );
    expect(state.generationBilling.bindOutput).not.toHaveBeenCalled();
    expect(state.providerDispatchService.dispatch).not.toHaveBeenCalled();
    expect(state.generationBilling.releaseOutput).not.toHaveBeenCalled();
  });

  it('closes unused admission when failure projection itself fails before dispatch', async () => {
    const state = createHarness();
    let claimed = true;
    state.dispatchClaims.releaseFailed.mockImplementation(async () => {
      claimed = false;
    });
    const projectionError = new Error('failure projection unavailable');
    state.failedGenerationService.handleFailedVideoGeneration.mockRejectedValue(
      projectionError,
    );
    const context = buildContext({
      pendingIngredientIds: ['ingredient-1'],
      request: { creditsConfig: { reservationId: 'hold-1' } } as never,
    });

    await expect(
      state.service.failPlaceholderBeforeDispatch(
        context,
        new Error('reference changed'),
      ),
    ).rejects.toBe(projectionError);

    expect(state.generationBilling.releasePool).toHaveBeenCalledExactlyOnceWith(
      context.request,
    );
    expect(state.providerDispatchService.dispatch).not.toHaveBeenCalled();
    expect(claimed).toBe(false);
  });

  it('releases an unsubmitted claim when execution failure projection fails', async () => {
    const state = createHarness();
    let claimed = true;
    state.dispatchClaims.releaseFailed.mockImplementation(async () => {
      claimed = false;
    });
    state.providerDispatchService.dispatch.mockRejectedValue(
      new Error('preflight failed'),
    );
    state.failedGenerationService.handleFailedVideoGeneration.mockRejectedValue(
      new Error('projection unavailable'),
    );
    await expect(
      state.service.execute(
        buildContext({ pendingIngredientIds: ['ingredient-1'] }),
      ),
    ).rejects.toThrow('projection unavailable');
    expect(claimed).toBe(false);
  });

  it('records the durable submission marker before the provider POST', async () => {
    const state = createHarness();
    const order: string[] = [];
    state.dispatchClaims.markSubmissionStarted.mockImplementation(async () => {
      order.push('marker');
    });
    state.providerDispatchService.dispatch.mockImplementation(
      async (params) => {
        await params.onProviderSubmissionStarted();
        order.push('post');
        return {
          completion: 'polling',
          externalId: 'ext-marked',
          provider: 'replicate',
        };
      },
    );
    await state.service.execute(
      buildContext({ pendingIngredientIds: ['ingredient-1'] }),
    );
    expect(order).toEqual(['marker', 'post']);
    expect(state.dispatchClaims.releaseFailed).not.toHaveBeenCalled();
  });

  it('never sends the provider POST when the submission marker cannot be written', async () => {
    const state = createHarness();
    let posted = false;
    const markerFailure = new Error('claim database unavailable');
    state.dispatchClaims.markSubmissionStarted.mockRejectedValue(markerFailure);
    state.providerDispatchService.dispatch.mockImplementation(
      async (params) => {
        await params.onProviderSubmissionStarted();
        posted = true;
        throw new Error('unreachable');
      },
    );
    await expect(
      state.service.execute(
        buildContext({ pendingIngredientIds: ['ingredient-1'] }),
      ),
    ).rejects.toBe(markerFailure);
    expect(posted).toBe(false);
    // Nothing reached a provider, so the claim reopens for a retry.
    expect(state.dispatchClaims.releaseFailed).toHaveBeenCalledTimes(1);
  });

  it('keeps the dispatch error when releasing the claim fails', async () => {
    const state = createHarness();
    const failure = new Error('preflight failed');
    state.dispatchClaims.releaseFailed.mockRejectedValue(
      new Error('claim database unavailable'),
    );
    state.providerDispatchService.dispatch.mockRejectedValue(failure);
    await expect(
      state.service.execute(
        buildContext({ pendingIngredientIds: ['ingredient-1'] }),
      ),
    ).rejects.toBe(failure);
    await expect(
      state.service.failPlaceholderBeforeDispatch(
        buildContext({ pendingIngredientIds: ['ingredient-1'] }),
        failure,
      ),
    ).rejects.toBe(failure);
  });

  it('does not close a request after an ambiguous provider submission', async () => {
    const state = createHarness();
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
    const context = buildContext({
      pendingIngredientIds: ['ingredient-1'],
      request: {
        creditsConfig: {
          modelQuote: quote.snapshot,
          amount: quote.snapshot.credits,
          settlement: 'completion',
          reservationId: 'hold-1',
        },
      } as never,
    });
    const failure = new Error('provider submission outcome unknown');
    state.providerDispatchService.dispatch.mockImplementation(
      async (params) => {
        params.onProviderSubmissionStarted();
        throw failure;
      },
    );
    await expect(state.service.execute(context)).rejects.toBe(failure);

    await expect(
      state.service.failPlaceholderBeforeDispatch(context, failure),
    ).rejects.toBe(failure);

    expect(state.generationBilling.releasePool).not.toHaveBeenCalled();
    expect(state.generationBilling.releaseOutput).not.toHaveBeenCalled();
  });

  it('keeps an earlier accepted output funded when a later sequential dispatch fails', async () => {
    const {
      service,
      generationBilling,
      providerDispatchService,
      sharedService,
      failedGenerationService,
    } = createHarness();
    const failure = new Error('second dispatch rejected');
    providerDispatchService.dispatch
      .mockResolvedValueOnce({
        completion: 'polling',
        externalId: 'ext-first',
        provider: 'replicate',
      })
      .mockRejectedValueOnce(failure);
    sharedService.createMediaDocuments.mockResolvedValue({
      ingredientData: { id: 'ingredient-2' },
      metadataData: { id: 'metadata-2' },
    });
    await expect(
      service.execute(
        buildContext({
          createVideoDto: { outputs: 2 } as never,
          pendingIngredientIds: ['ingredient-1'],
          request: {
            creditsConfig: {
              amount: 6,
              settlement: 'completion',
              reservationId: 'pool-1',
            },
          } as never,
        }),
      ),
    ).rejects.toBe(failure);
    expect(generationBilling.releaseOutput).toHaveBeenCalledWith(
      'ingredient-2',
      'org-1',
    );
    expect(generationBilling.releaseOutput).not.toHaveBeenCalledWith(
      'ingredient-1',
      'org-1',
    );
    expect(
      failedGenerationService.handleFailedVideoGeneration,
    ).toHaveBeenCalledTimes(1);
  });

  it('keeps the real reason on an output whose dispatch failed', async () => {
    const { service, providerDispatchService, failedGenerationService } =
      createHarness();
    providerDispatchService.dispatch.mockRejectedValue(
      new Error('image is required for WAN Video 2.2 I2V Fast model'),
    );

    await expect(
      service.execute(buildContext({ pendingIngredientIds: ['ingredient-1'] })),
    ).rejects.toThrow('image is required');

    const [call] =
      failedGenerationService.handleFailedVideoGeneration.mock.calls;
    expect(call.at(-1)).toBe(
      'image is required for WAN Video 2.2 I2V Fast model',
    );
  });

  it('does not tell the caller that no credits were charged when an earlier output was accepted', async () => {
    const { service, providerDispatchService, sharedService } = createHarness();
    providerDispatchService.dispatch
      .mockResolvedValueOnce({
        completion: 'polling',
        externalId: 'ext-first',
        provider: 'replicate',
      })
      .mockRejectedValueOnce(
        new ReplicateProviderError(
          AgentFailureReason.RATE_LIMITED,
          'Replicate throttled the request',
          { isRetryable: true, statusCode: 429 },
        ),
      );
    sharedService.createMediaDocuments.mockResolvedValue({
      ingredientData: { id: 'ingredient-2' },
      metadataData: { id: 'metadata-2' },
    });

    const error = await service
      .execute(
        buildContext({
          createVideoDto: { outputs: 2 } as never,
          pendingIngredientIds: ['ingredient-1'],
          request: {
            creditsConfig: {
              amount: 6,
              settlement: 'completion',
              reservationId: 'pool-1',
            },
          } as never,
        }),
      )
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(HttpException);
    const detail = (error as HttpException).getResponse() as { detail: string };
    expect(detail.detail).toContain(
      'No credits were charged for the refused output.',
    );
    expect(detail.detail).toContain('The 1 accepted output is still rendering');
  });

  it('funds every sequential dispatch before the provider accepts it', async () => {
    const {
      service,
      generationBilling,
      providerDispatchService,
      sharedService,
    } = createHarness();
    sharedService.createMediaDocuments.mockResolvedValue({
      ingredientData: { id: 'ingredient-2' },
      metadataData: { id: 'metadata-2' },
    });
    providerDispatchService.dispatch.mockImplementation(async () => {
      expect(generationBilling.bindOutput).toHaveBeenCalledTimes(
        providerDispatchService.dispatch.mock.calls.length,
      );
      return {
        completion: 'polling',
        externalId: 'accepted',
        provider: 'replicate',
      };
    });
    await service.execute(
      buildContext({
        createVideoDto: { outputs: 2 } as never,
        pendingIngredientIds: ['ingredient-1'],
        request: { creditsConfig: { amount: 6 } } as never,
      }),
    );
    expect(
      generationBilling.bindOutput.mock.calls.map(([, output]) => output),
    ).toEqual([
      { credits: 3, ingredientId: 'ingredient-1' },
      { credits: 3, ingredientId: 'ingredient-2' },
    ]);
  });

  it('opens one receipt per admitted output and records each acceptance without waiting on receipt writes', async () => {
    const { service, mediaReceipts, providerDispatchService, sharedService } =
      createHarness();
    // A receipt write that never settles must not hold back dispatch.
    mediaReceipts.open.mockReturnValue(new Promise(() => undefined));
    mediaReceipts.recordAccepted.mockReturnValue(new Promise(() => undefined));
    sharedService.createMediaDocuments.mockResolvedValue({
      ingredientData: { id: 'ingredient-2' },
      metadataData: { id: 'metadata-2' },
    });
    providerDispatchService.dispatch.mockImplementation(async () => {
      expect(mediaReceipts.open).toHaveBeenCalledTimes(
        providerDispatchService.dispatch.mock.calls.length,
      );
      return {
        completion: 'polling',
        externalId: `accepted-${providerDispatchService.dispatch.mock.calls.length}`,
        provider: 'replicate',
      };
    });

    await service.execute(
      buildContext({
        createVideoDto: { outputs: 2, text: 'typed prompt' } as never,
        generationHarness: {
          originalPrompt: 'typed prompt',
          enhancedPrompt: 'enhanced prompt',
          status: 'applied',
          source: 'brand',
          brandId: 'brand-1',
          appliedPacks: [],
        },
        pendingIngredientIds: ['ingredient-1'],
      }),
    );

    expect(mediaReceipts.open.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({
        organizationId: 'org-1',
        brandId: 'brand-1',
        actorId: 'user-1',
        ingredientId: 'ingredient-1',
        parentIngredientId: 'ingredient-1',
        mediaKind: 'video',
        provider: 'replicate',
        model: 'replicate/model',
        originalPrompt: 'typed prompt',
        enhancedPrompt: 'enhanced prompt',
        compiledPrompt: 'a video',
        generationParameters: { width: 1920, height: 1080, outputs: 2 },
      }),
      expect.objectContaining({
        ingredientId: 'ingredient-2',
        parentIngredientId: 'ingredient-1',
      }),
    ]);
    expect(
      mediaReceipts.recordAccepted.mock.calls.map(([input]) => input),
    ).toEqual([
      {
        organizationId: 'org-1',
        ingredientId: 'ingredient-1',
        provider: 'replicate',
        model: 'replicate/model',
        externalId: 'accepted-1',
      },
      {
        organizationId: 'org-1',
        ingredientId: 'ingredient-2',
        provider: 'replicate',
        model: 'replicate/model',
        externalId: 'accepted-2',
      },
    ]);
  });

  it('recovers accepted identity after a metadata outage without failing or releasing the output', async () => {
    const {
      service,
      generationBilling,
      providerDispatchService,
      metadataService,
      failedGenerationService,
    } = createHarness();
    providerDispatchService.dispatch.mockResolvedValue({
      completion: 'polling',
      externalId: 'accepted-id',
      provider: 'replicate',
    });
    metadataService.patch.mockImplementation(async (_id, metadata) => {
      if (metadata.externalId) throw new Error('metadata unavailable');
    });
    await service.execute(
      buildContext({
        pendingIngredientIds: ['ingredient-1'],
        request: { creditsConfig: { amount: 6 } } as never,
      }),
    );
    expect(generationBilling.rememberAcceptedOutput).toHaveBeenCalledWith({
      ingredientId: 'ingredient-1',
      externalId: 'accepted-id',
      organizationId: 'org-1',
      userId: 'user-1',
    });
    expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
    expect(
      failedGenerationService.handleFailedVideoGeneration,
    ).not.toHaveBeenCalled();
  });

  it('retains accepted funding even when metadata and attachment recovery are both unavailable', async () => {
    const {
      service,
      generationBilling,
      providerDispatchService,
      metadataService,
    } = createHarness();
    providerDispatchService.dispatch.mockResolvedValue({
      completion: 'polling',
      externalId: 'accepted-id',
      provider: 'replicate',
    });
    metadataService.patch.mockImplementation(async (_id, metadata) => {
      if (metadata.externalId) throw new Error('metadata unavailable');
    });
    generationBilling.rememberAcceptedOutput.mockRejectedValue(
      new Error('queue unavailable'),
    );
    await service.execute(
      buildContext({ pendingIngredientIds: ['ingredient-1'] }),
    );
    expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
  });

  /** Stores the artifact as production does: measure, observe, then finalize. */
  function storeArtifacts(
    state: ReturnType<typeof createHarness>,
    measured: Partial<IFileMetadata>,
  ) {
    const proofs: FalGenerationCompletionInput[] = [];
    const finalized: string[] = [];
    state.generationBilling.recordProviderCompletion.mockImplementation(
      async (proof: FalGenerationCompletionInput) => {
        // The hold settles on finalization, so later proof is worthless.
        if (!finalized.includes(proof.ingredientId)) proofs.push(proof);
      },
    );
    state.webhooksService.processMediaForIngredient.mockImplementation(
      async (
        ingredientId: string,
        _category: IngredientCategory,
        _url: string,
        _externalId: string,
        observer?: StoredMediaFinalizationObserver,
      ) => {
        await observer?.beforeFinalize(measured as IFileMetadata);
        finalized.push(ingredientId);
      },
    );
    return { finalized, proofs };
  }

  it('proves a fal video from the stored file when fal returns only its URL', async () => {
    const state = createHarness();
    const { finalized, proofs } = storeArtifacts(state, {
      duration: 5.04,
      height: 720,
      width: 1280,
    });
    state.providerDispatchService.dispatch.mockResolvedValue({
      completion: 'remote-output',
      externalId: 'https://provider.example/output.mp4',
      provider: 'fal',
    });

    await state.service.execute(
      buildContext({
        createVideoDto: { duration: 5 } as never,
        model: 'test/model',
      }),
    );

    expect(proofs).toEqual([
      {
        externalId: 'https://provider.example/output.mp4',
        ingredientId: 'ingredient-1',
        modelKey: 'test/model',
        organizationId: 'org-1',
        provider: 'fal',
        quantities: { duration: 5.04, height: 720, width: 1280 },
      },
    ]);
    expect(finalized).toEqual(['ingredient-1']);
  });

  it('keeps the accepted artifact available and its funding retained when receipt persistence fails', async () => {
    const state = createHarness();
    const { finalized } = storeArtifacts(state, {
      duration: 3,
      height: 720,
      width: 1280,
    });
    state.providerDispatchService.dispatch.mockResolvedValue({
      completion: 'remote-output',
      externalId: 'https://provider.example/output.mp4',
      provider: 'fal',
    });
    state.generationBilling.recordProviderCompletion.mockRejectedValue(
      new Error('ledger unavailable'),
    );
    await state.service.execute(
      buildContext({ pendingIngredientIds: ['ingredient-1'] }),
    );
    expect(finalized).toEqual(['ingredient-1']);
    expect(state.generationBilling.releaseOutput).not.toHaveBeenCalled();
    expect(
      state.failedGenerationService.handleFailedVideoGeneration,
    ).not.toHaveBeenCalled();
  });

  it('leaves non-Fal completion on its existing financial owner even with result dimensions', async () => {
    const state = createHarness();
    const { finalized, proofs } = storeArtifacts(state, {
      duration: 3,
      height: 720,
      width: 1280,
    });
    state.providerDispatchService.dispatch.mockResolvedValue({
      completion: 'remote-output',
      externalId: 'https://provider.example/output.mp4',
      provider: 'heygen',
      completionQuantities: { width: 1280, height: 720, duration: 3 },
    });
    await state.service.execute(buildContext());
    expect(proofs).toEqual([]);
    expect(finalized).toEqual(['ingredient-1']);
  });

  it.each(['fal', 'higgsfield'])(
    'finalizes a completed %s video after binding its hold',
    async (provider) => {
      const {
        service,
        generationBilling,
        providerDispatchService,
        webhooksService,
      } = createHarness();
      const url = 'https://provider.example/output.mp4';
      providerDispatchService.dispatch.mockResolvedValue({
        completion: 'remote-output',
        externalId: url,
        provider,
      });
      generationBilling.hasPool.mockReturnValue(true);
      const context = buildContext({
        pendingIngredientIds: ['ingredient-1'],
        request: {
          creditsConfig: {
            amount: 6,
            settlement: 'completion',
            reservationId: 'pool-1',
          },
        } as never,
      });
      await service.execute(context);
      expect(
        webhooksService.processMediaForIngredient.mock.calls[0].slice(0, 4),
      ).toEqual(['ingredient-1', IngredientCategory.VIDEO, url, url]);
      expect(
        generationBilling.bindOutput.mock.invocationCallOrder[0],
      ).toBeLessThan(
        webhooksService.processMediaForIngredient.mock.invocationCallOrder[0],
      );
      expect(generationBilling.releaseOutput).not.toHaveBeenCalled();
    },
  );

  it('maps a Replicate 402 insufficient-credit failure to a 4xx/502 HttpException, never a raw 500', async () => {
    const { providerDispatchService, service } = createHarness();
    const providerError = new ReplicateProviderError(
      AgentFailureReason.INSUFFICIENT_CREDITS,
      'Replicate rejected the request due to insufficient credit.',
      { isRetryable: false, statusCode: 402 },
    );
    providerDispatchService.dispatch.mockRejectedValue(providerError);

    const thrown: unknown = await service
      .execute(buildContext())
      .catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(HttpException);
    const httpError = thrown as HttpException;
    expect(httpError.getStatus()).not.toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(httpError.getResponse()).toEqual(
      expect.objectContaining({
        detail: expect.stringContaining('Replicate'),
        title: 'Provider out of credit',
      }),
    );
  });

  it('rethrows an unrelated error unchanged', async () => {
    const { providerDispatchService, service } = createHarness();
    const genericError = new Error('unrelated failure');
    providerDispatchService.dispatch.mockRejectedValue(genericError);

    await expect(service.execute(buildContext())).rejects.toBe(genericError);
  });

  // #5294 the resolved BYOK key set on `request.creditsConfig` by
  // VideoGenerationCreditsService must reach the provider dispatch call —
  // otherwise the credit bypass and the actual dispatch key disagree.
  it('forwards the resolved BYOK apiKeyOverride from creditsConfig into the dispatch call', async () => {
    const { providerDispatchService, service } = createHarness();
    providerDispatchService.dispatch.mockResolvedValue({
      completion: 'polling',
      externalId: 'ext-byok-1',
      provider: 'replicate',
    });
    const context = buildContext({
      request: {
        creditsConfig: {
          byokApiKeyOverride: 'org-replicate-key',
          isByokBypass: true,
          provider: 'replicate',
        },
      } as never,
    });

    await service.execute(context);

    expect(providerDispatchService.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ apiKeyOverride: 'org-replicate-key' }),
    );
  });

  it('marks the polling fallback as BYOK so completion reads the prediction with the org key', async () => {
    const { providerDispatchService, replicatePollQueueService, service } =
      createHarness();
    providerDispatchService.dispatch.mockResolvedValue({
      completion: 'polling',
      externalId: 'ext-byok-1',
      provider: 'replicate',
    });
    const context = buildContext({
      request: {
        creditsConfig: {
          byokApiKeyOverride: 'org-replicate-key',
          isByokBypass: true,
          provider: 'replicate',
        },
      } as never,
    });

    await service.execute(context);

    expect(replicatePollQueueService.schedule).toHaveBeenCalledWith({
      category: IngredientCategory.VIDEO,
      externalId: 'ext-byok-1',
      ingredientId: 'ingredient-1',
      isByok: true,
      organizationId: 'org-1',
    });
    expect(
      JSON.stringify(replicatePollQueueService.schedule.mock.calls),
    ).not.toContain('org-replicate-key');
  });

  it('dispatches with no apiKeyOverride when the request carries no BYOK bypass', async () => {
    const { providerDispatchService, replicatePollQueueService, service } =
      createHarness();
    providerDispatchService.dispatch.mockResolvedValue({
      completion: 'polling',
      externalId: 'ext-platform-1',
      provider: 'replicate',
    });

    await service.execute(buildContext());

    expect(providerDispatchService.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ apiKeyOverride: undefined }),
    );
    expect(replicatePollQueueService.schedule).toHaveBeenCalledWith(
      expect.not.objectContaining({ isByok: true }),
    );
  });

  describe('Higgsfield accepted request', () => {
    const accepted = {
      completion: 'polling',
      externalId: 'hf-request-1',
      provider: 'higgsfield',
    };

    it('saves the request id before the durable poll job exists', async () => {
      const {
        higgsFieldPollQueueService,
        metadataService,
        providerDispatchService,
        service,
      } = createHarness();
      providerDispatchService.dispatch.mockResolvedValue(accepted);

      await service.execute(buildContext());

      expect(metadataService.patch).toHaveBeenCalledWith(
        'metadata-1',
        expect.objectContaining({
          externalId: 'hf-request-1',
          externalProvider: 'higgsfield',
        }),
      );
      expect(higgsFieldPollQueueService.schedule).toHaveBeenCalledWith({
        externalId: 'hf-request-1',
        ingredientId: 'ingredient-1',
        organizationId: 'org-1',
      });
      expect(metadataService.patch.mock.invocationCallOrder[0]).toBeLessThan(
        higgsFieldPollQueueService.schedule.mock.invocationCallOrder[0] ?? 0,
      );
    });

    it('hands a Voyager job that outlived the create request to the Voyager poll queue', async () => {
      const {
        higgsFieldPollQueueService,
        metadataService,
        providerDispatchService,
        service,
        voyagerPollQueueService,
      } = createHarness();
      providerDispatchService.dispatch.mockResolvedValue({
        completion: 'polling',
        externalId: 'job_1',
        provider: 'voyager',
      });

      await service.execute(buildContext());

      expect(voyagerPollQueueService.schedule).toHaveBeenCalledWith({
        externalId: 'job_1',
        ingredientId: 'ingredient-1',
        organizationId: 'org-1',
      });
      expect(higgsFieldPollQueueService.schedule).not.toHaveBeenCalled();
      expect(metadataService.patch).toHaveBeenCalled();
    });

    it('sends the same idempotency key every time the same generation is dispatched', async () => {
      const { providerDispatchService, service } = createHarness();
      providerDispatchService.dispatch.mockResolvedValue(accepted);

      await service.execute(buildContext());
      await service.execute(buildContext());

      const keys = providerDispatchService.dispatch.mock.calls.map(
        ([params]) => params.idempotencyKey,
      );
      expect(keys).toEqual([
        'video-generation-ingredient-1',
        'video-generation-ingredient-1',
      ]);
    });

    it('keeps a lost Higgsfield submission response recoverable without releasing its output', async () => {
      const state = createHarness();
      const output = { status: 'processing', released: false };
      state.providerDispatchService.providerFor.mockReturnValue('higgsfield');
      state.providerDispatchService.dispatch.mockImplementation(
        async (params) => {
          params.onProviderSubmissionStarted();
          throw new Error('response connection lost');
        },
      );
      state.failedGenerationService.handleFailedVideoGeneration.mockImplementation(
        async () => {
          output.status = 'failed';
        },
      );
      state.generationBilling.releaseOutput.mockImplementation(async () => {
        output.released = true;
        return 'released';
      });

      await expect(
        state.service.execute(
          buildContext({
            model: 'higgsfield/cinema-studio/4.0',
            pendingIngredientIds: ['ingredient-1'],
          }),
        ),
      ).rejects.toThrow('response connection lost');

      expect(output).toEqual({ status: 'processing', released: false });
    });

    it.each([400, 401, 403, 404, 422, 429])(
      'retains normal failure handling for a confirmed HTTP %s rejection',
      async (statusCode) => {
        const state = createHarness();
        let claimed = true;
        state.dispatchClaims.releaseFailed.mockImplementation(async () => {
          claimed = false;
        });
        const released: string[] = [];
        state.providerDispatchService.dispatch.mockImplementation(
          async (params) => {
            params.onProviderSubmissionStarted();
            throw new HiggsFieldProviderError(
              AgentFailureReason.ACTION_NOT_ALLOWED,
              'request rejected',
              { isRetryable: false, statusCode },
            );
          },
        );
        state.generationBilling.releaseOutput.mockImplementation(
          async (id: string) => {
            released.push(id);
            return 'released';
          },
        );
        await expect(
          state.service.execute(
            buildContext({
              model: 'higgsfield/cinema-studio/4.0',
              pendingIngredientIds: ['ingredient-1'],
            }),
          ),
        ).rejects.toThrow('request rejected');
        expect(released).toEqual(['ingredient-1']);
        expect(claimed).toBe(false);
      },
    );

    it('does not dispatch a fallback after an uncertain routed Cinema Studio submission', async () => {
      const state = createHarness();
      const submissions: string[] = [];
      const model = 'higgsfield/cinema-studio/4.0';
      state.metadataService.prisma.modelProviderOffer.findFirst.mockResolvedValue(
        {
          model: { pinnedProvider: null },
          executionModel: {
            provider: 'higgsfield',
            reviewedProviderContractVersion: 'fixture-v1',
            endpoint: model,
            providerInputSchema: {
              type: 'object',
              properties: { prompt: { type: 'string' } },
              required: ['prompt'],
            },
          },
        },
      );
      state.providerDispatchService.dispatch.mockImplementation(
        async (params) => {
          params.onProviderSubmissionStarted();
          submissions.push(params.modelProvider);
          throw new Error('response connection lost');
        },
      );
      await expect(
        state.service.execute(
          buildContext({
            model,
            pendingIngredientIds: ['ingredient-1'],
            request: {
              creditsConfig: {
                modelQuote: {
                  credits: 1,
                  rateVersion: 'fixture-v1',
                  routedDispatch: {
                    offerId: 'fixture-offer',
                    provider: 'higgsfield',
                    executionModelKey: model,
                    endpoint: model,
                    fallback: {
                      offerId: 'fallback',
                      provider: 'fal',
                      executionModelKey: 'fal/model',
                      endpoint: 'fal/model',
                    },
                  },
                },
              },
            } as unknown as VideoGenerationContext['request'],
          }),
        ),
      ).rejects.toThrow('response connection lost');
      expect(submissions).toEqual(['higgsfield']);
    });

    it('does not start a poll job for a provider that returns its output', async () => {
      const { higgsFieldPollQueueService, providerDispatchService, service } =
        createHarness();
      providerDispatchService.dispatch.mockResolvedValue({
        completion: 'remote-output',
        externalId: 'https://cdn.test/video.mp4',
        provider: 'higgsfield',
      });

      await service.execute(buildContext());

      expect(higgsFieldPollQueueService.schedule).not.toHaveBeenCalled();
    });
  });

  describe('parallel multi-output dispatch', () => {
    it('dispatches multiple video outputs concurrently while preserving output order', async () => {
      const { providerDispatchService, service, sharedService } =
        createHarness();
      let docCount = 1;
      sharedService.createMediaDocuments.mockImplementation(async () => {
        docCount += 1;
        return {
          ingredientData: { id: `ingredient-${docCount}` },
          metadataData: { id: `metadata-${docCount}` },
        };
      });

      let inFlight = 0;
      let maxConcurrent = 0;
      let releaseSecond!: () => void;
      let thirdStarted!: () => void;
      const secondGate = new Promise<void>((resolve) => {
        releaseSecond = resolve;
      });
      const thirdStartedPromise = new Promise<void>((resolve) => {
        thirdStarted = resolve;
      });

      let calls = 0;
      providerDispatchService.dispatch.mockImplementation(async () => {
        calls += 1;
        const call = calls;
        if (call === 1) {
          return {
            completion: 'polling',
            externalId: 'ext-1',
            provider: 'replicate',
          };
        }
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        if (call === 2) {
          await secondGate;
        } else if (call === 3) {
          thirdStarted();
        }
        inFlight -= 1;
        return {
          completion: 'polling',
          externalId: `ext-${call}`,
          provider: 'replicate',
        };
      });

      const context = buildContext({
        createVideoDto: { outputs: 3 } as never,
        pendingIngredientIds: ['ingredient-1'],
      });
      const run = service.execute(context);

      await thirdStartedPromise;
      expect(maxConcurrent).toBe(2);
      releaseSecond();

      await run;
      expect(context.pendingIngredientIds).toEqual([
        'ingredient-1',
        'ingredient-2',
        'ingredient-3',
      ]);
    });

    it('classifies deferred credit release per output so a sibling 402 never releases an ambiguous submission', async () => {
      const state = createHarness();
      const quote = quoteModelBillablePricing(
        billableProfile(),
        {
          modelKey: 'test/model',
          provider: 'replicate',
          outputs: 3,
          requests: 3,
        },
        1,
        '2026-09-30T00:00:00.000Z',
      );
      if (quote.status !== 'priced') throw new Error(quote.reason);

      let docCount = 1;
      state.sharedService.createMediaDocuments.mockImplementation(async () => {
        docCount += 1;
        return {
          ingredientData: { id: `ingredient-${docCount}` },
          metadataData: { id: `metadata-${docCount}` },
        };
      });

      const replicate402 = new ReplicateProviderError(
        AgentFailureReason.INSUFFICIENT_CREDITS,
        'provider out of credit',
        { statusCode: 402, isRetryable: false },
      );
      const ambiguousError = new Error('socket hang up after submission');

      let dispatchCall = 0;
      state.providerDispatchService.dispatch.mockImplementation(
        async (params) => {
          dispatchCall += 1;
          const call = dispatchCall;
          params.onProviderSubmissionStarted();
          if (call === 1) {
            return {
              completion: 'polling',
              externalId: 'ext-1',
              provider: 'replicate',
            };
          }
          if (call === 2) {
            throw replicate402;
          }
          throw ambiguousError;
        },
      );

      const context = buildContext({
        createVideoDto: { outputs: 3 } as never,
        pendingIngredientIds: ['ingredient-1'],
        request: {
          creditsConfig: {
            modelQuote: quote.snapshot,
            amount: quote.snapshot.credits,
            settlement: 'completion',
            reservationId: 'hold-1',
          },
        } as never,
      });

      await expect(state.service.execute(context)).rejects.toBeInstanceOf(
        HttpException,
      );

      expect(state.videosService.patchAll).toHaveBeenCalledTimes(1);
      expect(state.videosService.patchAll).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'ingredient-2', status: 'PROCESSING' }),
        expect.objectContaining({
          status: 'FAILED',
          isGenerationFailureConfirmed: true,
        }),
      );
      expect(
        state.generationBilling.releaseOutput,
      ).toHaveBeenCalledExactlyOnceWith('ingredient-2', 'org-1');
    });

    it.each([
      [new FalOutOfCreditError({ isCustomerKey: false }), true],
      [new Error('socket hang up after submission'), undefined],
    ])(
      'confirms the failure only when fal refused the job (%s)',
      async (error, isConfirmed) => {
        const state = createHarness();
        state.providerDispatchService.dispatch.mockImplementation(
          async (params) => {
            params.onProviderSubmissionStarted();
            throw error;
          },
        );
        const context = buildContext({
          pendingIngredientIds: ['ingredient-1'],
        });

        await expect(state.service.execute(context)).rejects.toBe(error);
        expect(context.isFailureConfirmed).toBe(isConfirmed);
      },
    );

    it.each([
      [429, 'Provider throttled', HttpStatus.SERVICE_UNAVAILABLE],
      [422, 'Provider rejected the request', HttpStatus.BAD_GATEWAY],
    ])(
      'fails the output and releases its credits when Replicate refuses the submission with a %i',
      async (statusCode, title, httpStatus) => {
        const state = createHarness();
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
        state.providerDispatchService.dispatch.mockImplementation(
          async (params) => {
            params.onProviderSubmissionStarted();
            throw toReplicateProviderError({
              message: 'refused',
              response: { status: statusCode },
            });
          },
        );

        const context = buildContext({
          pendingIngredientIds: ['ingredient-1'],
          request: {
            creditsConfig: {
              modelQuote: quote.snapshot,
              amount: quote.snapshot.credits,
              settlement: 'completion',
              reservationId: 'hold-1',
            },
          } as never,
        });

        const thrown: unknown = await state.service
          .execute(context)
          .catch((error: unknown) => error);

        expect(thrown).toBeInstanceOf(HttpException);
        expect((thrown as HttpException).getStatus()).toBe(httpStatus);
        expect((thrown as HttpException).getResponse()).toEqual(
          expect.objectContaining({ title }),
        );
        expect(state.videosService.patchAll).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'ingredient-1', status: 'PROCESSING' }),
          expect.objectContaining({
            status: 'FAILED',
            isGenerationFailureConfirmed: true,
          }),
        );
        expect(
          state.generationBilling.releaseOutput,
        ).toHaveBeenCalledExactlyOnceWith('ingredient-1', 'org-1');
      },
    );

    it.each([
      [
        new BeatApiConfirmedFailureError('BeatAPI video generation failed'),
        true,
      ],
      [new BeatApiSubmissionUncertainError(), false],
    ] as const)(
      'settles a started BeatAPI output according to its outcome (%s)',
      async (error, confirmed) => {
        const state = createHarness();
        const target = {
          offerId: 'beatapi-offer',
          provider: 'beatapi',
          executionModelKey: 'beatapi/seedance-2',
          endpoint: 'seedance-2',
          rateVersion: 'reviewed-v1',
        };
        state.metadataService.prisma.modelProviderOffer.findFirst.mockResolvedValue(
          {
            model: { pinnedProvider: null },
            executionModel: {
              provider: target.provider,
              endpoint: target.endpoint,
              reviewedProviderContractVersion: target.rateVersion,
            },
          },
        );
        const routedDispatch = {
          ...target,
          fallback: confirmed
            ? undefined
            : { ...target, offerId: 'fallback', provider: 'fal' },
        };
        state.providerDispatchService.dispatch.mockImplementation(
          async (params) => {
            params.onProviderSubmissionStarted();
            throw error;
          },
        );
        await expect(
          state.service.execute(
            buildContext({
              model: target.executionModelKey,
              pendingIngredientIds: ['ingredient-1'],
              request: {
                creditsConfig: { modelQuote: { routedDispatch } },
              } as never,
            }),
          ),
        ).rejects.toBe(error);
        expect(state.providerDispatchService.dispatch).toHaveBeenCalledTimes(1);
        if (confirmed) {
          expect(state.videosService.patchAll).toHaveBeenCalledWith(
            expect.objectContaining({
              id: 'ingredient-1',
              status: 'PROCESSING',
            }),
            expect.objectContaining({
              status: 'FAILED',
              isGenerationFailureConfirmed: true,
            }),
          );
          expect(
            state.generationBilling.releaseOutput,
          ).toHaveBeenCalledExactlyOnceWith('ingredient-1', 'org-1');
          expect(
            state.failedGenerationService.notifyFailedGeneration,
          ).toHaveBeenCalledOnce();
        } else {
          expect(state.videosService.patchAll).not.toHaveBeenCalled();
          expect(state.generationBilling.releaseOutput).not.toHaveBeenCalled();
          expect(
            state.failedGenerationService.notifyFailedGeneration,
          ).not.toHaveBeenCalled();
        }
      },
    );

    it('fails the output and releases its credits when Replicate reports the prediction failed', async () => {
      const state = createHarness();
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
      state.providerDispatchService.dispatch.mockImplementation(
        async (params) => {
          params.onProviderSubmissionStarted();
          throw new ReplicatePredictionFailedError('pred-1', 'failed');
        },
      );

      const thrown: unknown = await state.service
        .execute(
          buildContext({
            pendingIngredientIds: ['ingredient-1'],
            request: {
              creditsConfig: {
                modelQuote: quote.snapshot,
                amount: quote.snapshot.credits,
                settlement: 'completion',
                reservationId: 'hold-1',
              },
            } as never,
          }),
        )
        .catch((error: unknown) => error);

      expect(thrown).toBeInstanceOf(HttpException);
      expect((thrown as HttpException).getResponse()).toEqual(
        expect.objectContaining({ title: 'Provider failed the render' }),
      );
      expect(state.videosService.patchAll).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'ingredient-1', status: 'PROCESSING' }),
        expect.objectContaining({
          status: 'FAILED',
          isGenerationFailureConfirmed: true,
        }),
      );
      expect(
        state.generationBilling.releaseOutput,
      ).toHaveBeenCalledExactlyOnceWith('ingredient-1', 'org-1');
    });

    it('fails the output and releases its credits when fal reports the request failed or removes it from the queue', async () => {
      const state = createHarness();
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
      state.providerDispatchService.dispatch.mockImplementation(
        async (params) => {
          params.onProviderSubmissionStarted();
          throw new FalRequestFailedError(
            'fal-ai/happy-wan',
            'req-1',
            'failed: out of memory',
          );
        },
      );

      const thrown: unknown = await state.service
        .execute(
          buildContext({
            pendingIngredientIds: ['ingredient-1'],
            request: {
              creditsConfig: {
                modelQuote: quote.snapshot,
                amount: quote.snapshot.credits,
                settlement: 'completion',
                reservationId: 'hold-1',
              },
            } as never,
          }),
        )
        .catch((error: unknown) => error);

      expect(thrown).toBeInstanceOf(HttpException);
      expect((thrown as HttpException).getResponse()).toEqual(
        expect.objectContaining({ title: 'Provider failed the render' }),
      );
      expect(state.videosService.patchAll).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'ingredient-1', status: 'PROCESSING' }),
        expect.objectContaining({
          status: 'FAILED',
          isGenerationFailureConfirmed: true,
        }),
      );
      expect(
        state.generationBilling.releaseOutput,
      ).toHaveBeenCalledExactlyOnceWith('ingredient-1', 'org-1');
    });

    it('keeps a Replicate 5xx funded and the output pending because the prediction may exist', async () => {
      const state = createHarness();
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
      state.providerDispatchService.dispatch.mockImplementation(
        async (params) => {
          params.onProviderSubmissionStarted();
          throw toReplicateProviderError({
            message: 'upstream',
            response: { status: 503 },
          });
        },
      );

      await expect(
        state.service.execute(
          buildContext({
            pendingIngredientIds: ['ingredient-1'],
            request: {
              creditsConfig: {
                modelQuote: quote.snapshot,
                amount: quote.snapshot.credits,
                settlement: 'completion',
                reservationId: 'hold-1',
              },
            } as never,
          }),
        ),
      ).rejects.toBeDefined();

      expect(state.videosService.patchAll).not.toHaveBeenCalled();
      expect(state.generationBilling.releaseOutput).not.toHaveBeenCalled();
    });

    it('retains funding without submitting a fallback after a dropped connection', async () => {
      const state = createHarness();
      const priced = quoteModelBillablePricing(
        billableProfile({ key: 'replicate/model' }),
        {
          modelKey: 'replicate/model',
          provider: 'replicate',
          outputs: 1,
          requests: 1,
        },
        1,
        '2026-10-23T00:00:00.000Z',
      );
      if (priced.status !== 'priced') throw new Error(priced.reason);
      const modelQuote = {
        ...priced.snapshot,
        routedDispatch: {
          offerId: 'primary',
          executionModelKey: 'replicate/model',
          provider: 'fal',
          endpoint: 'fal/model',
          schemaFamily: null,
          fallback: {
            offerId: 'fallback',
            executionModelKey: 'replicate/model',
            provider: 'replicate',
            endpoint: 'replicate/model',
            schemaFamily: null,
            rateVersion: 'fallback-v1',
            providerCostUsd: 0.2,
          },
        },
      };
      state.metadataService.prisma.modelProviderOffer.findFirst.mockImplementation(
        async ({ where }) => ({
          model: { pinnedProvider: null },
          executionModel: {
            provider: where.id === 'primary' ? 'fal' : 'replicate',
            reviewedProviderContractVersion:
              where.id === 'primary' ? null : 'fallback-v1',
            endpoint: where.id === 'primary' ? 'fal/model' : 'replicate/model',
            providerInputSchema: {
              type: 'object',
              properties: { prompt: { type: 'string' } },
              required: ['prompt'],
            },
          },
        }),
      );

      const dropped = new Error('primary connection reset after submit');
      state.providerDispatchService.dispatch.mockImplementation(
        async (params) => {
          await params.onProviderSubmissionStarted();
          throw dropped;
        },
      );

      const context = buildContext({
        model: 'replicate/model',
        pendingIngredientIds: ['ingredient-1'],
        request: {
          creditsConfig: {
            modelQuote,
            amount: modelQuote.credits,
            settlement: 'completion',
            reservationId: 'hold-1',
          },
        } as never,
      });

      await expect(state.service.execute(context)).rejects.toBe(dropped);

      expect(state.providerDispatchService.dispatch).toHaveBeenCalledTimes(1);
      expect(state.videosService.patchAll).not.toHaveBeenCalled();
      expect(state.generationBilling.releaseOutput).not.toHaveBeenCalled();
    });

    it('persists the Replicate prediction id and schedules polling immediately for a routed Replicate video offer', async () => {
      const state = createHarness();
      const priced = quoteModelBillablePricing(
        billableProfile({ key: 'alibaba/happywan' }),
        {
          modelKey: 'alibaba/happywan',
          provider: 'replicate',
          outputs: 1,
          requests: 1,
        },
        1,
        '2026-12-10T00:00:00.000Z',
      );
      if (priced.status !== 'priced') throw new Error(priced.reason);
      const modelQuote = {
        ...priced.snapshot,
        routedDispatch: {
          offerId: 'happywan-replicate',
          executionModelKey: 'alibaba/happywan',
          provider: 'replicate',
          endpoint: 'alibaba/happywan',
          schemaFamily: null,
          fallback: {
            offerId: 'happywan-fal',
            executionModelKey: 'fal/alibaba/happy-wan/image-to-video',
            provider: 'fal',
            endpoint: 'alibaba/happy-wan/image-to-video',
            schemaFamily: null,
            rateVersion: 'fal-v1',
            providerCostUsd: 0.4,
          },
        },
      };
      state.metadataService.prisma.modelProviderOffer.findFirst.mockResolvedValue(
        {
          model: { pinnedProvider: null },
          executionModel: {
            provider: 'replicate',
            reviewedProviderContractVersion: null,
            endpoint: 'alibaba/happywan',
            providerInputSchema: {
              type: 'object',
              properties: { prompt: { type: 'string' } },
              required: ['prompt'],
            },
          },
        },
      );
      state.providerDispatchService.dispatch.mockImplementation(
        async (params) => {
          params.onProviderSubmissionStarted();
          return {
            completion: 'polling',
            externalId: 'pred-happywan-async-1',
            provider: 'replicate',
          };
        },
      );
      const context = buildContext({
        model: 'alibaba/happywan',
        pendingIngredientIds: ['ingredient-1'],
        request: {
          creditsConfig: {
            modelQuote,
            amount: modelQuote.credits,
            settlement: 'completion',
            reservationId: 'hold-1',
          },
        } as never,
      });

      await state.service.execute(context);

      expect(state.metadataService.patch).toHaveBeenCalledWith(
        'metadata-1',
        expect.objectContaining({
          externalId: 'pred-happywan-async-1',
          externalProvider: 'replicate',
        }),
      );
      expect(state.replicatePollQueueService.schedule).toHaveBeenCalledWith({
        category: IngredientCategory.VIDEO,
        externalId: 'pred-happywan-async-1',
        ingredientId: 'ingredient-1',
        organizationId: 'org-1',
      });
      expect(
        state.webhooksService.processMediaForIngredient,
      ).not.toHaveBeenCalled();
    });

    it('records the provider-facing failure reason when a quoted video fails at submit', async () => {
      const state = createHarness();
      const quote = quoteModelBillablePricing(
        billableProfile({ key: 'alibaba/happywan' }),
        {
          modelKey: 'alibaba/happywan',
          provider: 'replicate',
          outputs: 1,
          requests: 1,
        },
        1,
        '2026-12-10T00:00:00.000Z',
      );
      if (quote.status !== 'priced') throw new Error(quote.reason);
      state.providerDispatchService.dispatch.mockImplementation(
        async (params) => {
          params.onProviderSubmissionStarted();
          throw new ReplicateProviderError(
            AgentFailureReason.RATE_LIMITED,
            'Replicate throttled the request',
            { isRetryable: true, statusCode: 429 },
          );
        },
      );

      await expect(
        state.service.execute(
          buildContext({
            model: 'alibaba/happywan',
            pendingIngredientIds: ['ingredient-1'],
            request: {
              creditsConfig: {
                modelQuote: quote.snapshot,
                amount: quote.snapshot.credits,
                settlement: 'completion',
                reservationId: 'hold-1',
              },
            } as never,
          }),
        ),
      ).rejects.toBeInstanceOf(HttpException);

      expect(state.videosService.patchAll).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'ingredient-1', status: 'PROCESSING' }),
        expect.objectContaining({
          generationError:
            'Provider throttled: Replicate is throttling this account, usually because its credit balance is low. No credits were charged. Try again shortly.',
          isGenerationFailureConfirmed: true,
          status: 'FAILED',
        }),
      );
      expect(
        state.generationBilling.releaseOutput,
      ).toHaveBeenCalledExactlyOnceWith('ingredient-1', 'org-1');
    });
  });
});
