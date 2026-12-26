import { randomUUID } from 'node:crypto';
import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import {
  type TranscriptSegment,
  toTranscriptSegment,
} from '@api/services/whisper/transcript-segment.util';
import { FileInputType } from '@genfeedai/contracts';
import { MAX_FILE_SIZE } from '@genfeedai/contracts/constants';
import type { SpeechWord } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  type IngredientMediaSource,
  resolveIngredientMediaUrl,
} from '@libs/media/media-url.util';
import { downloadBounded } from '@libs/security/bounded-download';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable } from '@nestjs/common';

type UploadedAudioFile = {
  buffer: Buffer;
  originalname?: string;
};

type AudioConversionResult = {
  error?: string;
  s3Key?: string;
  success?: boolean;
};

/** How the files service reads a video: by storage key, else by URL. */
type VideoConversionInput = { s3Key: string } | { inputPath: string };

const MEDIA_DOWNLOAD_TIMEOUT_MS = 60_000;

@Traced()
@Injectable()
export class WhisperService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly fileQueueService: FileQueueService,
    private readonly replicateService: ReplicateService,
    private readonly mediaUrlService: MediaUrlService,
    private readonly mediaIssuer: AuthorizedMediaUrlService,
  ) {}

  private async downloadMedia(input: string): Promise<Buffer> {
    const destination = new URL(input);
    const configuredOrigin =
      URL.parse(this.configService.cdnUrl)?.origin === destination.origin;
    const { data } = await downloadBounded(input, {
      createError: (reason, response) =>
        new Error(
          reason === 'too-large'
            ? 'Media download exceeds the size limit'
            : `Media download is unavailable (HTTP ${response?.status ?? 'unknown'})`,
        ),
      deadlineMs: MEDIA_DOWNLOAD_TIMEOUT_MS,
      destination: configuredOrigin
        ? { allowedOrigins: [destination.origin], allowPrivateNetwork: true }
        : { allowPrivateNetwork: false },
      maxBytes: MAX_FILE_SIZE,
      timeoutError: new Error('Media download timeout'),
    });
    return data;
  }

  /**
   * The files service runs on its own disk, so it gets a storage key or a URL
   * it can fetch, never a path on this host.
   */
  private async resolveVideoInput(
    id: string,
    source?: IngredientMediaSource,
    organizationId?: string,
  ): Promise<VideoConversionInput> {
    if (this.configService.isAuthorizedMediaDeliveryEnabled) {
      if (!organizationId) {
        throw new Error('Caption media requires an organization-bound source');
      }
      const inputPath = (
        await this.mediaIssuer.issueServerPublish(organizationId, [id])
      ).get(id);
      if (!inputPath) throw new Error('Caption media is unavailable');
      return { inputPath };
    }

    if (source?.s3Key && !URL.canParse(source.s3Key)) {
      return { s3Key: source.s3Key };
    }

    const resolvedUrl = source
      ? resolveIngredientMediaUrl(source, this.configService.cdnUrl)
      : undefined;
    return {
      inputPath: resolvedUrl
        ? this.mediaUrlService.buildUrlFromAbsolute(resolvedUrl)
        : `${this.configService.ingredientsEndpoint}/videos/${id}`,
    };
  }

  private async extractAudio(input: VideoConversionInput): Promise<Buffer> {
    const job = await this.fileQueueService.processVideo({
      ingredientId: `whisper-${randomUUID()}`,
      organizationId: 'system',
      params: {
        audioBitrate: '128k',
        audioCodec: 'libmp3lame',
        format: 'mp3',
        ...input,
      },
      type: 'video-to-audio',
      userId: 'system',
    });

    const result = (await this.fileQueueService.waitForJob(
      job.jobId,
      60000,
    )) as AudioConversionResult;

    if (!result.success) {
      throw new Error(`Video-to-audio conversion failed: ${result.error}`);
    }
    if (!result.s3Key) {
      throw new Error('Video-to-audio conversion returned no file');
    }

    return this.downloadMedia(this.mediaUrlService.buildUrl(result.s3Key));
  }

  private formatSegmentsToSrt(
    segments: Array<{ start: number; end: number; text: string }>,
  ): string {
    return segments
      .map((segment, index) => {
        const startTime = this.formatSrtTimestamp(segment.start);
        const endTime = this.formatSrtTimestamp(segment.end);
        return `${index + 1}\n${startTime} --> ${endTime}\n${segment.text.trim()}`;
      })
      .join('\n\n');
  }

  private formatSrtTimestamp(seconds: number): string {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    const millis = Math.round((seconds % 1) * 1000);

    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
  }

  private formatTranscriptionToSrt(result: {
    duration: number;
    segments?: Array<{ start: number; end: number; text: string }>;
    text: string;
  }): string {
    if (result.segments && result.segments.length > 0) {
      return this.formatSegmentsToSrt(result.segments);
    }

    return `1\n00:00:00,000 --> 00:00:${String(
      Math.max(Math.ceil(result.duration), 1),
    ).padStart(2, '0')},000\n${result.text}`;
  }

  public async generateCaptions(
    id: string,
    source?: IngredientMediaSource,
    organizationId?: string,
  ): Promise<string> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(
      `${url} Starting caption generation for ingredient: ${id}`,
    );

    const input = await this.resolveVideoInput(id, source, organizationId);

    try {
      const result = await this.replicateService.transcribeAudio({
        audio: {
          data: await this.extractAudio(input),
          filename: `${id}.mp3`,
          type: FileInputType.BUFFER,
        },
      });

      const srt = this.formatTranscriptionToSrt(result);

      this.loggerService.log(
        `${url} success - Caption generated for ingredient: ${id}`,
      );

      return srt;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      if (error instanceof Error) {
        throw new Error(`Caption generation failed: ${error.message}`);
      }
      throw error;
    }
  }

  /** Every word a stored video says, timed from the start of the video. */
  public async transcribeVideoWords(
    id: string,
    source: IngredientMediaSource,
    organizationId: string,
  ): Promise<SpeechWord[]> {
    const input = await this.resolveVideoInput(id, source, organizationId);
    return this.replicateService.transcribeWords({
      data: await this.extractAudio(input),
      filename: `${id}.mp3`,
    });
  }

  public async transcribeAudio(file: UploadedAudioFile): Promise<string> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const result = await this.replicateService.transcribeAudio({
        audio: {
          data: file.buffer,
          filename: file.originalname || 'audio.mp3',
          type: FileInputType.BUFFER,
        },
      });

      this.loggerService.log(`${url} success`);

      return result.text;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  public async transcribeUrl(
    audioUrl: string,
    language = 'en',
  ): Promise<{
    text: string;
    srt: string;
    language: string;
    duration: number;
    segments: TranscriptSegment[];
  }> {
    const methodName = `${this.constructorName}.transcribeUrl`;
    this.loggerService.log(`${methodName} Transcribing from URL`);

    try {
      const audioBuffer = await this.downloadMedia(audioUrl);
      const filename = audioUrl.split('/').pop() || 'audio.mp3';

      const result = await this.replicateService.transcribeAudio({
        audio: {
          data: audioBuffer,
          filename,
          type: FileInputType.BUFFER,
        },
        language,
      });

      const segments = (result.segments ?? []).map(toTranscriptSegment);
      const srt = this.formatTranscriptionToSrt(result);

      this.loggerService.log(
        `${methodName} success - ${segments.length} segments, ${result.duration}s`,
      );

      return {
        duration: result.duration,
        language: result.language || language,
        segments,
        srt,
        text: result.text,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${methodName} failed`, error);
      throw error;
    }
  }
}
