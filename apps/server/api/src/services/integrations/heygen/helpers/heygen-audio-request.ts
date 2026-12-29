import {
  HEYGEN_SPEECH_MAX_ATTEMPTS,
  HEYGEN_SPEECH_RETRY_BASE_DELAY_MS,
  HEYGEN_SPEECH_RETRYABLE_STATUSES,
  mapHeyGenSpeechFailure,
  readHeyGenErrorEnvelope,
  readHeyGenRetryAfter,
} from '@api/services/integrations/heygen/helpers/heygen-speech';
import type { HeyGenAudioRequest } from '@api/services/integrations/heygen/heygen-speech.types';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { traced } from '@libs/tracing/traced';
import { isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';

/** One synchronous audio request, retried only when HeyGen says it may be. */
export const postHeyGenAudio = traced(
  'postHeyGenAudio',
  async ({
    body,
    caller,
    http,
    logger,
    onStatus,
    options,
    url,
  }: HeyGenAudioRequest): Promise<unknown> => {
    for (let attempt = 1; ; attempt += 1) {
      let status: number;
      let data: unknown;
      let retryAfter: number | undefined;
      try {
        const response = await firstValueFrom(
          http.post<unknown>(url, body, options),
        );
        onStatus(response.status);
        if (response.status >= 200 && response.status < 300)
          return response.data;
        status = response.status;
        data = response.data;
        retryAfter = readHeyGenRetryAfter(response.headers);
      } catch (error: unknown) {
        if (!isAxiosError(error) || !error.response) {
          logger.error(`${caller} error`, {
            errorType: error instanceof Error ? error.name : 'Unknown',
          });
          throw error;
        }
        status = error.response.status;
        onStatus(status);
        data = error.response.data;
        retryAfter = readHeyGenRetryAfter(error.response.headers);
      }
      if (
        HEYGEN_SPEECH_RETRYABLE_STATUSES.has(status) &&
        attempt < HEYGEN_SPEECH_MAX_ATTEMPTS
      ) {
        await sleep(HEYGEN_SPEECH_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
        continue;
      }
      const { code, param } = readHeyGenErrorEnvelope(data);
      logger.error(`${caller} error`, { code: code ?? null, status });
      throw mapHeyGenSpeechFailure(status, code, param, retryAfter);
    }
  },
);
