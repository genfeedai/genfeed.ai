import { sleep } from '@genfeedai/helpers/async/sleep';
import { traced } from '@libs/tracing/traced';

const VOICES_URL = 'https://api.elevenlabs.io/v2/voices';
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;
const BACKOFF_MS = 1_000;

export interface ElevenLabsCatalogVoicePage {
  hasMore: boolean;
  nextPageToken?: string;
  voices: Array<{ name?: string; previewUrl?: string; voiceId: string }>;
}

interface VoicesResponse {
  has_more?: boolean;
  next_page_token?: string | null;
  voices: Array<{
    name?: string | null;
    preview_url?: string | null;
    voice_id: string;
  }>;
}

/**
 * One page of voices, read without the ElevenLabs SDK. Requiring the SDK loads
 * about 7,000 modules at once. In the workers that stopped the event loop for
 * several seconds, and every database connection being opened timed out
 * (#14293). The scheduled catalog sync only needs this one request.
 */
export const fetchElevenLabsVoicePage = traced(
  'fetchElevenLabsVoicePage',
  async (
    apiKey: string,
    params: { nextPageToken?: string; pageSize: number; voiceType: string },
  ): Promise<ElevenLabsCatalogVoicePage> => {
    const url = new URL(VOICES_URL);
    url.searchParams.set('page_size', String(params.pageSize));
    url.searchParams.set('voice_type', params.voiceType);
    if (params.nextPageToken) {
      url.searchParams.set('next_page_token', params.nextPageToken);
    }

    for (let attempt = 1; ; attempt += 1) {
      const response = await fetch(url, {
        headers: { 'xi-api-key': apiKey },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.ok) {
        const body = (await response.json()) as VoicesResponse;
        return {
          hasMore: body.has_more ?? false,
          nextPageToken: body.next_page_token ?? undefined,
          voices: body.voices.map((voice) => ({
            name: voice.name ?? undefined,
            previewUrl: voice.preview_url ?? undefined,
            voiceId: voice.voice_id,
          })),
        };
      }

      await response.body?.cancel();
      const isRetryable = response.status === 429 || response.status >= 500;
      if (!isRetryable || attempt >= MAX_ATTEMPTS) {
        throw new Error(
          `ElevenLabs voice list failed with status ${response.status}`,
        );
      }
      await sleep(BACKOFF_MS * attempt);
    }
  },
);
