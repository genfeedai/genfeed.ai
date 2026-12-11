import fs from 'node:fs';
import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { ApiKeyHelperService } from '@api/services/api-key/api-key-helper.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  type ElevenLabsVoiceEligibility,
  elevenLabsVoiceEligibility,
} from '@api/services/integrations/elevenlabs/elevenlabs-voice-availability.util';
import {
  type ElevenLabsCharacterAlignment,
  type SpeechWordTiming,
  speechWordTimings,
} from '@api/services/integrations/elevenlabs/elevenlabs-word-timings.util';
import type { ElevenLabs, ElevenLabsClient } from '@elevenlabs/elevenlabs-js';
import { ApiKeyCategory, FileInputType } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { BadRequestException, Injectable } from '@nestjs/common';

const TWO_LETTER_CODE_PATTERN = /^[a-z]{2}$/;

export type ElevenLabsSpeechOptions = {
  languageCode?: string;
  /** Catalog-selected model id; the platform `elevenlabsModel` setting otherwise. */
  modelId?: string;
  speed?: number;
};

type ElevenLabsVoice = ElevenLabs.Voice;

export interface ElevenLabsAccountCatalogVoice
  extends ElevenLabsVoiceEligibility {
  voiceId: string;
  name: string;
  category: string | null;
  preview: string | null;
}

const ACCOUNT_VOICE_PAGE_SIZE_MAX = 100;
const MAX_CATALOG_PAGES = 20;
const PUBLIC_CATALOG_VOICE_TYPES = ['default', 'community'] as const;

function toAccountCatalogVoice(
  voice: ElevenLabsVoice,
): ElevenLabsAccountCatalogVoice {
  return {
    ...elevenLabsVoiceEligibility(voice),
    category: voice.category ?? null,
    name: voice.name ?? 'Untitled Voice',
    preview: voice.previewUrl ?? null,
    voiceId: voice.voiceId,
  };
}

type ElevenLabsAudioWithTimestampsResponse = {
  alignment?: ElevenLabsCharacterAlignment | null;
  audioBase64: string;
  normalizedAlignment?: ElevenLabsCharacterAlignment | null;
};

type ForcedAlignmentWord = {
  end: number;
  start: number;
  text: string;
};

@Traced()
@Injectable()
export class ElevenLabsService {
  private readonly constructorName: string = String(this.constructor.name);
  private client: ElevenLabsClient | null = null;

  constructor(
    private readonly platformSettingsService: PlatformSettingsService,
    private readonly loggerService: LoggerService,
    private readonly apiKeyHelperService: ApiKeyHelperService,
    private readonly filesClientService: FilesClientService,
  ) {}

  /**
   * The client for speech, cloning and alignment: always the caller's own
   * ElevenLabs key. Only the shared voice catalog reads use the platform key.
   */
  private async getCustomerClient(apiKey?: string): Promise<ElevenLabsClient> {
    if (!apiKey) {
      throw new BadRequestException(
        'Connect your ElevenLabs account in Settings → Integrations to use ElevenLabs voices.',
      );
    }
    return this.createClient(apiKey);
  }

  private async getClient(apiKeyOverride?: string): Promise<ElevenLabsClient> {
    if (apiKeyOverride) {
      return this.createClient(apiKeyOverride);
    }
    if (!this.client) {
      const apiKey = this.apiKeyHelperService.getApiKey(
        ApiKeyCategory.ELEVENLABS,
      );
      this.client = await this.createClient(apiKey);
    }
    return this.client;
  }

  /**
   * The SDK builds its whole serialization schema tree when it is required
   * (about 55 MB of heap), so it loads on the first voice call instead of at
   * startup.
   */
  private async createClient(apiKey: string): Promise<ElevenLabsClient> {
    const { ElevenLabsClient: Client } = await import(
      '@elevenlabs/elevenlabs-js'
    );
    return new Client({ apiKey });
  }

  /**
   * The shared reference catalog: ElevenLabs default and Voice Library voices
   * reachable through the platform key. Personal and workspace voices of the
   * platform account are private and never enter the shared catalog.
   */
  public async getVoices(): Promise<
    Array<{ voiceId: string; name: string; preview?: string }>
  > {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      this.loggerService.log(`${url} started`);

      const client = await this.getClient();
      const voices: ElevenLabsVoice[] = [];
      for (const voiceType of PUBLIC_CATALOG_VOICE_TYPES) {
        let nextPageToken: string | undefined;
        let hasMore = false;
        for (let page = 0; page < MAX_CATALOG_PAGES; page++) {
          const response = await client.voices.search({
            pageSize: ACCOUNT_VOICE_PAGE_SIZE_MAX,
            voiceType,
            ...(nextPageToken ? { nextPageToken } : {}),
          });
          voices.push(...response.voices);
          hasMore = Boolean(response.hasMore && response.nextPageToken);
          if (!hasMore) break;
          nextPageToken = response.nextPageToken;
        }
        if (hasMore) {
          this.loggerService.warn(`${url} catalog page cap reached`, {
            maxVoices: MAX_CATALOG_PAGES * ACCOUNT_VOICE_PAGE_SIZE_MAX,
            voiceType,
          });
        }
      }

      const seen = new Set<string>();
      return voices
        .filter((voice) => {
          if (seen.has(voice.voiceId)) return false;
          seen.add(voice.voiceId);
          return true;
        })
        .map((voice) => ({
          name: voice.name ?? 'Untitled Voice',
          preview: voice.previewUrl ?? undefined,
          voiceId: voice.voiceId,
        }));
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * One page of the voices a connected account can use (personal, workspace,
   * cloned and saved Voice Library voices). The caller supplies the account's
   * key; there is no platform fallback.
   */
  public async searchAccountVoices(
    apiKey: string,
    params: { search?: string; nextPageToken?: string; pageSize?: number },
  ): Promise<{
    voices: ElevenLabsAccountCatalogVoice[];
    hasMore: boolean;
    nextPageToken: string | null;
  }> {
    const client = await this.getClient(apiKey);
    const response = await client.voices.search({
      pageSize: Math.min(
        Math.max(params.pageSize ?? 30, 1),
        ACCOUNT_VOICE_PAGE_SIZE_MAX,
      ),
      voiceType: 'non-default',
      ...(params.search ? { search: params.search } : {}),
      ...(params.nextPageToken ? { nextPageToken: params.nextPageToken } : {}),
    });

    return {
      hasMore: Boolean(response.hasMore && response.nextPageToken),
      nextPageToken: response.hasMore ? (response.nextPageToken ?? null) : null,
      voices: response.voices.map(toAccountCatalogVoice),
    };
  }

  /**
   * Whether the platform key reaches this voice as a default or Voice Library
   * voice — the shared-catalog eligibility, for voices not yet synced.
   */
  public async isPublicCatalogVoice(voiceId: string): Promise<boolean> {
    const client = await this.getClient();
    for (const voiceType of PUBLIC_CATALOG_VOICE_TYPES) {
      const response = await client.voices.search({
        pageSize: 1,
        voiceIds: [voiceId],
        voiceType,
      });
      if (response.voices.some((voice) => voice.voiceId === voiceId)) {
        return true;
      }
    }
    return false;
  }

  /** Reads one voice through the given account key; 404 when inaccessible. */
  public async getAccountVoice(
    apiKey: string,
    voiceId: string,
  ): Promise<ElevenLabsAccountCatalogVoice> {
    const client = await this.getClient(apiKey);
    return toAccountCatalogVoice(await client.voices.get(voiceId));
  }

  public async getSpeechModelId(): Promise<string> {
    return String(
      (await this.platformSettingsService.getFeatureSettings())
        .elevenlabsModel ?? '',
    );
  }

  public async textToSpeech(
    voiceId: string,
    text: string,
    _organizationId?: string,
    _userId?: string,
    apiKeyOverride?: string,
    options?: ElevenLabsSpeechOptions,
  ): Promise<ElevenLabsAudioWithTimestampsResponse> {
    const client = await this.getCustomerClient(apiKeyOverride);
    return (await client.textToSpeech.convertWithTimestamps(voiceId, {
      modelId: await this.speechModelId(options),
      outputFormat: 'mp3_44100_128',
      text,
      ...this.speechOptions(options),
    })) as ElevenLabsAudioWithTimestampsResponse;
  }

  /**
   * Generate audio with ElevenLabs TTS and upload to CDN
   * Returns the CDN URL and duration of the generated audio
   */
  public async generateAndUploadAudio(
    voiceId: string,
    text: string,
    ingredientId: string,
    _organizationId?: string,
    _userId?: string,
    apiKeyOverride?: string,
    options?: ElevenLabsSpeechOptions,
  ): Promise<{
    audioUrl: string;
    duration: number;
    uploadResult: Record<string, unknown>;
    /** Per-word timing of the text as sent; absent when the provider gave none. */
    wordTimings?: SpeechWordTiming[];
  }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      this.loggerService.log(`${url} started`, {
        modelId: options?.modelId,
        textLength: text.length,
        voiceId,
      });

      // Generate audio with ElevenLabs
      const client = await this.getCustomerClient(apiKeyOverride);
      const audioResponse = (await client.textToSpeech.convertWithTimestamps(
        voiceId,
        {
          modelId: await this.speechModelId(options),
          outputFormat: 'mp3_44100_128',
          text,
          ...this.speechOptions(options),
        },
      )) as ElevenLabsAudioWithTimestampsResponse;

      const audioBuffer = Buffer.from(audioResponse.audioBase64, 'base64');

      // Calculate duration from alignment timestamps when available.
      let duration = 0;
      const alignment =
        audioResponse.normalizedAlignment ?? audioResponse.alignment;
      const characterEndTimes = alignment?.characterEndTimesSeconds;
      if (characterEndTimes && characterEndTimes.length > 0) {
        duration = characterEndTimes[characterEndTimes.length - 1] ?? 0;
      }

      // Upload to S3/CDN
      const uploadResult = await this.filesClientService.uploadToS3(
        ingredientId,
        'musics',
        {
          contentType: 'audio/mpeg',
          data: audioBuffer,
          type: FileInputType.BUFFER,
        },
      );

      // Use duration from upload result if available, otherwise use calculated duration
      const finalDuration = uploadResult.duration || duration;

      const audioUrl = uploadResult.publicUrl;
      if (!audioUrl) {
        throw new Error('Failed to get public URL after upload');
      }

      this.loggerService.log(`${url} completed`, {
        audioUrl,
        duration: finalDuration,
      });

      // The alignment of the text as sent, not the normalised one that
      // spells numbers out, so its words match the words we submitted.
      const wordTimings = speechWordTimings(audioResponse.alignment);
      return {
        audioUrl,
        duration: finalDuration,
        uploadResult: uploadResult as Record<string, unknown>,
        ...(wordTimings ? { wordTimings } : {}),
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  private async speechModelId(
    options?: ElevenLabsSpeechOptions,
  ): Promise<string | undefined> {
    if (options?.modelId) return options.modelId;
    return (
      (await this.platformSettingsService.getFeatureSettings())
        .elevenlabsModel ?? undefined
    );
  }

  private speechOptions(options?: ElevenLabsSpeechOptions) {
    if (
      options?.languageCode &&
      !TWO_LETTER_CODE_PATTERN.test(options.languageCode)
    ) {
      throw new Error('Speech language must be an ISO 639-1 code');
    }
    if (
      options?.speed !== undefined &&
      (!Number.isFinite(options.speed) ||
        options.speed < 0.7 ||
        options.speed > 1.2)
    ) {
      throw new Error('Speech speed must be between 0.7 and 1.2');
    }
    return {
      ...(options?.languageCode ? { languageCode: options.languageCode } : {}),
      ...(options?.speed !== undefined
        ? { voiceSettings: { speed: options.speed } }
        : {}),
    };
  }

  public async cloneVoice(
    name: string,
    files: Buffer[],
    options?: { description?: string; removeBackgroundNoise?: boolean },
    apiKeyOverride?: string,
  ): Promise<{ voiceId: string; name: string }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      this.loggerService.log(`${url} started`, { name });

      const client = await this.getCustomerClient(apiKeyOverride);
      const response = await client.voices.ivc.create({
        files: files.map((file, index) => ({
          contentLength: file.length,
          contentType: 'audio/mpeg',
          data: file,
          filename: `voice-sample-${index + 1}.mp3`,
        })),
        name,
        ...(options?.description && { description: options.description }),
        ...(options?.removeBackgroundNoise !== undefined && {
          removeBackgroundNoise: options.removeBackgroundNoise,
        }),
      });

      this.loggerService.log(`${url} completed`, {
        name,
        voiceId: response.voiceId,
      });

      return {
        name,
        voiceId: response.voiceId,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  public async deleteVoice(
    voiceId: string,
    apiKeyOverride?: string,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      this.loggerService.log(`${url} started`, { voiceId });

      const client = await this.getCustomerClient(apiKeyOverride);
      await client.voices.delete(voiceId);

      this.loggerService.log(`${url} completed`, { voiceId });
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  private toSrtTimestamp(seconds: number): string {
    const date = new Date(Math.floor(seconds * 1000));
    const milliseconds = Math.floor((seconds % 1) * 1000)
      .toString()
      .padStart(3, '0');
    return `${date.toISOString().substring(11, 19)},${milliseconds}`;
  }

  private convertToSrt(words: ForcedAlignmentWord[]): string {
    const lines = words.map((word, index: number) => {
      const start = this.toSrtTimestamp(word.start);
      const end = this.toSrtTimestamp(word.end);
      return `${index + 1}\n${start} --> ${end}\n${word.text}\n`;
    });

    return lines.join('\n');
  }

  public async forcedAlignment(
    filePath: string,
    text: string,
    _organizationId?: string,
    _userId?: string,
    apiKeyOverride?: string,
  ): Promise<string> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    try {
      this.loggerService.log(`${url} started`);
      const client = await this.getCustomerClient(apiKeyOverride);
      const response = await client.forcedAlignment.create({
        file: fs.createReadStream(filePath),
        text,
      });

      const srtContent = this.convertToSrt(
        response.words as ForcedAlignmentWord[],
      );
      this.loggerService.log(`${url} completed`);
      return srtContent;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }
}
