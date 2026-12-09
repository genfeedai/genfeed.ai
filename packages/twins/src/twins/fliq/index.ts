import { defineTwin, type Twin } from '../../twin.js';

/** The API host, and the site the rate sheet cites its prices from. */
export const FLIQ_HOSTS = ['api.letsfliq.com', 'letsfliq.com'] as const;

/** A key that starts with this is refused, like the other twins'. */
const INVALID_KEY_PREFIX = 'twin-invalid';
const BEARER_PREFIX = /^Bearer\s+/iu;

/** Trigger words in the request body, like the Replicate twin's. */
const FAIL_WORD = 'twin-fail';

/** A normal task finishes this long after it is created. */
const COMPLETE_MS = 300;

const DEFAULT_OUTPUT_BASE = 'https://media.example.com';

type TaskStatus =
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'expired';

interface Task {
  id: string;
  model: string;
  status: TaskStatus;
  request: Record<string, unknown>;
  content: { video_url: string } | null;
  created_at: number;
}

interface FliqState {
  counter: number;
  tasks: Record<string, Task>;
}

export interface FliqTwinOptions {
  /** Where a task's output files are served. Default `https://media.example.com`. */
  outputBase?: string;
}

function isRefused(authorization: string | undefined): boolean {
  const key = (authorization ?? '').replace(BEARER_PREFIX, '');
  return key === '' || key.startsWith(INVALID_KEY_PREFIX);
}

function errorBody(code: string, message: string, param = '') {
  return { error: { code, message, param, type: 'Error' } };
}

/**
 * A stateful twin of Fliq's Seedance video task API
 * (`/api/v3/contents/generations/tasks`, read from letsfliq.com/docs on
 * 2026-12-07): create returns the task id, a task finishes by itself after
 * about 300 ms with a fixture video link, and the app polls it. `twin-fail` in
 * the request ends in `failed`. Callbacks are not served: the app
 * reads tasks by polling. Images (`/api/v3/images/generations`) answer in the
 * same call with a fixture image link, and `twin-fail` in the request fails.
 */
export function createFliqTwin(options: FliqTwinOptions = {}): Twin {
  const outputBase = options.outputBase ?? DEFAULT_OUTPUT_BASE;
  return defineTwin<FliqState>({
    hosts: FLIQ_HOSTS,
    name: 'fliq',
    routes({ app, state }) {
      app.use('/api/v3/*', async (c, next) => {
        if (isRefused(c.req.header('authorization'))) {
          return c.json(
            errorBody('AuthenticationError', 'The API key is not valid.'),
            401,
          );
        }
        await next();
      });
      app.post('/api/v3/contents/generations/tasks', async (c) => {
        const raw = await c.req.text();
        const body = (() => {
          try {
            return JSON.parse(raw) as Record<string, unknown>;
          } catch {
            return {};
          }
        })();
        if (typeof body.model !== 'string' || !Array.isArray(body.content)) {
          return c.json(
            errorBody(
              'MissingParameter',
              'model and content are required.',
              typeof body.model === 'string' ? 'content' : 'model',
            ),
            400,
          );
        }
        state.counter += 1;
        const id = `cgt-twin${String(state.counter).padStart(6, '0')}`;
        const task: Task = {
          content: null,
          created_at: Math.floor(Date.now() / 1000),
          id,
          model: body.model,
          request: body,
          status: 'queued',
        };
        state.tasks[id] = task;
        const timer = setTimeout(() => {
          if (task.status !== 'queued') {
            return;
          }
          task.status = 'running';
          if (raw.includes(FAIL_WORD)) {
            task.status = 'failed';
            return;
          }
          task.status = 'succeeded';
          task.content = { video_url: `${outputBase}/video.mp4` };
        }, COMPLETE_MS);
        timer.unref();
        return c.json({ id });
      });
      app.get('/api/v3/contents/generations/tasks/:id', (c) => {
        const task = state.tasks[c.req.param('id')];
        if (!task) {
          return c.json(
            errorBody('ResourceNotFound', 'No such task.', 'task_id'),
            404,
          );
        }
        return c.json({
          content: task.content,
          created_at: task.created_at,
          id: task.id,
          model: task.model,
          status: task.status,
        });
      });
      app.post('/api/v3/images/generations', async (c) => {
        const raw = await c.req.text();
        const body = (() => {
          try {
            return JSON.parse(raw) as Record<string, unknown>;
          } catch {
            return {};
          }
        })();
        if (typeof body.model !== 'string' || typeof body.prompt !== 'string') {
          return c.json(
            errorBody(
              'MissingParameter',
              'model and prompt are required.',
              typeof body.model === 'string' ? 'prompt' : 'model',
            ),
            400,
          );
        }
        if (raw.includes(FAIL_WORD)) {
          return c.json(
            errorBody('InternalServiceError', 'The image failed.'),
            500,
          );
        }
        return c.json({
          created: Math.floor(Date.now() / 1000),
          data: [{ size: body.size ?? '2K', url: `${outputBase}/image.png` }],
          model: body.model,
        });
      });
      app.get('/__twin/tasks', (c) =>
        c.json({ data: Object.values(state.tasks) }),
      );
    },
    state: () => ({ counter: 0, tasks: {} }),
  });
}
