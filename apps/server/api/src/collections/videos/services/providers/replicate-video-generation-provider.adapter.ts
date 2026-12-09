import type {
  DispatchVideoGenerationParams,
  VideoGenerationProviderAdapter,
  VideoGenerationProviderResult,
} from '@api/collections/videos/services/video-generation.types';
import { isAllowedReplicateOutputUrl } from '@api/endpoints/webhooks/replicate/webhooks.replicate.constants';
import { ReplicatePredictionFailedError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import {
  assertRequiredSchemaInput,
  replicateModelIdToSlug,
} from '@api/services/prompt-builder/utils/replicate-schema.util';
import { PollTimeoutException } from '@api/shared/services/poll-until/poll-until.exception';
import { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import { ModelProvider } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';

/** Statuses after which a Replicate prediction will never produce output. */
const FAILED_PREDICTION_STATUSES = ['failed', 'canceled', 'aborted'];

/** How long we wait for Replicate to confirm a cancel before giving up. */
const CANCEL_CONFIRMATION_TIMEOUT_MS = 10_000;

@Traced()
@Injectable()
export class ReplicateVideoGenerationProviderAdapter
  implements VideoGenerationProviderAdapter
{
  readonly provider = 'replicate' as const;

  constructor(
    private readonly replicateService: ReplicateService,
    private readonly polling: PollUntilService,
  ) {}

  supports(_model: string, provider?: ModelProvider | string): boolean {
    return !provider || provider === ModelProvider.REPLICATE;
  }

  async generate(
    params: DispatchVideoGenerationParams,
  ): Promise<VideoGenerationProviderResult> {
    this.assertHailuoFirstFrame(params);
    const externalId = params.isRoutedOffer
      ? await this.replicateService.generateTextToVideo(
          params.modelEndpoint ?? params.model,
          params.promptParams,
          params.apiKeyOverride,
          params.onProviderSubmissionStarted,
          false,
        )
      : await this.replicateService.generateTextToVideo(
          params.modelEndpoint ?? params.model,
          params.promptParams,
          params.apiKeyOverride,
          params.onProviderSubmissionStarted,
        );
    if (params.isRoutedOffer) {
      try {
        const result = await this.polling.poll(
          async () => {
            const prediction = z
              .object({
                error: z.unknown().optional(),
                output: z.unknown().optional(),
                status: z.string(),
              })
              .parse(
                await this.replicateService.getPrediction(
                  externalId,
                  params.apiKeyOverride,
                ),
              );
            if (FAILED_PREDICTION_STATUSES.includes(prediction.status))
              throw new ReplicatePredictionFailedError(
                externalId,
                prediction.status,
                typeof prediction.error === 'string'
                  ? prediction.error
                  : undefined,
              );
            return prediction;
          },
          (prediction) => prediction.status === 'succeeded',
          { timeoutMs: 600000, intervalMs: 3000, signal: params.abortSignal },
        );
        const output = Array.isArray(result.value.output)
          ? result.value.output[0]
          : result.value.output;
        if (!isAllowedReplicateOutputUrl(output))
          throw new Error('Replicate returned no allowed video output');
        return {
          completion: 'remote-output',
          externalId: output,
          provider: this.provider,
        };
      } catch (error: unknown) {
        try {
          await this.replicateService.cancelPrediction(
            externalId,
            params.apiKeyOverride,
          );
        } catch {
          /* A completed or terminal prediction cannot always be cancelled. */
        }
        if (error instanceof PollTimeoutException) {
          // We stopped waiting and cancelled the prediction ourselves, so once
          // Replicate confirms it is dead the outcome is known and final.
          // Throwing the bare timeout would read as "outcome unknown" and keep
          // the video processing, with its credit hold, until the stuck-job cron.
          const status = await this.confirmPredictionEnded(
            externalId,
            params.apiKeyOverride,
          );
          if (status) {
            throw new ReplicatePredictionFailedError(
              externalId,
              status,
              'no result within 10 minutes',
            );
          }
        }
        throw error;
      }
    }
    return {
      completion: 'polling',
      externalId,
      provider: this.provider,
    };
  }

  /** The failed status Replicate reports for a cancelled prediction, if any. */
  private async confirmPredictionEnded(
    externalId: string,
    apiKeyOverride?: string,
  ): Promise<string | undefined> {
    try {
      const { value } = await this.polling.poll(
        async () =>
          z
            .object({ status: z.string() })
            .parse(
              await this.replicateService.getPrediction(
                externalId,
                apiKeyOverride,
              ),
            ),
        (prediction) =>
          FAILED_PREDICTION_STATUSES.includes(prediction.status) ||
          prediction.status === 'succeeded',
        { intervalMs: 1000, timeoutMs: CANCEL_CONFIRMATION_TIMEOUT_MS },
      );
      return FAILED_PREDICTION_STATUSES.includes(value.status)
        ? value.status
        : undefined;
    } catch {
      return undefined;
    }
  }

  private assertHailuoFirstFrame(params: DispatchVideoGenerationParams): void {
    if (
      !this.isHailuo23Fast(params.model) &&
      !this.isHailuo23Fast(params.modelEndpoint ?? '')
    ) {
      return;
    }
    assertRequiredSchemaInput(
      MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
      params.promptParams,
      params.modelInputSchema,
    );
  }

  private isHailuo23Fast(modelId: string): boolean {
    return replicateModelIdToSlug(modelId) === 'hailuo-2.3-fast';
  }
}
