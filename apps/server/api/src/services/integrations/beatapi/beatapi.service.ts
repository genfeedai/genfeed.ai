import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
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
  constructor(
    private readonly config: ConfigService,
    private readonly polling: PollUntilService,
  ) {}

  async generateVideo(
    model: string,
    input: Record<string, unknown>,
    onStarted?: () => void,
    signal?: AbortSignal,
    idempotencyKey?: string,
  ): Promise<string> {
    const key = this.config.get<string>('BEATAPI_API_KEY');
    if (!key)
      throw new ServiceUnavailableException('BeatAPI is not configured');
    signal?.throwIfAborted();
    const deadline = AbortSignal.any([
      AbortSignal.timeout(600_000),
      ...(signal ? [signal] : []),
    ]);
    const timeout = () =>
      AbortSignal.any([deadline, AbortSignal.timeout(30_000)]);
    const headers = { Authorization: `Bearer ${key}` };
    const body = JSON.stringify({ ...input, model });
    onStarted?.();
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

    let task: z.infer<typeof taskEnvelope>['data'];
    try {
      let current = taskEnvelope.parse(await response.json()).data;
      const id = current.id;
      const result = await this.polling.poll(
        async () => {
          if (current.status === 'queued' || current.status === 'processing') {
            await delay((current.poll_after_seconds ?? 8) * 1000, undefined, {
              signal: deadline,
            });
            const poll = await fetch(`${API}/tasks/${encodeURIComponent(id)}`, {
              headers,
              redirect: 'error',
              signal: timeout(),
            });
            if (poll.status === 429 || poll.status >= 500) return current;
            if (!poll.ok) throw new BeatApiSubmissionUncertainError();
            current = taskEnvelope.parse(await poll.json()).data;
            if (current.id !== id) throw new BeatApiSubmissionUncertainError();
          }
          return current;
        },
        (value) => value.status === 'succeeded' || value.status === 'failed',
        { signal: deadline, intervalMs: 0, timeoutMs: 600_000 },
      );
      task = result.value;
    } catch {
      throw new BeatApiSubmissionUncertainError();
    }
    if (task.status === 'failed')
      throw new BeatApiConfirmedFailureError('BeatAPI video generation failed');
    if (!task.output) throw new BeatApiSubmissionUncertainError();
    return task.output.url;
  }
}
