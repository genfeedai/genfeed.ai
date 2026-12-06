import { createHash } from 'node:crypto';
import { defineTwin, type Twin } from '../../twin.js';

export const VOYAGER_HOSTS = ['api.voyager.so'] as const;

/** A key that starts with this is refused, like the other twins'. */
const INVALID_KEY_PREFIX = 'twin-invalid';
const BEARER_PREFIX = /^Bearer\s+/iu;
const WAIT_PREFIX = /^wait=/u;

/** Trigger words in the job input, like the Replicate twin's. */
const FAIL_WORD = 'twin-fail';
const POLICY_WORD = 'twin-policy';
const SLOW_WORD = 'twin-slow';

/** A normal job finishes this long after it is created. */
const COMPLETE_MS = 300;
/** A slow one stays running this long, so a spec can cancel it. */
const SLOW_MS = 60_000;
/** Longest the twin holds a `Prefer: wait` or `?wait=` request open. */
const MAX_HOLD_MS = 5_000;

const DEFAULT_OUTPUT_BASE = 'https://media.example.com';

type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';

interface JobError {
  code: string;
  message: string;
  retryable: boolean;
}

interface Job {
  id: string;
  object: 'job';
  model: string;
  operation: string | null;
  status: JobStatus;
  input: Record<string, unknown>;
  outputs: {
    id: string;
    object: 'file';
    type: string;
    content_type: string;
    url: string;
  }[];
  error: JobError | null;
  created_at: string;
  completed_at: string | null;
}

interface Replay {
  fingerprint: string;
  jobId: string;
}

interface VoyagerState {
  counter: number;
  jobs: Record<string, Job>;
  replays: Record<string, Replay>;
}

export interface VoyagerTwinOptions {
  /** Where a job's output files are served. Default `https://media.example.com`. */
  outputBase?: string;
}

function isRefused(authorization: string | undefined): boolean {
  const key = (authorization ?? '').replace(BEARER_PREFIX, '');
  return key === '' || key.startsWith(INVALID_KEY_PREFIX);
}

function triggerOf(input: Record<string, unknown>) {
  const text = JSON.stringify(input);
  if (text.includes(POLICY_WORD)) {
    return 'policy';
  }
  if (text.includes(FAIL_WORD)) {
    return 'fail';
  }
  return text.includes(SLOW_WORD) ? 'slow' : null;
}

function isActive(job: Job): boolean {
  return job.status === 'queued' || job.status === 'running';
}

function holdMs(raw: string | undefined | null): number {
  const seconds = Number(raw?.replace(WAIT_PREFIX, ''));
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(seconds * 1000, MAX_HOLD_MS)
    : 0;
}

async function settled(job: Job, limitMs: number): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (isActive(job) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function finish(job: Job, outputBase: string): void {
  if (!isActive(job)) {
    return;
  }
  job.completed_at = new Date().toISOString();
  const trigger = triggerOf(job.input);
  if (trigger === 'policy') {
    job.status = 'failed';
    job.error = {
      code: 'content_policy',
      message: 'The twin declined this request.',
      retryable: false,
    };
    return;
  }
  if (trigger === 'fail') {
    job.status = 'failed';
    job.error = {
      code: 'upstream_unavailable',
      message: 'The twin failed this job.',
      retryable: true,
    };
    return;
  }
  job.status = 'succeeded';
  job.outputs = [
    {
      content_type: 'image/png',
      id: `file_${job.id}`,
      object: 'file',
      type: 'image',
      url: `${outputBase}/image.png`,
    },
  ];
}

/**
 * A stateful twin of Voyager's media job API: `POST /v1/jobs` (with
 * `Prefer: wait` and `Idempotency-Key`), `GET /v1/jobs/{id}` (with `?wait=`),
 * cancel, and the account read the key check uses. A job finishes by itself
 * shortly after it is created; `twin-fail` in the input ends in a retryable
 * failure, `twin-policy` in a `content_policy` refusal, and `twin-slow` keeps it
 * running for a minute so a spec can cancel it. Webhooks are not served: the app
 * reads jobs by polling.
 */
export function createVoyagerTwin(options: VoyagerTwinOptions = {}): Twin {
  const outputBase = options.outputBase ?? DEFAULT_OUTPUT_BASE;
  return defineTwin<VoyagerState>({
    hosts: VOYAGER_HOSTS,
    name: 'voyager',
    routes({ app, state }) {
      app.use('/v1/*', async (c, next) => {
        if (isRefused(c.req.header('authorization'))) {
          return c.json(
            {
              error: {
                code: 'invalid_api_key',
                message: 'The API key is not valid.',
                retryable: false,
              },
            },
            401,
          );
        }
        await next();
      });
      app.get('/v1/account', (c) => c.json({ object: 'account' }));
      app.post('/v1/jobs', async (c) => {
        const raw = await c.req.text();
        const body = (() => {
          try {
            return JSON.parse(raw) as {
              model?: string;
              operation?: string;
              input?: Record<string, unknown>;
            };
          } catch {
            return {};
          }
        })();
        if (!body.model) {
          return c.json(
            {
              error: {
                code: 'invalid_request',
                message: 'model is required.',
                param: 'model',
                retryable: false,
              },
            },
            422,
          );
        }
        const idempotencyKey = c.req.header('idempotency-key');
        const fingerprint = createHash('sha256').update(raw).digest('hex');
        const replay = idempotencyKey
          ? state.replays[idempotencyKey]
          : undefined;
        if (replay) {
          if (replay.fingerprint !== fingerprint) {
            return c.json(
              {
                error: {
                  code: 'idempotency_conflict',
                  message: 'This key was used with a different body.',
                  retryable: false,
                },
              },
              409,
            );
          }
          c.header('Idempotent-Replayed', 'true');
          return c.json(state.jobs[replay.jobId], 200);
        }
        state.counter += 1;
        const id = `job_twin${String(state.counter).padStart(6, '0')}`;
        const job: Job = {
          completed_at: null,
          created_at: new Date().toISOString(),
          error: null,
          id,
          input: body.input ?? {},
          model: body.model,
          object: 'job',
          operation: body.operation ?? null,
          outputs: [],
          status: 'queued',
        };
        state.jobs[id] = job;
        if (idempotencyKey) {
          state.replays[idempotencyKey] = { fingerprint, jobId: id };
        }
        const slow = triggerOf(job.input) === 'slow';
        const timer = setTimeout(
          () => {
            job.status = 'running';
            if (!slow) {
              finish(job, outputBase);
            }
          },
          slow ? SLOW_MS : COMPLETE_MS,
        );
        timer.unref();
        await settled(job, holdMs(c.req.header('prefer')));
        return c.json(job, isActive(job) ? 201 : 200);
      });
      app.get('/v1/jobs/:id', async (c) => {
        const job = state.jobs[c.req.param('id')];
        if (!job) {
          return c.json(
            {
              error: {
                code: 'not_found',
                message: 'No such job.',
                retryable: false,
              },
            },
            404,
          );
        }
        await settled(job, holdMs(c.req.query('wait')));
        return c.json(job);
      });
      app.post('/v1/jobs/:id/cancel', (c) => {
        const job = state.jobs[c.req.param('id')];
        if (!job) {
          return c.json(
            {
              error: {
                code: 'not_found',
                message: 'No such job.',
                retryable: false,
              },
            },
            404,
          );
        }
        if (isActive(job)) {
          job.status = 'canceled';
          job.completed_at = new Date().toISOString();
        }
        return c.json(job);
      });
      app.get('/__twin/jobs', (c) =>
        c.json({ data: Object.values(state.jobs) }),
      );
    },
    state: () => ({ counter: 0, jobs: {}, replays: {} }),
  });
}
