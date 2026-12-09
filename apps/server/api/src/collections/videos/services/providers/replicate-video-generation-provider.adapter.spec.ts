import { ReplicateVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/replicate-video-generation-provider.adapter';
import type { DispatchVideoGenerationParams } from '@api/collections/videos/services/video-generation.types';
import {
  isReplicateSubmissionRejected,
  ReplicatePredictionFailedError,
  ReplicateProviderError,
} from '@api/services/integrations/replicate/errors/replicate-provider.error';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { PollTimeoutException } from '@api/shared/services/poll-until/poll-until.exception';
import type { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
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
      { poll: vi.fn() } as unknown as PollUntilService,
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
      { poll: vi.fn() } as unknown as PollUntilService,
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
      { poll: vi.fn() } as unknown as PollUntilService,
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
      { poll: vi.fn() } as unknown as PollUntilService,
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
      { poll: vi.fn() } as unknown as PollUntilService,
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

describe('ReplicateVideoGenerationProviderAdapter routed offer prediction outcome', () => {
  it.each(['failed', 'canceled', 'aborted'])(
    'throws a known-failure error when the prediction ends %s, after cancelling it',
    async (status) => {
      const replicateService = {
        cancelPrediction: vi.fn().mockResolvedValue(undefined),
        generateTextToVideo: vi.fn().mockResolvedValue('pred-1'),
        getPrediction: vi
          .fn()
          .mockResolvedValue({ error: 'input refused', status }),
      };
      const adapter = new ReplicateVideoGenerationProviderAdapter(
        replicateService as unknown as ReplicateService,
        {
          poll: vi.fn(async (check: () => Promise<unknown>) => ({
            value: await check(),
          })),
        } as unknown as PollUntilService,
      );

      const thrown: unknown = await adapter
        .generate(
          buildParams({
            isRoutedOffer: true,
            model: MODEL_KEYS.REPLICATE_MINIMAX_H3,
          }),
        )
        .catch((error: unknown) => error);

      expect(thrown).toBeInstanceOf(ReplicatePredictionFailedError);
      expect((thrown as ReplicatePredictionFailedError).predictionId).toBe(
        'pred-1',
      );
      expect((thrown as Error).message).toContain('input refused');
      expect(isReplicateSubmissionRejected(thrown)).toBe(true);
      expect(replicateService.cancelPrediction).toHaveBeenCalledWith(
        'pred-1',
        undefined,
      );
    },
  );
});

describe('ReplicateVideoGenerationProviderAdapter routed offer wait timeout', () => {
  function buildAdapter(statuses: string[]) {
    const replicateService = {
      cancelPrediction: vi.fn().mockResolvedValue(undefined),
      generateTextToVideo: vi.fn().mockResolvedValue('pred-1'),
      getPrediction: vi.fn(async () => ({ status: statuses.shift() })),
    };
    const poll = vi
      .fn()
      .mockRejectedValueOnce(new PollTimeoutException('timed out', 600000))
      .mockImplementation(async (check: () => Promise<unknown>) => ({
        value: await check(),
      }));
    const adapter = new ReplicateVideoGenerationProviderAdapter(
      replicateService as unknown as ReplicateService,
      { poll } as unknown as PollUntilService,
    );
    return { adapter, replicateService };
  }

  it('turns a cancelled-after-timeout prediction into a known failure so the hold is released', async () => {
    const { adapter, replicateService } = buildAdapter(['canceled']);

    const thrown: unknown = await adapter
      .generate(
        buildParams({
          isRoutedOffer: true,
          model: MODEL_KEYS.REPLICATE_MINIMAX_H3,
        }),
      )
      .catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(ReplicatePredictionFailedError);
    expect((thrown as ReplicatePredictionFailedError).status).toBe('canceled');
    expect(isReplicateSubmissionRejected(thrown)).toBe(true);
    expect(replicateService.cancelPrediction).toHaveBeenCalledWith(
      'pred-1',
      undefined,
    );
  });

  it('keeps the timeout when Replicate never confirms the prediction ended', async () => {
    const poll = vi
      .fn()
      .mockRejectedValueOnce(new PollTimeoutException('timed out', 600000))
      .mockRejectedValueOnce(new PollTimeoutException('timed out', 10000));
    const replicateService = {
      cancelPrediction: vi.fn().mockResolvedValue(undefined),
      generateTextToVideo: vi.fn().mockResolvedValue('pred-1'),
      getPrediction: vi.fn(),
    };
    const unconfirmed = new ReplicateVideoGenerationProviderAdapter(
      replicateService as unknown as ReplicateService,
      { poll } as unknown as PollUntilService,
    );

    const thrown: unknown = await unconfirmed
      .generate(
        buildParams({
          isRoutedOffer: true,
          model: MODEL_KEYS.REPLICATE_MINIMAX_H3,
        }),
      )
      .catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(PollTimeoutException);
    expect(isReplicateSubmissionRejected(thrown)).toBe(false);
  });
});
