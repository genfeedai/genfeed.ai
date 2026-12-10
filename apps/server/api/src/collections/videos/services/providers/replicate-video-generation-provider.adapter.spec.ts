import { ReplicateVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/replicate-video-generation-provider.adapter';
import type { DispatchVideoGenerationParams } from '@api/collections/videos/services/video-generation.types';
import { ReplicateProviderError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { AgentFailureReason, ErrorCode } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { HttpException, HttpStatus } from '@nestjs/common';

function buildParams(
  overrides: Partial<DispatchVideoGenerationParams> = {},
): DispatchVideoGenerationParams {
  return {
    duration: 6,
    height: 1080,
    model: MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
    prompt: 'A cinematic product reveal',
    promptParams: {
      prompt: 'A cinematic product reveal',
    },
    width: 1920,
    ...overrides,
  };
}

describe('ReplicateVideoGenerationProviderAdapter Hailuo first-frame', () => {
  it('rejects Hailuo 2.3 Fast without first_frame_image before runModel', async () => {
    const replicateService = {
      generateTextToVideo: vi.fn().mockResolvedValue('pred_should_not_run'),
    };
    const adapter = new ReplicateVideoGenerationProviderAdapter(
      replicateService as unknown as ReplicateService,
    );

    const onProviderSubmissionStarted = vi.fn();
    let thrown: unknown;
    try {
      await adapter.generate(buildParams({ onProviderSubmissionStarted }));
    } catch (error: unknown) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(HttpException);
    const httpError = thrown as HttpException;
    expect(httpError.getStatus()).toBe(HttpStatus.BAD_REQUEST);
    expect(httpError.getResponse()).toEqual(
      expect.objectContaining({
        code: ErrorCode.VALIDATION_FAILED,
        detail: expect.stringContaining('first_frame_image'),
        title: 'Validation failed',
      }),
    );
    expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
    expect(onProviderSubmissionStarted).not.toHaveBeenCalled();
  });

  it('rejects an invalid first_frame_image URI before runModel', async () => {
    const replicateService = {
      generateTextToVideo: vi.fn().mockResolvedValue('pred_should_not_run'),
    };
    const adapter = new ReplicateVideoGenerationProviderAdapter(
      replicateService as unknown as ReplicateService,
    );

    await expect(
      adapter.generate(
        buildParams({
          promptParams: {
            first_frame_image: 'local-frame.jpg',
            prompt: 'A cinematic product reveal',
          },
        }),
      ),
    ).rejects.toBeInstanceOf(HttpException);
    expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
  });

  it('dispatches Hailuo 2.3 Fast when first_frame_image is a valid URI', async () => {
    const onProviderSubmissionStarted = vi.fn();
    const replicateService = {
      generateTextToVideo: vi
        .fn()
        .mockImplementation(async (_model, _input, _key, started) => {
          started?.();
          expect(onProviderSubmissionStarted).toHaveBeenCalledExactlyOnceWith();
          return 'pred_hailuo';
        }),
    };
    const adapter = new ReplicateVideoGenerationProviderAdapter(
      replicateService as unknown as ReplicateService,
    );
    const promptParams = {
      first_frame_image: 'https://cdn.example.com/first-frame.jpg',
      prompt: 'A cinematic product reveal',
    };

    await expect(
      adapter.generate(
        buildParams({ promptParams, onProviderSubmissionStarted }),
      ),
    ).resolves.toEqual({
      completion: 'polling',
      externalId: 'pred_hailuo',
      provider: 'replicate',
    });
    expect(replicateService.generateTextToVideo).toHaveBeenCalledWith(
      MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
      promptParams,
      undefined,
      onProviderSubmissionStarted,
    );
  });

  it('forwards a resolved BYOK apiKeyOverride to the Replicate dispatch call (#5294)', async () => {
    const replicateService = {
      generateTextToVideo: vi.fn().mockResolvedValue('pred_byok'),
    };
    const adapter = new ReplicateVideoGenerationProviderAdapter(
      replicateService as unknown as ReplicateService,
    );
    const promptParams = {
      first_frame_image: 'https://cdn.example.com/first-frame.jpg',
      prompt: 'A cinematic product reveal',
    };

    await adapter.generate(
      buildParams({ apiKeyOverride: 'org-replicate-key', promptParams }),
    );

    expect(replicateService.generateTextToVideo).toHaveBeenCalledWith(
      MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
      promptParams,
      'org-replicate-key',
      undefined,
    );
  });

  it('propagates a typed insufficient-credit error from runModel unchanged', async () => {
    const providerError = new ReplicateProviderError(
      AgentFailureReason.INSUFFICIENT_CREDITS,
      'Replicate rejected the request due to insufficient credit.',
      { isRetryable: false, statusCode: 402 },
    );
    const replicateService = {
      generateTextToVideo: vi.fn().mockRejectedValue(providerError),
    };
    const adapter = new ReplicateVideoGenerationProviderAdapter(
      replicateService as unknown as ReplicateService,
    );

    await expect(
      adapter.generate(
        buildParams({
          promptParams: {
            first_frame_image: 'https://cdn.example.com/first-frame.jpg',
            prompt: 'A cinematic product reveal',
          },
        }),
      ),
    ).rejects.toBe(providerError);
  });
});

describe('ReplicateVideoGenerationProviderAdapter routed offer async dispatch', () => {
  it('submits routed Replicate video offers asynchronously with completion webhooks enabled and returns immediately for polling', async () => {
    const onProviderSubmissionStarted = vi.fn();
    const replicateService = {
      cancelPrediction: vi.fn(),
      generateTextToVideo: vi
        .fn()
        .mockImplementation(
          async (_model, _input, _key, started, webhookEnabled) => {
            started?.();
            expect(webhookEnabled).not.toBe(false);
            return 'pred-happywan-1';
          },
        ),
      getPrediction: vi.fn(),
    };
    const adapter = new ReplicateVideoGenerationProviderAdapter(
      replicateService as unknown as ReplicateService,
    );

    const result = await adapter.generate(
      buildParams({
        isRoutedOffer: true,
        model: MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
        modelEndpoint: 'alibaba/happywan',
        onProviderSubmissionStarted,
        promptParams: {
          duration: 8,
          first_frame_image: 'https://cdn.example.com/frame.jpg',
          last_frame_image: 'https://cdn.example.com/frame.jpg',
          prompt: 'A quiet studio shot',
          resolution: '720p',
        },
      }),
    );

    expect(result).toEqual({
      completion: 'polling',
      externalId: 'pred-happywan-1',
      provider: 'replicate',
    });
    expect(replicateService.getPrediction).not.toHaveBeenCalled();
    expect(replicateService.cancelPrediction).not.toHaveBeenCalled();
  });

  it('propagates a routed submission rejection so the execution service can fall back or fail immediately', async () => {
    const throttled = new ReplicateProviderError(
      AgentFailureReason.RATE_LIMITED,
      'Replicate throttled the request',
      { isRetryable: true, statusCode: 429 },
    );
    const replicateService = {
      generateTextToVideo: vi.fn().mockRejectedValue(throttled),
    };
    const adapter = new ReplicateVideoGenerationProviderAdapter(
      replicateService as unknown as ReplicateService,
    );

    await expect(
      adapter.generate(
        buildParams({
          isRoutedOffer: true,
          model: MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
          modelEndpoint: 'alibaba/happywan',
        }),
      ),
    ).rejects.toBe(throttled);
  });
});
