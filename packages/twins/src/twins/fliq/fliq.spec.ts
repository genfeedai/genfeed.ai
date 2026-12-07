import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { createFliqTwin } from './index.js';

const HEADERS = {
  authorization: `Bearer twin-${randomBytes(6).toString('hex')}`,
  'content-type': 'application/json',
};
const TASKS_URL = 'https://api.letsfliq.com/api/v3/contents/generations/tasks';

let engine: TwinsEngine;

beforeAll(async () => {
  engine = await startTwins({ twins: [createFliqTwin()] });
});

afterAll(async () => {
  await engine.close();
});

interface TaskBody {
  id: string;
  status: string;
  content: { video_url: string } | null;
}

async function createTask(prompt: string, headers = HEADERS) {
  return proxiedRequest(engine, TASKS_URL, {
    body: JSON.stringify({
      content: [{ text: prompt, type: 'text' }],
      model: 'dreamina-seedance-2-0-fast-260128',
      resolution: '720p',
    }),
    headers,
    method: 'POST',
  });
}

async function readTask(id: string): Promise<TaskBody> {
  const response = await proxiedRequest(engine, `${TASKS_URL}/${id}`, {
    headers: HEADERS,
  });
  return JSON.parse(response.body) as TaskBody;
}

describe('Fliq twin', () => {
  it('refuses a missing or invalid key', async () => {
    for (const authorization of [undefined, 'Bearer twin-invalid']) {
      const response = await createTask('A sunrise', {
        ...HEADERS,
        ...(authorization ? { authorization } : { authorization: '' }),
      });
      expect(response.status).toBe(401);
    }
  });

  it('refuses a task without a model or content', async () => {
    const response = await proxiedRequest(engine, TASKS_URL, {
      body: JSON.stringify({ resolution: '720p' }),
      headers: HEADERS,
      method: 'POST',
    });

    expect(response.status).toBe(400);
    expect(JSON.parse(response.body).error.param).toBe('model');
  });

  it('finishes a task by itself with a video link', async () => {
    const created = await createTask('A sunrise');
    const { id } = JSON.parse(created.body) as { id: string };

    expect(created.status).toBe(200);
    expect((await readTask(id)).status).toBe('queued');
    await vi.waitFor(async () => {
      const task = await readTask(id);
      expect(task.status).toBe('succeeded');
      expect(task.content?.video_url).toMatch(/\.mp4$/u);
    });
  });

  it('ends a task whose request holds twin-fail as failed', async () => {
    const { id } = JSON.parse((await createTask('twin-fail')).body) as {
      id: string;
    };

    await vi.waitFor(async () =>
      expect((await readTask(id)).status).toBe('failed'),
    );
  });

  it('answers an unknown task with 404', async () => {
    const response = await proxiedRequest(engine, `${TASKS_URL}/cgt-none`, {
      headers: HEADERS,
    });

    expect(response.status).toBe(404);
  });
});
