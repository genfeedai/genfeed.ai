import { createHash } from 'node:crypto';
import type { VideoProviderRequestState } from '@genfeedai/contracts/queue';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';

const API = 'https://api.beatapi.io/v1';
const taskEnvelope = z.object({
  data: z.object({
    id: z.string().min(1),
    status: z.enum(['queued', 'processing', 'succeeded', 'failed']),
    poll_after_seconds: z.number().int().positive().optional(),
    output: z.object({ url: z.url({ protocol: /^https$/ }) }).nullish(),
  }),
});

/** BeatAPI rejected the submission or reported a terminal task failure. */
export class BeatApiConfirmedFailureError extends ServiceUnavailableException {}

/** The provider may already have accepted a billable job. Do not start a second one. */
export class BeatApiSubmissionUncertainError extends ServiceUnavailableException {
  constructor() {
    super('Could not confirm the outcome of the BeatAPI video task');
  }
}

@Traced()
@Injectable()
export class BeatApiService {
  constructor(private readonly config: ConfigService) {}

  async submitVideo(
    model: string,
    input: Record<string, unknown>,
    onStarted?: () => unknown,
    idempotencyKey?: string,
  ): Promise<string> {
    const key = this.config.get<string>('BEATAPI_API_KEY');
    if (!key)
      throw new ServiceUnavailableException('BeatAPI is not configured');
    const timeout = () => AbortSignal.timeout(30_000);
    const headers = { Authorization: `Bearer ${key}` };
    const body = JSON.stringify({ ...input, model });
    await onStarted?.();
    const response = await fetch(`${API}/videos/tasks`, {
      body,
      method: 'POST',
      redirect: 'error',
      signal: timeout(),
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        ...(idempotencyKey
          ? {
              'Idempotency-Key': createHash('sha256')
                .update(idempotencyKey)
                .digest('hex'),
            }
          : {}),
      },
    }).catch(() => {
      throw new BeatApiSubmissionUncertainError();
    });
    if (!response.ok) {
      if (
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 408 &&
        response.status !== 409
      )
        throw new BeatApiConfirmedFailureError(
          `BeatAPI submission returned ${response.status}`,
        );
      throw new BeatApiSubmissionUncertainError();
    }

    const task = taskEnvelope.parse(await response.json()).data;
    return task.id;
  }

  async readVideoRequest(id: string): Promise<VideoProviderRequestState> {
    const key = this.config.get<string>('BEATAPI_API_KEY');
    if (!key)
      throw new ServiceUnavailableException('BeatAPI is not configured');
    const response = await fetch(`${API}/tasks/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${key}` },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new BeatApiSubmissionUncertainError();
    const task = taskEnvelope.parse(await response.json()).data;
    if (task.id !== id) throw new BeatApiSubmissionUncertainError();
    if (task.status === 'failed')
      return { state: 'failed', reason: 'BeatAPI video generation failed' };
    if (task.status !== 'succeeded' || !task.output)
      return { state: 'pending' };
    return { state: 'completed', videoUrl: task.output.url };
  }
}
