import { defineTwin, type Twin } from '../../twin.js';

export const BEATAPI_HOSTS = ['api.beatapi.io', 'beatapi.io'] as const;
const BEARER_KEY = /^Bearer (?!twin-invalid)\S+$/u;

interface VideoTask {
  id: string;
  prompt: string;
  created: number;
}

export function createBeatApiTwin(options: { outputBase?: string } = {}): Twin {
  const url = `${options.outputBase ?? 'https://media.example.com'}/video.mp4`;
  return defineTwin<{ counter: number; tasks: Record<string, VideoTask> }>({
    hosts: BEATAPI_HOSTS,
    name: 'beatapi',
    state: () => ({ counter: 0, tasks: {} }),
    routes({ app, state }) {
      app.use('/v1/*', async (c, next) => {
        const key = c.req.header('authorization') ?? '';
        if (!BEARER_KEY.test(key))
          return c.json({ error: { code: 'unauthorized' } }, 401);
        await next();
      });
      app.post('/v1/videos/tasks', async (c) => {
        const body = await c.req.json().catch(() => null);
        if (
          !body ||
          typeof body.model !== 'string' ||
          typeof body.prompt !== 'string' ||
          !body.prompt.trim()
        )
          return c.json({ error: { code: 'bad_request' } }, 400);
        const id = `task_twin${++state.counter}`;
        state.tasks[id] = { created: Date.now(), id, prompt: body.prompt };
        return c.json(
          {
            data: { id, status: 'queued', output: null, poll_after_seconds: 1 },
          },
          201,
        );
      });
      app.get('/v1/tasks/:id', (c) => {
        const id = c.req.param('id');
        const task = Object.hasOwn(state.tasks, id)
          ? state.tasks[id]
          : undefined;
        if (!task) return c.json({ error: { code: 'not_found' } }, 404);
        if (Date.now() - task.created < 300)
          return c.json({
            data: {
              id,
              status: 'processing',
              output: null,
              poll_after_seconds: 1,
            },
          });
        if (task.prompt.includes('twin-fail'))
          return c.json({
            data: {
              id,
              status: 'failed',
              output: null,
              error_code: 'generation_failed',
            },
          });
        return c.json({
          data: {
            id,
            status: 'succeeded',
            output: {
              url,
              media: [{ type: 'video', mime_type: 'video/mp4', url }],
            },
          },
        });
      });
    },
  });
}
