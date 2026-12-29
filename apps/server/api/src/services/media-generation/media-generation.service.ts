import { resolveImageGenerationProvider } from '@api/collections/images/services/image-generation-provider.util';
import { extractReplicateOutputUrls } from '@api/collections/images/services/providers/replicate-image-generation.helpers';
import { ReplicateImageGenerationProviderAdapter } from '@api/collections/images/services/providers/replicate-image-generation-provider.adapter';
import { waitForReplicatePrediction } from '@api/collections/images/services/providers/replicate-prediction-waiter.util';
import { ProviderGenerationFailedError } from '@api/collections/ingredients/errors/provider-generation-failed.error';
import { ReplicateVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/replicate-video-generation-provider.adapter';
import { generateSong } from '@api/collections/workflows/utils/story-audio';
import { ApiKeyHelperService } from '@api/services/api-key/api-key-helper.service';
import { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { parseFalRequestRef } from '@api/services/integrations/fal/services/fal-request-ref';
import {
  isReplicateQuotaError,
  ReplicateProviderError,
  toReplicateProviderError,
} from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { falBackupRequest } from '@api/services/media-generation/fal-backup';
import type {
  MediaGenerationJob,
  MediaJobLimits,
  SpeechGenerationRequest,
} from '@api/services/media-generation/media-generation.types';
import { createConcurrencyLimit } from '@api/shared/utils/create-concurrency-limit.util';
import { ApiKeyCategory, ModelCategory } from '@genfeedai/contracts';
import { MODEL_OUTPUT_CAPABILITIES } from '@genfeedai/contracts/constants';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { LoggerService } from '@libs/logger/logger.service';
import { downloadBounded } from '@libs/security/bounded-download';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const MEGABYTE = 1024 * 1024;
const IMAGE_LIMITS: MediaJobLimits = {
  downloadDeadlineMs: 60_000,
  maxBytes: 25 * MEGABYTE,
  waitMs: 5 * 60_000,
};
const VIDEO_LIMITS: MediaJobLimits = {
  downloadDeadlineMs: 180_000,
  maxBytes: 150 * MEGABYTE,
  waitMs: 25 * 60_000,
};
/** Outputs of one request a batch model may run at the same time. */
const MAX_PARALLEL_BATCH_OUTPUTS = 3;
/**
 * Replicate answers 429 to an account with a low balance after one request
 * (see `replicate-provider.error.ts`). A throttled call waits and goes again,
 * up to this many times.
 */
const MAX_THROTTLE_WAITS = 10;

/**
 * Generates media from a model and its input, and nothing else. It knows no
 * organization, user or credit balance: the caller has already settled who
 * pays. Signed-in generation reserves credits before it reaches the same
 * provider adapters; a guest event order is paid at checkout.
 *
 * `ProviderGenerationFailedError` means the provider ended the job without an
 * output, so a retry must submit a new one. After any other error the job may
 * still finish or already has: retry with its id in `resumeExternalId`, or the
 * same output is paid for twice.
 *
 * Server-internal. Never expose it from a controller.
 */
@Traced()
@Injectable()
export class MediaGenerationService {
  /** How long a throttled call waits before it goes again; specs shorten it. */
  static throttleWaitMs = 15_000;
  /** How often a job at fal is asked for its output; specs shorten it. */
  static falPollMs = 2_000;

  private readonly imageLanes = new Map<
    string,
    ReturnType<typeof createConcurrencyLimit>
  >();

  constructor(
    private readonly images: ReplicateImageGenerationProviderAdapter,
    private readonly videos: ReplicateVideoGenerationProviderAdapter,
    private readonly replicate: ReplicateService,
    private readonly speech: ElevenLabsService,
    private readonly fal: FalService,
    private readonly keys: ApiKeyHelperService,
    private readonly logger: LoggerService,
  ) {}

  /** How many outputs of one request may be with the provider at once. */
  maxParallelOutputs(model: string): number {
    return MODEL_OUTPUT_CAPABILITIES[model]?.isBatchSupported
      ? MAX_PARALLEL_BATCH_OUTPUTS
      : 1;
  }

  async generateImage(job: MediaGenerationJob): Promise<Buffer> {
    this.assertModel(job.model, ModelCategory.IMAGE);
    return this.inImageLane(job, () =>
      this.run(job, IMAGE_LIMITS, async () => {
        const prepared = await this.images.prepare({
          isCompletionAwaitedByCaller: true,
          model: job.model,
          outputs: 1,
          providerInput: job.input,
        });
        return (await prepared.generate()).externalId;
      }),
    );
  }

  async generateVideo(job: MediaGenerationJob): Promise<Buffer> {
    this.assertModel(job.model, ModelCategory.VIDEO);
    return this.run(job, VIDEO_LIMITS, async () => {
      const { externalId } = await this.videos.generate({
        isCompletionAwaitedByCaller: true,
        model: job.model,
        promptParams: job.input,
      });
      if (!externalId) {
        throw new Error('No generation ID returned from Replicate');
      }
      return externalId;
    });
  }

  async generateSpeech(request: SpeechGenerationRequest): Promise<Buffer> {
    const { audioBase64 } = await this.speech.textToSpeech(
      request.voiceId,
      request.text,
      undefined,
      undefined,
      this.keys.getApiKey(ApiKeyCategory.ELEVENLABS),
      {
        languageCode: request.languageCode,
        modelId: request.model,
        speed: request.speed,
      },
    );
    const data = Buffer.from(audioBase64, 'base64');
    if (data.length === 0) {
      throw new Error('Empty speech');
    }
    return data;
  }

  generateSong(input: Record<string, unknown>): Promise<Buffer> {
    return generateSong(this.fal, input);
  }

  private assertModel(model: string, category: ModelCategory): void {
    const isSupported =
      MODEL_OUTPUT_CAPABILITIES[model]?.category === category &&
      (category !== ModelCategory.IMAGE ||
        resolveImageGenerationProvider(model) === 'replicate');
    if (!isSupported) {
      throw new Error(`Media generation does not support model "${model}"`);
    }
  }

  private async inImageLane<T>(
    { model, requestId }: MediaGenerationJob,
    generate: () => Promise<T>,
  ): Promise<T> {
    const key = `${requestId}:${model}`;
    const lane =
      this.imageLanes.get(key) ??
      createConcurrencyLimit(this.maxParallelOutputs(model));
    this.imageLanes.set(key, lane);
    try {
      return await lane(generate);
    } finally {
      if (lane.activeCount + lane.pendingCount === 0) {
        this.imageLanes.delete(key);
      }
    }
  }

  private async run(
    job: MediaGenerationJob,
    limits: MediaJobLimits,
    submit: () => Promise<string>,
  ): Promise<Buffer> {
    let externalId = job.resumeExternalId;
    if (!externalId) {
      externalId = await this.submitWithBackup(job, submit);
      await job.onSubmitted(externalId);
    }
    const url = parseFalRequestRef(externalId)
      ? await this.waitForFalOutput(job.model, externalId, limits.waitMs)
      : await this.waitForOutput(externalId, limits.waitMs);
    return this.download(url, limits);
  }

  /**
   * Submits to Replicate, or to the same model at fal when Replicate refuses
   * because our account there has no credit. A refused request started no work,
   * so the output is never paid for twice.
   */
  private async submitWithBackup(
    { input, model }: MediaGenerationJob,
    submit: () => Promise<string>,
  ): Promise<string> {
    try {
      return await this.retryWhileThrottled(submit);
    } catch (error: unknown) {
      const backup = falBackupRequest(model, input);
      if (!isReplicateQuotaError(error) || !backup || !this.fal.isConfigured())
        throw error;
      this.logger.warn('Replicate has no credit, the job goes to fal', {
        endpoint: backup.endpoint,
        model,
        reason: error.reason,
      });
      return this.fal.submitQueuedMedia(backup.endpoint, backup.input);
    }
  }

  private async waitForFalOutput(
    model: string,
    externalId: string,
    waitMs: number,
  ): Promise<string> {
    const kind =
      MODEL_OUTPUT_CAPABILITIES[model]?.category === ModelCategory.VIDEO
        ? 'video'
        : 'image';
    for (const deadline = Date.now() + waitMs; Date.now() < deadline; ) {
      const result = await this.fal.readQueuedMedia(
        externalId,
        undefined,
        kind,
      );
      if (result.state === 'completed') return result.asset.url;
      if (result.state === 'failed')
        throw new ProviderGenerationFailedError(externalId, result.reason);
      await sleep(MediaGenerationService.falPollMs);
    }
    throw new Error(`fal request ${externalId} is still running`);
  }

  private async waitForOutput(
    externalId: string,
    waitMs: number,
  ): Promise<string> {
    const deadline = Date.now() + waitMs;
    try {
      const [url] = await this.retryWhileThrottled(() =>
        waitForReplicatePrediction(this.replicate, {
          onProviderOutput: async (output) => {
            if (extractReplicateOutputUrls(output).length === 0) {
              throw new ProviderGenerationFailedError(
                externalId,
                `Replicate prediction ${externalId} ended without an output`,
              );
            }
          },
          predictionId: externalId,
          timeoutMs: Math.max(deadline - Date.now(), 0),
        }),
      );
      return url;
    } catch (error: unknown) {
      // Replicate no longer knows the prediction, so there is nothing to resume.
      if (error instanceof ReplicateProviderError && error.statusCode === 404) {
        throw new ProviderGenerationFailedError(externalId, error.message);
      }
      throw error;
    }
  }

  private async download(url: string, limits: MediaJobLimits): Promise<Buffer> {
    const { data } = await downloadBounded(url, {
      createError: (reason) =>
        new Error(
          reason === 'failed'
            ? 'Generated media download failed'
            : 'Generated media is too large',
        ),
      deadlineMs: limits.downloadDeadlineMs,
      destination: { allowedSchemes: ['https:'] },
      maxBytes: limits.maxBytes,
      timeoutError: new Error('Generated media download timed out'),
    });
    return data;
  }

  private async retryWhileThrottled<T>(call: () => Promise<T>): Promise<T> {
    for (let waits = 0; ; waits += 1) {
      try {
        return await call();
      } catch (raw: unknown) {
        const error = toReplicateProviderError(raw);
        if (!isThrottled(error) || waits >= MAX_THROTTLE_WAITS) {
          throw error;
        }
        await sleep(MediaGenerationService.throttleWaitMs);
      }
    }
  }
}

function isThrottled(error: unknown): boolean {
  return error instanceof ReplicateProviderError && error.isRetryable;
}
