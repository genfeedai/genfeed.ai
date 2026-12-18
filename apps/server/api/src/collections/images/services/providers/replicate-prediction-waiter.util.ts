import type { WaitForReplicatePredictionOptions } from '@api/collections/images/services/image-generation.types';
import {
  interpretReplicatePredictionStatus,
  replicatePredictionFailureMessage,
  replicatePredictionTimeoutMessage,
  requireReplicateOutputUrls,
} from '@api/collections/images/services/providers/replicate-image-generation.helpers';
import { GenerationCancelledError } from '@api/collections/ingredients/errors/generation-cancelled.error';
import { ProviderGenerationFailedError } from '@api/collections/ingredients/errors/provider-generation-failed.error';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { traced } from '@libs/tracing/traced';

const POLL_INTERVAL_MS = 2_000;

type ReplicatePrediction = {
  error?: string;
  output?: unknown;
  status?: string;
};

async function cancelIfAborted(
  replicateService: ReplicateService,
  { apiKeyOverride, predictionId, signal }: WaitForReplicatePredictionOptions,
): Promise<void> {
  if (!signal?.aborted) {
    return;
  }
  await replicateService.cancelPrediction(predictionId, apiKeyOverride);
  throw new GenerationCancelledError();
}

function resolveOutputUrls(
  prediction: ReplicatePrediction,
  predictionId: string,
): string[] | null {
  const status = interpretReplicatePredictionStatus(prediction.status);
  if (status === 'succeeded') {
    return requireReplicateOutputUrls(prediction.output, predictionId);
  }
  if (status === 'canceled') {
    throw new ProviderGenerationFailedError(
      predictionId,
      `Replicate prediction ${predictionId} was canceled`,
    );
  }
  if (status === 'failed') {
    throw new ProviderGenerationFailedError(
      predictionId,
      replicatePredictionFailureMessage(
        predictionId,
        prediction.status,
        prediction.error,
      ),
    );
  }
  return null;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new GenerationCancelledError());
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(new GenerationCancelledError());
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Polls a submitted Replicate prediction until it ends and returns its output
 * URLs. It needs only the prediction id, so a caller that stored the id can
 * pick the job up again after a restart.
 */
export const waitForReplicatePrediction = traced(
  'waitForReplicatePrediction',
  async (
    replicateService: ReplicateService,
    options: WaitForReplicatePredictionOptions,
  ): Promise<string[]> => {
    const { apiKeyOverride, onProviderOutput, predictionId, signal } = options;
    const deadline = Date.now() + options.timeoutMs;

    while (Date.now() < deadline) {
      await cancelIfAborted(replicateService, options);
      const prediction = (await replicateService.getPrediction(
        predictionId,
        apiKeyOverride,
      )) as ReplicatePrediction;
      await cancelIfAborted(replicateService, options);
      if (prediction.status === 'succeeded') {
        await onProviderOutput?.(prediction.output);
      }
      const outputUrls = resolveOutputUrls(prediction, predictionId);
      if (outputUrls) {
        return outputUrls;
      }
      await sleep(POLL_INTERVAL_MS, signal);
    }

    throw new Error(
      replicatePredictionTimeoutMessage(predictionId, options.timeoutMs),
    );
  },
);
