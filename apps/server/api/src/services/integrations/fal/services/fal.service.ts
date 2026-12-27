import { ProviderCreditAlerts } from '@api/services/integrations/_shared/provider-credit-alerts.service';
import {
  FalOutOfCreditError,
  isFalExhaustedBalance,
} from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { FalRequestFailedError } from '@api/services/integrations/fal/errors/fal-request-failed.error';
import type {
  FalRequestEnqueued,
  FalRequestRef,
} from '@api/services/integrations/fal/services/fal-request-ref';
import { PollTimeoutException } from '@api/shared/services/poll-until/poll-until.exception';
import { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import { fal } from '@fal-ai/client';
import type { VideoProviderRequestState } from '@genfeedai/contracts/queue';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable, Optional } from '@nestjs/common';
import { isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import { z } from 'zod';
import { encodeFalRequestRef, parseFalRequestRef } from './fal-request-ref';

const HTTPS_PROTOCOL = /^https$/;

const FAL_FAILURE_TEXT = 'fal could not render this video';
const FAL_FAILURE_MAX_LENGTH = 500;
/** Shorter input values ("auto", "9:16") are options, and appear in ordinary error text. */
const MIN_ECHOED_INPUT_LENGTH = 8;
const LINK_PATTERN = /(?:https?:\/\/|data:)\S+/gi;

const falFailureDetailSchema = z.preprocess(
  (detail) => (typeof detail === 'string' ? [{ msg: detail }] : detail),
  z.array(
    z.object({
      input: z.unknown().optional(),
      loc: z.array(z.union([z.string(), z.number()])).optional(),
      msg: z.string(),
      type: z.string().optional(),
    }),
  ),
);

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object')
    return Object.values(value).flatMap(collectStrings);
  return [];
}

/** fal's own reason for a failed render, without the prompt or media links it echoes back. */
function describeFalFailure(detail: unknown): string {
  const parsed = falFailureDetailSchema.safeParse(detail);
  if (!parsed.success) return FAL_FAILURE_TEXT;
  const reasons = parsed.data
    .map(({ input, loc, msg, type }) => {
      const message = collectStrings(input)
        .filter((value) => value.length >= MIN_ECHOED_INPUT_LENGTH)
        .sort((a, b) => b.length - a.length)
        .reduce((text, value) => text.replaceAll(value, '[input]'), msg)
        .replace(LINK_PATTERN, '[link]')
        .trim();
      const field = loc?.filter((part) => part !== 'body').join('.');
      const label = [type, field && `(${field})`].filter(Boolean).join(' ');
      return [label, message].filter(Boolean).join(': ');
    })
    .filter(Boolean);
  if (reasons.length === 0) return FAL_FAILURE_TEXT;
  return `${FAL_FAILURE_TEXT}: ${reasons.join('; ')}`.slice(
    0,
    FAL_FAILURE_MAX_LENGTH,
  );
}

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
    @Optional() private readonly creditAlerts?: ProviderCreditAlerts,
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
    onProviderSubmissionStarted?: () => unknown,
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
        const result = await this.subscribe(modelId, input, enqueued.onEnqueue);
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

  /** Submit once and return the endpoint and request id needed for polling. */
  async submitQueuedMedia(
    modelId: string,
    input: Record<string, unknown>,
    apiKeyOverride?: string,
    onStarted?: () => unknown,
  ): Promise<string> {
    const apiKey =
      apiKeyOverride ?? this.configService.get<string>('FAL_API_KEY');
    if (!apiKey) throw new Error('fal is not configured');
    await onStarted?.();
    const response = await firstValueFrom(
      this.httpService.post(`https://queue.fal.run/${modelId}`, input, {
        headers: { Authorization: `Key ${apiKey}` },
        timeout: 30_000,
      }),
    ).catch((error: unknown) =>
      this.rejectSubmission(error, Boolean(apiKeyOverride)),
    );
    const data = z
      .object({ request_id: z.string().min(1) })
      .parse(response.data);
    if (!apiKeyOverride) void this.creditAlerts?.recovered('fal');
    return encodeFalRequestRef({
      endpoint: modelId,
      requestId: data.request_id,
    });
  }

  async readVideoRequest(
    externalId: string,
    apiKeyOverride?: string,
  ): Promise<VideoProviderRequestState> {
    const result = await this.readQueuedMedia(externalId, apiKeyOverride);
    if (result.state !== 'completed') return result;
    return { state: 'completed', videoUrl: result.asset.url };
  }

  async readQueuedMedia(
    externalId: string,
    apiKeyOverride?: string,
    kind: 'image' | 'video' | 'audio' = 'video',
  ): Promise<
    | { state: 'pending' }
    | { state: 'failed'; reason: string }
    | { state: 'completed'; asset: { url: string } }
  > {
    const ref = parseFalRequestRef(externalId);
    if (!ref) throw new Error('Invalid fal video request reference');
    const apiKey =
      apiKeyOverride ?? this.configService.get<string>('FAL_API_KEY');
    if (typeof apiKey !== 'string' || !apiKey)
      throw new Error('fal is not configured');
    const result = await this.readQueueResult(ref, apiKey);
    if (result.state !== 'completed') return result;
    const asset = z
      .object({ url: z.url({ protocol: HTTPS_PROTOCOL }) })
      .passthrough();
    const body = z
      .object({
        image: asset.nullish(),
        images: z.array(asset).optional(),
        masks: z.array(asset).optional(),
        audio: z.array(asset).optional(),
        video: asset.optional(),
        videos: z.array(asset).optional(),
      })
      .passthrough()
      .parse(result.data);
    const output =
      kind === 'image'
        ? (body.image ?? body.masks?.[0] ?? body.images?.[0])
        : kind === 'audio'
          ? body.audio?.[0]
          : (body.video ?? body.videos?.[0] ?? asset.safeParse(body).data);
    return output
      ? { state: 'completed', asset: output }
      : { state: 'failed', reason: 'Missing media output' };
  }

  async generateVideo(
    modelId: string,
    input: Record<string, unknown>,
    apiKeyOverride?: string,
    onProviderSubmissionStarted?: () => unknown,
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
          const result = await this.subscribe(
            modelId,
            input,
            enqueued.onEnqueue,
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

    const result = await this.subscribe(modelId, input);

    return result.data as Record<string, unknown>;
  }

  /** A signal sent to a running model is not confirmation that it stopped. */
  async cancelRequest(
    ref: FalRequestRef,
    apiKeyOverride?: string,
  ): Promise<boolean> {
    const apiKey =
      apiKeyOverride ?? this.configService.get<string>('FAL_API_KEY');
    if (!apiKey) return false;
    try {
      const response = await firstValueFrom(
        this.httpService.put(
          `${this.requestUrl(ref)}/cancel`,
          {},
          {
            headers: { Authorization: `Key ${apiKey}` },
            timeout: 30_000,
          },
        ),
      );
      return response.status === 200 && response.data?.status === 'OK';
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

  private requestUrl(ref: FalRequestRef): string {
    // Queue lookups use owner/app, even when submission uses a nested model path.
    const app = ref.endpoint.split('/').slice(0, 2).join('/');
    return `https://queue.fal.run/${app}/requests/${ref.requestId}`;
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
    onProviderSubmissionStarted?: () => unknown,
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
    ).catch((error: unknown) => this.rejectSubmission(error, true));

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
              `${this.requestUrl({ endpoint: modelId, requestId })}/status`,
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
      this.httpService.get(this.requestUrl({ endpoint: modelId, requestId }), {
        headers: { Authorization: `Key ${apiKey}` },
      }),
    );
    return resultRes.data;
  }

  /** Share the provider verdict without assuming a particular media output shape. */
  private async readQueueResult(
    ref: FalRequestRef,
    apiKey: string,
  ): Promise<
    | { state: 'pending' }
    | { state: 'failed'; reason: string }
    | { state: 'completed'; data: FalResponseData }
  > {
    const base = this.requestUrl(ref);
    const options = {
      headers: { Authorization: `Key ${apiKey}` },
      timeout: 30_000,
    };
    const response = await firstValueFrom(
      this.httpService.get(`${base}/status`, options),
    );
    const status = z
      .object({ status: z.string(), error: z.string().nullish() })
      .parse(response.data);
    if (['FAILED', 'CANCELLED', 'CANCELED'].includes(status.status))
      return {
        state: 'failed',
        reason: status.error ?? 'fal video generation failed',
      };
    if (status.status !== 'COMPLETED') return { state: 'pending' };
    if (status.error) return { state: 'failed', reason: status.error };
    const result = await firstValueFrom(
      this.httpService.get(base, options),
    ).catch((error: unknown) => {
      if (isAxiosError(error)) {
        const failure = z
          .object({ detail: z.unknown(), error_type: z.string().optional() })
          .safeParse(error.response?.data);
        if (
          failure.success &&
          ([422, 499].includes(error.response?.status ?? 0) ||
            ([500, 504].includes(error.response?.status ?? 0) &&
              failure.data.error_type === 'request_timeout'))
        )
          return { data: { error: describeFalFailure(failure.data.detail) } };
      }
      throw error;
    });
    const failure = z.object({ error: z.string() }).safeParse(result.data);
    if (failure.success) return { state: 'failed', reason: failure.data.error };
    return { state: 'completed', data: result.data as FalResponseData };
  }

  /**
   * Our wait for a request ran out, which says nothing about the request.
   * Ask fal what became of it so the caller is not left guessing:
   * - finished: use the output, or fail it for good when fal reports an error;
   * - still queued or running: leave it running; a local deadline is not a provider failure.
   * Any lookup that fails also leaves the original timeout in place.
   */
  private async settleTimedOutRequest(
    ref: FalRequestRef,
    apiKey: string,
    timeoutError: Error,
  ): Promise<FalResponseData> {
    try {
      const result = await this.readQueueResult(ref, apiKey);
      if (result.state === 'failed') {
        throw new FalRequestFailedError(
          ref.endpoint,
          ref.requestId,
          `failed: ${result.reason}`,
        );
      }
      if (result.state === 'completed') return result.data;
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

  /**
   * Rethrows a failed submission, naming the one refusal that means the
   * account has no credit. Every caller submits through here, so an empty
   * platform account is always logged, even by callers that only warn.
   */
  private rejectSubmission(error: unknown, isCustomerKey: boolean): never {
    if (!isFalExhaustedBalance(error)) throw error;
    const refusal = new FalOutOfCreditError({ isCustomerKey });
    if (!isCustomerKey) {
      void this.creditAlerts?.refused('fal');
      this.loggerService.error(
        `${this.logContext} platform account is out of credit`,
        refusal,
      );
    }
    throw refusal;
  }

  /** Runs a request on the platform key and waits for its output. */
  private async subscribe(
    modelId: string,
    input: Record<string, unknown>,
    onEnqueue?: (requestId: string) => void,
  ) {
    let isAccepted = false;
    const result = await this.withSubscribeTimeout(
      modelId,
      fal.subscribe(modelId, {
        input,
        logs: false,
        onEnqueue: (requestId) => {
          isAccepted = true;
          void this.creditAlerts?.recovered('fal');
          onEnqueue?.(requestId);
        },
      }),
    ).catch((error: unknown) => {
      // Once fal took the job, a refused status read does not end it.
      if (isAccepted) throw error;
      return this.rejectSubmission(error, false);
    });
    if (!isAccepted) void this.creditAlerts?.recovered('fal');
    return result;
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
