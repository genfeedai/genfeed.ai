import { Traced } from '@libs/tracing/traced';
import {
  BadGatewayException,
  Injectable,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { z } from 'zod';

const VOYAGER_API_URL = 'https://api.voyager.so/v1';
const SUBMIT_TIMEOUT_MS = 70_000;
const POLL_TIMEOUT_MS = 40_000;
/** Seconds Voyager holds the create request open before returning a queued job. */
const CREATE_WAIT_SECONDS = 60;

const jobOutput = z.object({
  content_type: z.string().optional(),
  type: z.string().optional(),
  url: z.url(),
});

const job = z.object({
  error: z
    .object({
      code: z.string(),
      message: z.string().optional(),
      retryable: z.boolean().nullish(),
    })
    .nullish(),
  id: z.string().min(1),
  outputs: z.array(jobOutput).default([]),
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'canceled']),
});

type VoyagerJob = z.infer<typeof job>;

const modelPage = z.object({
  data: z.array(
    z.object({ available: z.boolean().optional(), id: z.string() }),
  ),
  has_more: z.boolean().optional(),
  next_cursor: z.string().nullish(),
});

/** More pages than Voyager's catalog has models; stops a cursor that never ends. */
const MAX_MODEL_PAGES = 10;

interface VoyagerJobRequest {
  /** Voyager model id, as listed by `GET /v1/models`. */
  model: string;
  /** Voyager operation such as `text-to-video`; required when a model has several. */
  operation: string;
  /** The model's own inputs (`input_schema` on `GET /v1/models/{id}`). */
  input: Record<string, unknown>;
}

interface VoyagerSubmitOptions {
  /** Org's own Voyager key. There is no platform key (Voyager forbids resale). */
  apiKey: string;
  /** Stable identity of this logical generation; a retry never starts a second paid job. */
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** Called once the request is about to leave, so a failure after it is treated as possibly billed. */
  onSubmissionStarted?: () => void | Promise<void>;
  /** Called with the job id as soon as Voyager accepted it, so a cancel can find it. */
  onQueued?: (jobId: string) => Promise<void> | void;
}

/** A job Voyager accepted; `outputUrl` is set when it finished inside the create request. */
interface VoyagerSubmittedJob {
  jobId: string;
  outputUrl?: string;
}

export type VoyagerJobState =
  | { state: 'completed'; outputUrl: string }
  | { state: 'failed'; reason: string }
  | { state: 'pending' };

/**
 * Voyager media API (its jobs endpoints), BYOK only. Voyager's terms
 * forbid reselling access without written permission, so every call carries
 * the organization's own key and nothing here reads a platform key.
 */
@Traced()
@Injectable()
export class VoyagerService {
  /**
   * Submits one job. Voyager holds the request open for a minute, so a short
   * job comes back with its output; a longer one comes back pending and is
   * finished by `readJob` from a durable queue, never from this request.
   */
  async submitJob(
    request: VoyagerJobRequest,
    options: VoyagerSubmitOptions,
  ): Promise<VoyagerSubmittedJob> {
    await options.onSubmissionStarted?.();
    const created = await this.createJob(request, options);
    await options.onQueued?.(created.id);
    if (!this.isTerminal(created)) return { jobId: created.id };
    return {
      jobId: created.id,
      outputUrl: this.firstOutputUrl(this.requireSucceeded(created)),
    };
  }

  /** One read of a job's state; a read that fails for a moment reads as pending. */
  async readJob(jobId: string, apiKey: string): Promise<VoyagerJobState> {
    const response = await fetch(
      `${VOYAGER_API_URL}/jobs/${encodeURIComponent(jobId)}`,
      {
        headers: this.headers(apiKey),
        signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
      },
    );
    // A read that fails for a moment must not lose a job that may already be
    // charged: report it as still pending.
    if (response.status === 429 || response.status >= 500)
      return { state: 'pending' };
    if (!response.ok) throw await this.requestError(response);
    const read = job.parse(await response.json());
    if (read.id !== jobId)
      throw new BadGatewayException(
        'Voyager returned a different job than the one requested',
      );
    if (!this.isTerminal(read)) return { state: 'pending' };
    if (read.status === 'succeeded')
      return { outputUrl: this.firstOutputUrl(read), state: 'completed' };
    return {
      reason: read.error?.message ?? read.error?.code ?? read.status,
      state: 'failed',
    };
  }

  /**
   * Ids of the models this key's plan can run now (`available` on
   * `GET /v1/models`). Throws when the key is rejected or the list cannot be
   * read, so a caller never mistakes a failed read for an empty plan.
   */
  async listAvailableModelIds(apiKey: string): Promise<string[]> {
    const ids: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_MODEL_PAGES; page++) {
      const response: Response = await fetch(
        `${VOYAGER_API_URL}/models?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        {
          headers: this.headers(apiKey),
          signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
        },
      );
      if (!response.ok) throw await this.requestError(response);
      const read = modelPage.parse(await response.json());
      ids.push(
        ...read.data
          .filter((model) => model.available)
          .map((model) => model.id),
      );
      if (!read.has_more || !read.next_cursor) return ids;
      cursor = read.next_cursor;
    }
    throw new BadGatewayException('Voyager model list did not end');
  }

  private headers(apiKey: string): Record<string, string> {
    return {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    };
  }

  private async createJob(
    request: VoyagerJobRequest,
    options: VoyagerSubmitOptions,
  ): Promise<VoyagerJob> {
    const response = await fetch(`${VOYAGER_API_URL}/jobs`, {
      body: JSON.stringify({
        input: request.input,
        model: request.model,
        operation: request.operation,
      }),
      headers: {
        ...this.headers(options.apiKey),
        ...(options.idempotencyKey
          ? { 'Idempotency-Key': options.idempotencyKey }
          : {}),
        Prefer: `wait=${CREATE_WAIT_SECONDS}`,
      },
      method: 'POST',
      signal: this.signal(SUBMIT_TIMEOUT_MS, options.signal),
    });
    if (!response.ok) throw await this.requestError(response);
    return job.parse(await response.json());
  }

  private isTerminal(value: VoyagerJob): boolean {
    return value.status !== 'queued' && value.status !== 'running';
  }

  private requireSucceeded(value: VoyagerJob): VoyagerJob {
    if (value.status === 'succeeded') return value;
    const code = value.error?.code ?? value.status;
    // content_policy is the model refusing the prompt, not an outage.
    if (code === 'content_policy')
      throw new UnprocessableEntityException(
        value.error?.message ?? 'Voyager declined the request',
      );
    throw new ServiceUnavailableException(
      `Voyager job ${value.status}: ${code}`,
    );
  }

  private firstOutputUrl(value: VoyagerJob): string {
    const url = value.outputs[0]?.url;
    if (!url || new URL(url).protocol !== 'https:')
      throw new BadGatewayException('Voyager returned no https output URL');
    return url;
  }

  private signal(timeoutMs: number, external?: AbortSignal): AbortSignal {
    return AbortSignal.any([
      AbortSignal.timeout(timeoutMs),
      ...(external ? [external] : []),
    ]);
  }

  private async requestError(response: Response): Promise<Error> {
    const body = (await response.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    const code = body?.error?.code ?? `http_${response.status}`;
    if (response.status === 402)
      return new ServiceUnavailableException(
        `Voyager account cannot run this job (${code}); check plan and credits`,
      );
    if (response.status === 401 || response.status === 403)
      return new ServiceUnavailableException(
        'Voyager rejected the organization API key',
      );
    if (code === 'content_policy')
      return new UnprocessableEntityException(
        body?.error?.message ?? 'Voyager declined the request',
      );
    return new ServiceUnavailableException(
      `Voyager request failed with ${response.status} (${code})`,
    );
  }
}
