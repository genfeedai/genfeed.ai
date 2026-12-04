import { randomUUID } from 'node:crypto';
import type { EmulatorContext } from 'emulate';
import { defineTwin, type Twin } from '../../twin.js';
import {
  COMPLETE_MS,
  DEFAULT_OUTPUT_BASE,
  FAIL_MESSAGE,
  outputFor,
  SLOW_MS,
  triggerOf,
} from './script.js';
import {
  emptyState,
  nextPredictionId,
  type Prediction,
  type ReplicateState,
  type ReplicateTwinOptions,
} from './state.js';
import { signReplicateWebhook } from './webhook-signature.js';

export type {
  Prediction,
  ReplicateState,
  ReplicateTwinOptions,
} from './state.js';
export { signReplicateWebhook } from './webhook-signature.js';

export const REPLICATE_HOSTS = ['api.replicate.com'] as const;

/** A key that starts with this is refused, like the LLM twin's. */
const INVALID_KEY_PREFIX = 'twin-invalid';
const BEARER_PREFIX = /^(?:Bearer|Token)\s+/iu;

type Context = Parameters<
  Parameters<EmulatorContext<ReplicateState>['app']['get']>[1]
>[0];

function originOf(c: Context): string {
  const host = c.req.header('x-forwarded-host') ?? 'api.replicate.com';
  return `https://${host}`;
}

function unauthenticated(): Response {
  return Response.json(
    {
      detail: 'You did not pass a valid authentication token.',
      status: 401,
      title: 'Unauthenticated',
    },
    { status: 401 },
  );
}

function isRefused(c: Context): boolean {
  const key = (c.req.header('authorization') ?? '').replace(BEARER_PREFIX, '');
  return key === '' || key.startsWith(INVALID_KEY_PREFIX);
}

function isoNow(): string {
  return new Date().toISOString();
}

function wantsCompletion(prediction: Prediction): boolean {
  const filter = prediction.webhook_events_filter;
  return !filter || filter.includes('completed');
}

async function deliver(
  state: ReplicateState,
  options: ReplicateTwinOptions,
  prediction: Prediction,
): Promise<void> {
  if (!prediction.webhook) {
    return;
  }
  const body = JSON.stringify(prediction);
  const headers = signReplicateWebhook(
    body,
    options.webhookSecret,
    `msg_${randomUUID()}`,
    Math.floor(Date.now() / 1000),
  );
  try {
    const response = await fetch(prediction.webhook, {
      body,
      headers: { ...headers, 'content-type': 'application/json' },
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
    });
    state.deliveries.push({
      predictionId: prediction.id,
      status: response.status,
    });
  } catch (error) {
    state.deliveries.push({
      error: error instanceof Error ? error.message : String(error),
      predictionId: prediction.id,
      status: null,
    });
  }
}

async function finish(
  state: ReplicateState,
  options: ReplicateTwinOptions,
  prediction: Prediction,
): Promise<void> {
  if (prediction.status !== 'starting' && prediction.status !== 'processing') {
    return;
  }
  const trigger = triggerOf(prediction.input);
  prediction.completed_at = isoNow();
  if (trigger === 'fail') {
    prediction.status = 'failed';
    prediction.error = FAIL_MESSAGE;
  } else {
    prediction.status = 'succeeded';
    prediction.output = outputFor(
      prediction.model,
      options.outputBase ?? DEFAULT_OUTPUT_BASE,
    );
  }
  if (wantsCompletion(prediction)) {
    await deliver(state, options, prediction);
  }
}

function schedule(
  state: ReplicateState,
  options: ReplicateTwinOptions,
  prediction: Prediction,
): void {
  const delay = triggerOf(prediction.input) === 'slow' ? SLOW_MS : COMPLETE_MS;
  const timer = setTimeout(() => {
    prediction.status = 'processing';
    prediction.started_at = isoNow();
    void finish(state, options, prediction);
  }, delay);
  timer.unref();
}

async function create(
  c: Context,
  state: ReplicateState,
  options: ReplicateTwinOptions,
  model: string | null,
): Promise<Response> {
  const body = (await c.req.json().catch(() => ({}))) as {
    input?: Record<string, unknown>;
    version?: string;
    webhook?: string;
    webhook_events_filter?: string[];
  };
  const id = nextPredictionId(state);
  const origin = originOf(c);
  const prediction: Prediction = {
    created_at: isoNow(),
    error: null,
    id,
    input: body.input ?? {},
    logs: '',
    model,
    output: null,
    started_at: null,
    completed_at: null,
    status: 'starting',
    urls: {
      cancel: `${origin}/v1/predictions/${id}/cancel`,
      get: `${origin}/v1/predictions/${id}`,
    },
    version: body.version ?? 'twinversion',
    ...(body.webhook ? { webhook: body.webhook } : {}),
    ...(body.webhook_events_filter
      ? { webhook_events_filter: body.webhook_events_filter }
      : {}),
  };
  state.predictions[id] = prediction;
  schedule(state, options, prediction);
  return c.json(prediction, 201);
}

/**
 * A stateful twin of Replicate's prediction API. A prediction finishes by
 * itself shortly after it is created and, like the real service, posts a signed
 * webhook to the URL it was created with. Trigger words in the input change
 * that: `twin-fail` ends in an error, `twin-slow` stays processing for a minute
 * so a spec can cancel it.
 */
export function createReplicateTwin(options: ReplicateTwinOptions): Twin {
  return defineTwin<ReplicateState>({
    hosts: REPLICATE_HOSTS,
    name: 'replicate',
    routes({ app, state }) {
      app.use('/v1/*', async (c, next) => {
        if (isRefused(c)) {
          return unauthenticated();
        }
        await next();
      });
      app.post('/v1/models/:owner/:name/predictions', (c) =>
        create(
          c,
          state,
          options,
          `${c.req.param('owner')}/${c.req.param('name')}`,
        ),
      );
      app.post('/v1/predictions', (c) => create(c, state, options, null));
      app.get('/v1/predictions/:id', (c) => {
        const prediction = state.predictions[c.req.param('id')];
        return prediction
          ? c.json(prediction)
          : c.json(
              {
                detail: 'The requested resource could not be found.',
                status: 404,
                title: 'Resource not found',
              },
              404,
            );
      });
      app.post('/v1/predictions/:id/cancel', async (c) => {
        const prediction = state.predictions[c.req.param('id')];
        if (!prediction) {
          return c.json(
            {
              detail: 'The requested resource could not be found.',
              status: 404,
              title: 'Resource not found',
            },
            404,
          );
        }
        if (
          prediction.status === 'starting' ||
          prediction.status === 'processing'
        ) {
          prediction.status = 'canceled';
          prediction.completed_at = isoNow();
          if (wantsCompletion(prediction)) {
            await deliver(state, options, prediction);
          }
        }
        return c.json(prediction);
      });
      app.get('/__twin/predictions', (c) =>
        c.json({
          data: Object.values(state.predictions),
          deliveries: state.deliveries,
        }),
      );
      app.post('/__twin/predictions/:id/redeliver', async (c) => {
        const prediction = state.predictions[c.req.param('id')];
        if (!prediction) {
          return c.json({ error: 'unknown_prediction' }, 404);
        }
        await deliver(state, options, prediction);
        return c.json({ ok: true });
      });
    },
    state: emptyState,
  });
}
