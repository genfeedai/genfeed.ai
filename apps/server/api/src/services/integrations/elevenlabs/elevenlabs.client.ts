import { ElevenLabsError } from '@api/services/integrations/elevenlabs/elevenlabs-error';
import type { ElevenLabsCharacterAlignment } from '@api/services/integrations/elevenlabs/elevenlabs-word-timings.util';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { Traced } from '@libs/tracing/traced';

const API_URL = 'https://api.elevenlabs.io';
const REQUEST_TIMEOUT_MS = 240_000;
const VOICE_CHANGER_TIMEOUT_MS = 180_000;
const MAX_ATTEMPTS = 3;
const BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;
const SPEECH_OUTPUT_FORMAT = 'mp3_44100_128';

export interface ElevenLabsVoice {
  category?: string;
  fineTuning?: { state?: Record<string, string> };
  name?: string;
  previewUrl?: string;
  safetyControl?: string;
  voiceId: string;
  voiceVerification?: { isVerified: boolean; requiresVerification: boolean };
}

export interface ElevenLabsVoicePage {
  hasMore: boolean;
  nextPageToken?: string;
  voices: ElevenLabsVoice[];
}

export interface ElevenLabsTimedSpeech {
  alignment?: ElevenLabsCharacterAlignment;
  audioBase64: string;
  normalizedAlignment?: ElevenLabsCharacterAlignment;
}

export interface ElevenLabsAudioFile {
  contentType: string;
  data: Buffer;
  filename: string;
}

interface VoiceBody {
  category?: string | null;
  fine_tuning?: { state?: Record<string, string> | null } | null;
  name?: string | null;
  preview_url?: string | null;
  safety_control?: string | null;
  voice_id: string;
  voice_verification?: {
    is_verified: boolean;
    requires_verification: boolean;
  } | null;
}

interface AlignmentBody {
  character_end_times_seconds?: number[];
  character_start_times_seconds?: number[];
  characters?: string[];
}

interface ElevenLabsRequest {
  body?: FormData | string;
  maxAttempts?: number;
  method: 'DELETE' | 'GET' | 'POST';
  path: string;
  query?: URLSearchParams;
  timeoutMs?: number;
}

function toVoice(voice: VoiceBody): ElevenLabsVoice {
  const verification = voice.voice_verification;
  return {
    category: voice.category ?? undefined,
    fineTuning: { state: voice.fine_tuning?.state ?? undefined },
    name: voice.name ?? undefined,
    previewUrl: voice.preview_url ?? undefined,
    safetyControl: voice.safety_control ?? undefined,
    voiceId: voice.voice_id,
    voiceVerification: verification
      ? {
          isVerified: verification.is_verified,
          requiresVerification: verification.requires_verification,
        }
      : undefined,
  };
}

function toAlignment(
  alignment: AlignmentBody | null | undefined,
): ElevenLabsCharacterAlignment | undefined {
  return alignment
    ? {
        characterEndTimesSeconds: alignment.character_end_times_seconds,
        characterStartTimesSeconds: alignment.character_start_times_seconds,
        characters: alignment.characters,
      }
    : undefined;
}

function toBlob(file: ElevenLabsAudioFile): Blob {
  return new Blob([new Uint8Array(file.data)], { type: file.contentType });
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function retryDelayMs(response: Response, attempt: number): number {
  const seconds = Number(response.headers.get('retry-after'));
  const delay = seconds > 0 ? seconds * 1_000 : BACKOFF_MS * 2 ** (attempt - 1);
  return Math.min(delay, MAX_BACKOFF_MS);
}

function parseBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * The ElevenLabs requests Genfeed makes, without the ElevenLabs SDK. Requiring
 * the SDK loads about 7,000 modules at once, so the first voice request after
 * each start stopped every other request for 6 to 8 seconds (#10110). The
 * workers had the same freeze (#14293).
 */
@Traced()
export class ElevenLabsClient {
  constructor(private readonly apiKey: string) {}

  async searchVoices(params: {
    nextPageToken?: string;
    pageSize: number;
    search?: string;
    voiceIds?: string[];
    voiceType: string;
  }): Promise<ElevenLabsVoicePage> {
    const query = new URLSearchParams({
      page_size: String(params.pageSize),
      voice_type: params.voiceType,
    });
    if (params.search) query.set('search', params.search);
    if (params.nextPageToken) {
      query.set('next_page_token', params.nextPageToken);
    }
    for (const voiceId of params.voiceIds ?? []) {
      query.append('voice_ids', voiceId);
    }
    const response = await this.send({
      method: 'GET',
      path: '/v2/voices',
      query,
    });
    const page = (await response.json()) as {
      has_more?: boolean;
      next_page_token?: string | null;
      voices: VoiceBody[];
    };
    return {
      hasMore: page.has_more ?? false,
      nextPageToken: page.next_page_token ?? undefined,
      voices: page.voices.map(toVoice),
    };
  }

  async getVoice(voiceId: string): Promise<ElevenLabsVoice> {
    const response = await this.send({
      method: 'GET',
      path: `/v1/voices/${encodeURIComponent(voiceId)}`,
    });
    return toVoice((await response.json()) as VoiceBody);
  }

  async deleteVoice(voiceId: string): Promise<void> {
    const response = await this.send({
      method: 'DELETE',
      path: `/v1/voices/${encodeURIComponent(voiceId)}`,
    });
    await response.body?.cancel();
  }

  async createVoice(params: {
    description?: string;
    files: ElevenLabsAudioFile[];
    name: string;
    removeBackgroundNoise?: boolean;
  }): Promise<{ voiceId: string }> {
    const body = new FormData();
    body.append('name', params.name);
    for (const file of params.files) {
      body.append('files', toBlob(file), file.filename);
    }
    if (params.removeBackgroundNoise !== undefined) {
      body.append(
        'remove_background_noise',
        String(params.removeBackgroundNoise),
      );
    }
    if (params.description) body.append('description', params.description);
    const response = await this.send({
      body,
      method: 'POST',
      path: '/v1/voices/add',
    });
    const created = (await response.json()) as { voice_id: string };
    return { voiceId: created.voice_id };
  }

  async speak(
    voiceId: string,
    speech: {
      languageCode?: string;
      modelId?: string;
      speed?: number;
      text: string;
    },
  ): Promise<ElevenLabsTimedSpeech> {
    const response = await this.send({
      body: JSON.stringify({
        language_code: speech.languageCode,
        model_id: speech.modelId,
        text: speech.text,
        voice_settings:
          speech.speed === undefined ? undefined : { speed: speech.speed },
      }),
      method: 'POST',
      path: `/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps`,
      query: new URLSearchParams({ output_format: SPEECH_OUTPUT_FORMAT }),
    });
    const spoken = (await response.json()) as {
      alignment?: AlignmentBody | null;
      audio_base64: string;
      normalized_alignment?: AlignmentBody | null;
    };
    return {
      alignment: toAlignment(spoken.alignment),
      audioBase64: spoken.audio_base64,
      normalizedAlignment: toAlignment(spoken.normalized_alignment),
    };
  }

  /** Sent once only: a lost response may already be billed. */
  async changeVoice(
    voiceId: string,
    params: { audio: ElevenLabsAudioFile; modelId: string },
  ): Promise<Buffer> {
    const body = new FormData();
    body.append('audio', toBlob(params.audio), params.audio.filename);
    body.append('model_id', params.modelId);
    const response = await this.send({
      body,
      maxAttempts: 1,
      method: 'POST',
      path: `/v1/voice-changer/${encodeURIComponent(voiceId)}`,
      query: new URLSearchParams({ output_format: SPEECH_OUTPUT_FORMAT }),
      timeoutMs: VOICE_CHANGER_TIMEOUT_MS,
    });
    return Buffer.from(await response.arrayBuffer());
  }

  private async send(request: ElevenLabsRequest): Promise<Response> {
    const url = new URL(request.path, API_URL);
    url.search = request.query?.toString() ?? '';
    for (let attempt = 1; ; attempt += 1) {
      const response = await fetch(url, {
        body: request.body,
        headers: {
          'xi-api-key': this.apiKey,
          ...(typeof request.body === 'string'
            ? { 'content-type': 'application/json' }
            : {}),
        },
        method: request.method,
        signal: AbortSignal.timeout(request.timeoutMs ?? REQUEST_TIMEOUT_MS),
      });
      if (response.ok) return response;

      if (
        !isRetryableStatus(response.status) ||
        attempt >= (request.maxAttempts ?? MAX_ATTEMPTS)
      ) {
        throw new ElevenLabsError({
          body: parseBody(await response.text()),
          message: `ElevenLabs refused ${request.method} ${request.path}`,
          statusCode: response.status,
        });
      }
      await response.body?.cancel();
      await sleep(retryDelayMs(response, attempt));
    }
  }
}
