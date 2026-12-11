import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';

const API = 'https://api.beatapi.io/v1';
/**
 * BeatAPI reports 9 in 10 Seedance 2.0 and 2.5 tasks finishing within 10 minutes
 * (docs.beatapi.io/api-reference/video-api/seedance-2, measured to 2026-12-06),
 * so the wait needs room above that or slow jobs are lost after BeatAPI bills them.
 */
const JOB_TIMEOUT_MS = 1_200_000;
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
    onStarted?: () => void | Promise<void>,
    signal?: AbortSignal,
    idempotencyKey?: string,
    onQueued?: (taskId: string) => Promise<void> | void,
  ): Promise<string> {
    const key = this.config.get<string>('BEATAPI_API_KEY');
    if (!key)
      throw new ServiceUnavailableException('BeatAPI is not configured');
    signal?.throwIfAborted();
    const deadline = AbortSignal.any([
      AbortSignal.timeout(JOB_TIMEOUT_MS),
      ...(signal ? [signal] : []),
    ]);
    const timeout = () =>
      AbortSignal.any([deadline, AbortSignal.timeout(30_000)]);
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

    let task: z.infer<typeof taskEnvelope>['data'];
    try {
      let current = taskEnvelope.parse(await response.json()).data;
      const id = current.id;
      // The accepted task is billable. Keep its id where a retry can see it,
      // and try again on every poll until the write lands. Recording it must
      // never fail a task the provider already accepted.
      let isRecorded = !onQueued;
      const record = async () => {
        if (isRecorded) return;
        try {
          await onQueued?.(id);
          isRecorded = true;
        } catch {
          // Try again on the next poll.
        }
      };
      await record();
      const result = await this.polling.poll(
        async () => {
          if (current.status === 'queued' || current.status === 'processing') {
            await delay((current.poll_after_seconds ?? 8) * 1000, undefined, {
              signal: deadline,
            });
            await record();
            const poll = await fetch(`${API}/tasks/${encodeURIComponent(id)}`, {
              headers,
              redirect: 'error',
              signal: timeout(),
            }).catch((error: unknown) => {
              // The deadline or a caller abort is final. A dropped poll is not.
              if (deadline.aborted) throw error;
              return null;
            });
            if (!poll || poll.status === 429 || poll.status >= 500)
              return current;
            if (!poll.ok) throw new BeatApiSubmissionUncertainError();
            current = taskEnvelope.parse(await poll.json()).data;
            if (current.id !== id) throw new BeatApiSubmissionUncertainError();
          }
          return current;
        },
        (value) => value.status === 'succeeded' || value.status === 'failed',
        { signal: deadline, intervalMs: 0, timeoutMs: JOB_TIMEOUT_MS },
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
