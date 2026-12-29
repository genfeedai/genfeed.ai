import {
  ReplicateProviderError,
  toReplicateProviderError,
} from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { sleep } from '@genfeedai/helpers/async/sleep';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';
import type Replicate from 'replicate';

/** Waits before each retry of a throttled prediction request. */
const THROTTLE_RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;
const THROTTLE_RETRY_MAX_DELAY_MS = 10_000;

/** Replicate's `Retry-After` (seconds) on a 429, from a Response or a plain headers object. */
function readRetryAfterMs(error: unknown): number | undefined {
  const headers = (error as { response?: { headers?: unknown } })?.response
    ?.headers;
  let raw: unknown;
  if (headers && typeof (headers as Headers).get === 'function') {
    raw = (headers as Headers).get('retry-after');
  } else if (headers && typeof headers === 'object') {
    raw = (headers as Record<string, unknown>)['retry-after'];
  }
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

/**
 * Replicate answers a throttled request with 429 before it creates a
 * prediction, so repeating it cannot bill twice. A burst of parallel image
 * requests used to fail all but one outright; each now backs off (honouring
 * Replicate's Retry-After, capped) and tries again a few times.
 */
export const createPredictionRetryingThrottle = traced(
  'createPredictionRetryingThrottle',
  async (
    client: Replicate,
    logger: Pick<LoggerService, 'warn'>,
    params: Parameters<Replicate['predictions']['create']>[0],
  ): ReturnType<Replicate['predictions']['create']> => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await client.predictions.create(params);
      } catch (error: unknown) {
        const providerError = toReplicateProviderError(error);
        const isThrottled =
          providerError instanceof ReplicateProviderError &&
          providerError.statusCode === 429;
        if (!isThrottled || attempt >= THROTTLE_RETRY_DELAYS_MS.length) {
          throw error;
        }
        const delayMs = Math.min(
          readRetryAfterMs(error) ?? THROTTLE_RETRY_DELAYS_MS[attempt],
          THROTTLE_RETRY_MAX_DELAY_MS,
        );
        logger.warn('Replicate throttled the request, retrying', {
          attempt: attempt + 1,
          delayMs,
        });
        await sleep(delayMs);
      }
    }
  },
);
