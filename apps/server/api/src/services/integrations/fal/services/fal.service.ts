import { FalRequestFailedError } from '@api/services/integrations/fal/errors/fal-request-failed.error';
import type {
  FalRequestEnqueued,
  FalRequestRef,
} from '@api/services/integrations/fal/services/fal-request-ref';
import { PollTimeoutException } from '@api/shared/services/poll-until/poll-until.exception';
import { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import { fal } from '@fal-ai/client';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

/** Our wait for a fal request ran out; the request itself may still be running. */
class FalWaitTimeoutError extends Error {}

export interface FalImageResult {
  url: string;
  width?: number;
  height?: number;
  content_type?: string;
}

export interface FalVideoResult {
  url: string;
  content_type?: string;
  width?: number;
  height?: number;
  duration?: number;
}

interface FalMediaAsset {
  url: string;
  content_type?: string;
  width?: number;
  height?: number;
  duration?: number;
}

interface FalResponseData extends Record<string, unknown> {
  image?: FalMediaAsset;
  images?: FalMediaAsset[];
  video?: FalMediaAsset;
  videos?: FalMediaAsset[];
  url?: string;
  content_type?: string;
  width?: number;
  height?: number;
  duration?: number;
}

/**
 * fal.ai integration service
 * Supports image generation (FLUX), video generation (Kling), and more.
 * Uses fal.subscribe() for synchronous polling (no webhooks needed).
 */
@Traced()
@Injectable()
export class FalService {
  private readonly logContext = 'FalService';
  private configured = false;
  // fal's own `subscribe()` `timeout` option is documented as not enforced by
  // the SDK, so a stuck non-BYOK subscription would otherwise block forever.
  // Matches the BYOK poll path's 240s bound (see `runWithOverride`).
  private static readonly SUBSCRIBE_TIMEOUT_MS = 240_000;

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly httpService: HttpService,
    private readonly pollUntilService: PollUntilService,
  ) {
    const apiKey = this.configService.get('FAL_API_KEY') as string | undefined;
    if (apiKey) {
      fal.config({ credentials: apiKey as string });
      this.configured = true;
    }
  }

  /**
   * Check if fal.ai is configured
   */
  isConfigured(): boolean {
    return this.configured;
  }

  /**
   * Generate an image using a fal.ai model
   *
   * @param modelId - fal.ai model ID (e.g. 'fal-ai/flux/dev')
   * @param input - Model input params (prompt, width, height, etc.)
   * @returns Image result with URL
   */
  async generateImage(
    modelId: string,
    input: Record<string, unknown>,
    apiKeyOverride?: string,
    onProviderSubmissionStarted?: () => void | Promise<void>,
    onRequestEnqueued?: FalRequestEnqueued,
  ): Promise<FalImageResult> {
    this.loggerService.log(`${this.logContext} generateImage started`, {
      modelId,
      prompt: (input.prompt as string)?.substring(0, 100),
    });

    try {
      let data: FalResponseData;

      if (apiKeyOverride) {
        data = await this.runWithOverride(
          modelId,
          input,
          apiKeyOverride,
          onProviderSubmissionStarted,
        );
      } else {
        this.ensureConfigured();
        await onProviderSubmissionStarted?.();
        const enqueued = this.trackEnqueue(modelId, onRequestEnqueued);
        const result = await this.withSubscribeTimeout(
          modelId,
          fal.subscribe(modelId, {
            input,
            logs: false,
            ...(enqueued.onEnqueue ? { onEnqueue: enqueued.onEnqueue } : {}),
          }),
        );
        await enqueued.settled();
        data = result.data as FalResponseData;
      }

      // fal.ai returns images in data.images array or data.image
      const image = data.images?.[0] ?? data.image ?? (data.url ? data : null);

      if (!image?.url) {
        throw new Error(
          `fal.ai returned no image for model ${modelId}: ${JSON.stringify(data).substring(0, 200)}`,
        );
      }

      this.loggerService.log(`${this.logContext} generateImage completed`, {
        modelId,
        url: image.url.substring(0, 80),
      });

      return {
        content_type: image.content_type,
        height: image.height,
        url: image.url,
        width: image.width,
      };
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.logContext} generateImage failed`,
        error,
      );
      throw error;
    }
  }

  /**
   * Generate a video using a fal.ai model (e.g. Kling)
   *
   * @param modelId - fal.ai model ID (e.g. 'fal-ai/kling-video')
   * @param input - Model input params
   * @returns Video result with URL
   */
  async generateVideo(
    modelId: string,
    input: Record<string, unknown>,
    apiKeyOverride?: string,
    onProviderSubmissionStarted?: () => void | Promise<void>,
    onRequestEnqueued?: FalRequestEnqueued,
  ): Promise<FalVideoResult> {
    this.loggerService.log(`${this.logContext} generateVideo started`, {
      modelId,
      prompt: (input.prompt as string)?.substring(0, 100),
    });

    try {
      let data: FalResponseData;

      if (apiKeyOverride) {
        data = await this.runWithOverride(
          modelId,
          input,
          apiKeyOverride,
          onProviderSubmissionStarted,
        );
      } else {
        this.ensureConfigured();
        await onProviderSubmissionStarted?.();
        let enqueuedRef: FalRequestRef | undefined;
        const enqueued = this.trackEnqueue(modelId, (ref) => {
          enqueuedRef = ref;
          return onRequestEnqueued?.(ref);
        });
        try {
          const result = await this.withSubscribeTimeout(
            modelId,
            fal.subscribe(modelId, {
              input,
              logs: false,
              ...(enqueued.onEnqueue ? { onEnqueue: enqueued.onEnqueue } : {}),
            }),
          );
          await enqueued.settled();
          data = result.data as FalResponseData;
        } catch (error: unknown) {
          if (!enqueuedRef || !(error instanceof FalWaitTimeoutError)) {
            throw error;
          }
          data = await this.settleTimedOutRequest(
            enqueuedRef,
            this.configService.get('FAL_API_KEY') as string,
            error,
          );
        }
      }

      const video = data.video ?? data.videos?.[0] ?? (data.url ? data : null);

      if (!video?.url) {
        throw new Error(
          `fal.ai returned no video for model ${modelId}: ${JSON.stringify(data).substring(0, 200)}`,
        );
      }

      this.loggerService.log(`${this.logContext} generateVideo completed`, {
        modelId,
        url: video.url.substring(0, 80),
      });

      return {
        content_type: video.content_type,
        url: video.url,
        ...(Number.isSafeInteger(video.width) && (video.width ?? 0) > 0
          ? { width: video.width }
          : {}),
        ...(Number.isSafeInteger(video.height) && (video.height ?? 0) > 0
          ? { height: video.height }
          : {}),
        ...(Number.isFinite(video.duration) && (video.duration ?? 0) > 0
          ? { duration: video.duration }
          : {}),
      };
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.logContext} generateVideo failed`,
        error,
      );
      throw error;
    }
  }

  /**
   * Generic fal.ai model run — for any model type
   */
  async run(
    modelId: string,
    input: Record<string, unknown>,
    apiKeyOverride?: string,
  ): Promise<Record<string, unknown>> {
    if (apiKeyOverride) {
      return this.runWithOverride(modelId, input, apiKeyOverride);
    }

    this.ensureConfigured();

    const result = await this.withSubscribeTimeout(
      modelId,
      fal.subscribe(modelId, {
        input,
        logs: false,
      }),
    );

    return result.data as Record<string, unknown>;
  }

  /**
   * Asks fal to cancel a queued or running request. True only when fal
   * accepted the cancel; a request that already finished, a missing key or a
   * network error is false, so the caller never claims a job stopped when fal
   * did not say so.
   */
  async cancelRequest(ref: FalRequestRef): Promise<boolean> {
    if (!this.configured) return false;
    try {
      await fal.queue.cancel(ref.endpoint, { requestId: ref.requestId });
      return true;
    } catch (error: unknown) {
      this.loggerService.warn(
        `${this.logContext} cancelRequest not confirmed`,
        {
          endpoint: ref.endpoint,
          error: (error as Error)?.message,
          requestId: ref.requestId,
        },
      );
      return false;
    }
  }

  /**
   * Hands `onEnqueue` to `fal.subscribe` and lets the caller wait for the
   * reference to be stored before the output URL replaces it. A failed store
   * only costs cancellability, never the generation.
   */
  private trackEnqueue(modelId: string, callback?: FalRequestEnqueued) {
    const pending: Promise<void>[] = [];
    return {
      onEnqueue: callback
        ? (requestId: string) => {
            pending.push(
              Promise.resolve()
                .then(() => callback({ endpoint: modelId, requestId }))
                .catch((error: unknown) => {
                  this.loggerService.warn(
                    `${this.logContext} could not store the fal request id`,
                    { error: (error as Error)?.message, modelId, requestId },
                  );
                }),
            );
          }
        : undefined,
      settled: async () => {
        await Promise.all(pending);
      },
    };
  }

  private async runWithOverride(
    modelId: string,
    input: Record<string, unknown>,
    apiKey: string,
    onProviderSubmissionStarted?: () => void | Promise<void>,
  ): Promise<Record<string, unknown>> {
    await onProviderSubmissionStarted?.();
    const submitRes = await firstValueFrom(
      this.httpService.post(
        `https://queue.fal.run/${modelId}`,
        { ...input },
        {
          headers: {
            Authorization: `Key ${apiKey}`,
            'Content-Type': 'application/json',
          },
        },
      ),
    );

    const requestId = submitRes.data?.request_id;
    if (!requestId) {
      return submitRes.data;
    }

    // Poll queue status until the request completes. The FAILED status is raised
    // from the predicate so it surfaces as a failure rather than a timeout.
    // 120 attempts × 2s ≈ the previous count-based bound.
    try {
      await this.pollUntilService.poll(
        () =>
          firstValueFrom(
            this.httpService.get(
              `https://queue.fal.run/${modelId}/requests/${requestId}/status`,
              { headers: { Authorization: `Key ${apiKey}` } },
            ),
          ).then((res) => res.data as { status?: string; error?: string }),
        (data) => {
          if (data?.status === 'FAILED') {
            throw new Error(
              `fal.ai request failed: ${data?.error || 'Unknown error'}`,
            );
          }
          return data?.status === 'COMPLETED';
        },
        { intervalMs: 2000, timeoutMs: 240_000 },
      );
    } catch (error: unknown) {
      if (error instanceof PollTimeoutException) {
        return this.settleTimedOutRequest(
          { endpoint: modelId, requestId },
          apiKey,
          new Error('fal.ai request timed out'),
        );
      }
      throw error;
    }

    const resultRes = await firstValueFrom(
      this.httpService.get(
        `https://queue.fal.run/${modelId}/requests/${requestId}`,
        {
          headers: { Authorization: `Key ${apiKey}` },
        },
      ),
    );
    return resultRes.data;
  }

  /**
   * Our wait for a request ran out, which says nothing about the request.
   * Ask fal what became of it so the caller is not left guessing:
   * - finished: use the output, or fail it for good when fal reports an error;
   * - still queued: cancel it, and fail it for good when fal removed it;
   * - still running: ask it to stop, but fal may still finish and bill it, so
   *   the original timeout stands and the caller keeps the funding held.
   * Any lookup that fails also leaves the original timeout in place.
   */
  private async settleTimedOutRequest(
    ref: FalRequestRef,
    apiKey: string,
    timeoutError: Error,
  ): Promise<FalResponseData> {
    const base = `https://queue.fal.run/${ref.endpoint}/requests/${ref.requestId}`;
    const headers = { Authorization: `Key ${apiKey}` };
    try {
      const status = (
        await firstValueFrom(
          this.httpService.get(`${base}/status`, { headers }),
        )
      ).data as { status?: string; error?: string; error_type?: string };
      if (status?.status === 'COMPLETED') {
        if (status.error) {
          throw new FalRequestFailedError(
            ref.endpoint,
            ref.requestId,
            `failed: ${status.error}`,
          );
        }
        return (await firstValueFrom(this.httpService.get(base, { headers })))
          .data as FalResponseData;
      }
      const cancel = await firstValueFrom(
        this.httpService.put(`${base}/cancel`, undefined, {
          headers,
          validateStatus: () => true,
        }),
      );
      // 200: removed from the queue and never runs. 202: it is running and may
      // still complete. 400: it finished while we asked.
      if (cancel.status === 200 && status?.status === 'IN_QUEUE') {
        throw new FalRequestFailedError(
          ref.endpoint,
          ref.requestId,
          'was removed from the queue before it ran',
        );
      }
    } catch (error: unknown) {
      if (error instanceof FalRequestFailedError) throw error;
      this.loggerService.warn(
        `${this.logContext} could not settle a timed out request`,
        {
          endpoint: ref.endpoint,
          error: (error as Error)?.message,
          requestId: ref.requestId,
        },
      );
    }
    throw timeoutError;
  }

  private async withSubscribeTimeout<T>(
    modelId: string,
    operation: Promise<T>,
  ): Promise<T> {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_resolve, reject) => {
          timeoutId = setTimeout(() => {
            reject(
              new FalWaitTimeoutError(
                `fal.ai subscribe timed out after ${FalService.SUBSCRIBE_TIMEOUT_MS}ms for model ${modelId}`,
              ),
            );
          }, FalService.SUBSCRIBE_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  private ensureConfigured(): void {
    if (!this.configured) {
      throw new Error(
        'fal.ai is not configured. Set FAL_API_KEY environment variable.',
      );
    }
  }
}
