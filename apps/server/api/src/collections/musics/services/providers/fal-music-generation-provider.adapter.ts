import { randomUUID } from 'node:crypto';
import {
  getFalEndpointFromModelKey,
  isFalDestination,
} from '@api/collections/models/utils/model-key.util';
import type {
  MusicGenerationPreflightRequest,
  MusicGenerationProviderAdapter,
  MusicGenerationProviderRequest,
  MusicGenerationProviderResult,
} from '@api/collections/musics/services/music-generation.types';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { ModelProvider } from '@genfeedai/contracts';
import {
  MODEL_KEYS,
  normalizeMusicSettings,
} from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

/**
 * `maxLength` of `prompt` in fal's OpenAPI schema for each endpoint, read
 * 2026-12-27. Lyrics and the instrumental hint travel inside that same prompt.
 * @see https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=fal-ai/lyria3/pro
 */
const FAL_PROMPT_MAX_LENGTH: Readonly<Record<string, number>> = {
  [MODEL_KEYS.FAL_ELEVENLABS_MUSIC]: 4100,
  [MODEL_KEYS.FAL_LYRIA3_PRO]: 5000,
};

function isElevenMusic(endpoint: string): boolean {
  return endpoint.includes('elevenlabs');
}

interface FalMusicResponseData extends Record<string, unknown> {
  audio?: { url?: string };
  audio_file?: { url?: string };
  output?: { url?: string };
  url?: string;
}

/**
 * fal.ai-hosted music providers (Eleven Music, Lyria 3 Pro). Unlike
 * Replicate, `FalService.run` blocks until the generation finishes and
 * returns the final audio URL directly — there is no separate webhook to
 * finalize the ingredient later, so this adapter reports `outputUrl` back
 * to the caller for immediate finalization.
 */
@Traced()
@Injectable()
export class FalMusicGenerationProviderAdapter
  implements MusicGenerationProviderAdapter
{
  readonly provider = 'fal' as const;

  constructor(private readonly falService: FalService) {}

  supports(model: string, provider?: ModelProvider | string): boolean {
    return isFalDestination(model, provider);
  }

  maxPromptLength({
    instrumental,
    lyrics,
    modelEndpoint,
  }: Omit<MusicGenerationPreflightRequest, 'prompt'>): number | undefined {
    const endpoint = getFalEndpointFromModelKey(modelEndpoint);
    const limit = FAL_PROMPT_MAX_LENGTH[endpoint];
    return limit === undefined
      ? undefined
      : limit - this.buildPrompt(endpoint, '', instrumental, lyrics).length;
  }

  assertSupported(request: MusicGenerationPreflightRequest): void {
    const maxLength = this.maxPromptLength(request);
    if (maxLength !== undefined && request.prompt.length > maxLength) {
      throw new BadRequestException({
        detail: `This music model accepts prompts up to ${Math.max(maxLength, 0)} characters for this request (style included, lyrics counted separately); this one has ${request.prompt.length}.`,
        title: 'Prompt too long',
      });
    }
  }

  async generate(
    request: MusicGenerationProviderRequest,
  ): Promise<MusicGenerationProviderResult> {
    const endpoint = getFalEndpointFromModelKey(request.modelEndpoint);
    const input = request.preparedInput ?? this.prepareInput(request);

    const data = (await this.falService.run(
      endpoint,
      input,
      request.apiKeyOverride,
    )) as FalMusicResponseData | undefined;
    const audioUrl =
      data?.audio?.url ??
      data?.audio_file?.url ??
      data?.output?.url ??
      data?.url;

    if (!audioUrl) {
      throw new Error(
        `fal.ai returned no audio for model ${endpoint}: ${JSON.stringify(data).substring(0, 200)}`,
      );
    }

    return { externalId: randomUUID(), outputUrl: audioUrl };
  }

  prepareInput(
    request: MusicGenerationProviderRequest,
  ): Record<string, unknown> {
    const endpoint = getFalEndpointFromModelKey(request.modelEndpoint);
    const normalized = normalizeMusicSettings(request.model, {
      ...request.createMusicDto,
      duration: request.duration,
    });
    return this.buildInput(
      endpoint,
      {
        ...request,
        createMusicDto: { ...request.createMusicDto, ...normalized },
      },
      normalized.duration,
    );
  }

  /**
   * fal publishes a distinct schema per music model. Eleven Music accepts
   * `music_length_ms` + `force_instrumental` alongside `prompt`. Lyria 3
   * Pro's schema is only `{ prompt, image_url }` — it has no duration,
   * seed, instrumental, or lyrics parameter, so all of those are folded
   * into the prompt text instead of sent as (silently-dropped) fields.
   * @see https://fal.ai/models/fal-ai/elevenlabs/music/api
   * @see https://fal.ai/models/fal-ai/lyria3/pro/api
   */
  private buildInput(
    endpoint: string,
    request: MusicGenerationProviderRequest,
    duration: number | undefined,
  ): Record<string, unknown> {
    const { instrumental, lyrics } = request.createMusicDto;
    const prompt = this.buildPrompt(
      endpoint,
      request.prompt,
      instrumental === true,
      lyrics,
    );

    if (isElevenMusic(endpoint)) {
      return {
        force_instrumental: instrumental,
        music_length_ms: duration === undefined ? undefined : duration * 1000,
        prompt,
      };
    }

    return { prompt };
  }

  private buildPrompt(
    endpoint: string,
    text: string,
    instrumental: boolean,
    lyrics: string | undefined,
  ): string {
    const prompt = this.buildPromptWithLyrics(
      text,
      instrumental ? undefined : lyrics,
    );
    return isElevenMusic(endpoint)
      ? prompt
      : this.withLyriaInstrumentalHint(prompt, instrumental);
  }

  /**
   * Lyria 3 Pro has no dedicated instrumental toggle, so an instrumental
   * request is expressed as a prompt directive instead of a parameter.
   */
  private withLyriaInstrumentalHint(
    prompt: string,
    instrumental: boolean,
  ): string {
    return instrumental
      ? `${prompt} (instrumental, no vocals or lyrics)`
      : prompt;
  }

  private buildPromptWithLyrics(prompt: string, lyrics?: string): string {
    const trimmedLyrics = lyrics?.trim();
    return trimmedLyrics ? `${prompt}\n\nLyrics:\n${trimmedLyrics}` : prompt;
  }
}
