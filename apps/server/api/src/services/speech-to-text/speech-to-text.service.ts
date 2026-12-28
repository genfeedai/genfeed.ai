import { createHash } from 'node:crypto';
import { WorkChargeService } from '@api/collections/credits/services/work-charge.service';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { CacheService } from '@api/services/cache/cache.service';
import { FilesSpeechLengthService } from '@api/services/files-microservice/client/files-speech-length.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { ActivitySource, FileInputType } from '@genfeedai/contracts';
import {
  isSpeechToTextTooLong,
  SPEECH_TO_TEXT_MAX_BYTES,
  SPEECH_TO_TEXT_TOO_LONG_MESSAGE,
  SPEECH_TO_TEXT_UNREADABLE_MESSAGE,
  speechToTextCredits,
} from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { downloadBounded } from '@libs/security/bounded-download';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const WORKLOAD_TYPE = 'speech-to-text';
/** How long a repeated request gets the same transcript back. */
const REPEAT_TTL_SECONDS = 24 * 60 * 60;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const DOWNLOAD_FAILED_MESSAGE =
  'We could not download this audio. Check that the link is public. Nothing was charged.';

export interface SpeechAudio {
  data: Buffer;
  filename: string;
}

interface SpeechToTextOptions {
  brandId?: string | null;
  description: string;
  language?: string;
  organizationId: string;
  prompt?: string;
  userId: string;
}

interface SpeechTranscript {
  confidence?: number;
  duration: number;
  language: string;
  text: string;
}

export interface ChargedSpeechTranscript extends SpeechTranscript {
  /** Credits taken by this request: 0 when it repeats one already paid for. */
  creditsUsed: number;
}

/** Speech-to-text at one price, whichever way it is asked for. */
@Traced()
@Injectable()
export class SpeechToTextService {
  constructor(
    private readonly speechLength: FilesSpeechLengthService,
    private readonly replicate: ReplicateService,
    private readonly workCharge: WorkChargeService,
    private readonly cache: CacheService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Measures the audio itself and prices it. Refuses audio that is too long or
   * whose length cannot be read.
   */
  async quote(audio: SpeechAudio): Promise<{
    credits: number;
    seconds: number;
  }> {
    const seconds = await this.speechLength.measureSeconds(
      audio.data,
      audio.filename,
    );
    if (!seconds || !Number.isFinite(seconds) || seconds < 0) {
      throw new BusinessLogicException(
        SPEECH_TO_TEXT_UNREADABLE_MESSAGE,
        undefined,
        'SPEECH_LENGTH_UNREADABLE',
      );
    }
    if (isSpeechToTextTooLong(seconds)) {
      throw new BusinessLogicException(
        SPEECH_TO_TEXT_TOO_LONG_MESSAGE,
        undefined,
        'SPEECH_TOO_LONG',
      );
    }
    return { credits: speechToTextCredits(seconds), seconds };
  }

  /**
   * Holds the price before the provider is called and charges it once the
   * transcript exists. The same audio with the same options is one request:
   * sending it again returns the first transcript and charges nothing.
   */
  async transcribe(
    audio: SpeechAudio,
    { language, prompt, ...actor }: SpeechToTextOptions,
  ): Promise<ChargedSpeechTranscript> {
    const workloadId = createHash('sha256')
      .update(
        JSON.stringify([
          actor.organizationId,
          language ?? 'auto',
          prompt ?? '',
        ]),
      )
      .update(audio.data)
      .digest('hex');
    const cacheKey = `${WORKLOAD_TYPE}:${workloadId}`;
    const finished = await this.cache.get<SpeechTranscript>(cacheKey);
    if (finished) return { ...finished, creditsUsed: 0 };

    const { credits, seconds } = await this.quote(audio);
    const { chargedCredits, result } = await this.workCharge.runCharged(
      {
        ...actor,
        credits,
        source: ActivitySource.SCRIPT,
        workloadId,
        workloadType: WORKLOAD_TYPE,
      },
      async (): Promise<SpeechTranscript> => {
        const transcript = await this.replicate.transcribeAudio({
          audio: { ...audio, type: FileInputType.BUFFER },
          language: language || 'auto',
          prompt: prompt || undefined,
        });
        return {
          confidence: transcript.confidence,
          duration: seconds,
          language: transcript.language,
          text: transcript.text,
        };
      },
    );
    await this.cache.set(cacheKey, result, { ttl: REPEAT_TTL_SECONDS });
    this.logger.log('Speech transcribed', {
      creditsUsed: chargedCredits,
      organizationId: actor.organizationId,
      seconds,
    });
    return { ...result, creditsUsed: chargedCredits };
  }

  /** The same for audio behind a public link, which is downloaded here first. */
  async transcribeUrl(
    url: string,
    options: SpeechToTextOptions,
  ): Promise<ChargedSpeechTranscript> {
    return this.transcribe(await this.download(url), options);
  }

  private async download(url: string): Promise<SpeechAudio> {
    try {
      const { data } = await downloadBounded(url, {
        createError: (reason) =>
          new BusinessLogicException(
            reason === 'too-large'
              ? `This audio is larger than ${SPEECH_TO_TEXT_MAX_BYTES / 1024 / 1024} MB. Use a smaller file. Nothing was charged.`
              : DOWNLOAD_FAILED_MESSAGE,
          ),
        deadlineMs: DOWNLOAD_TIMEOUT_MS,
        destination: { allowPrivateNetwork: false },
        maxBytes: SPEECH_TO_TEXT_MAX_BYTES,
        timeoutError: new BusinessLogicException(DOWNLOAD_FAILED_MESSAGE),
      });
      return {
        data,
        filename: new URL(url).pathname.split('/').pop() || 'audio.mp3',
      };
    } catch (error: unknown) {
      if (error instanceof BusinessLogicException) throw error;
      this.logger.warn('Speech audio download failed', { error });
      throw new BusinessLogicException(DOWNLOAD_FAILED_MESSAGE);
    }
  }
}
