import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { createBeatApiTwin } from './index.js';

const api = 'https://api.beatapi.io/v1';
const headers = {
  authorization: `Bearer twin-${randomUUID()}`,
  'content-type': 'application/json',
};
let engine: TwinsEngine;
beforeAll(async () => {
  engine = await startTwins({ twins: [createBeatApiTwin()] });
});
afterAll(async () => {
  await engine.close();
});

describe('BeatAPI video tasks', () => {
  it.each(['succeeded', 'failed'])(
    'polls an accepted task to %s',
    async (status) => {
      const created = await proxiedRequest(engine, `${api}/videos/tasks`, {
        headers,
        method: 'POST',
        body: JSON.stringify({
          model: 'seedance-2',
          prompt: status === 'failed' ? 'twin-fail' : 'Sunrise',
          duration: 8,
        }),
      });
      expect(created.status).toBe(201);
      const { data } = JSON.parse(created.body);
      expect(data).toMatchObject({ status: 'queued', output: null });
      await vi.waitFor(async () => {
        const poll = await proxiedRequest(engine, `${api}/tasks/${data.id}`, {
          headers,
        });
        expect(poll.status).toBe(200);
        expect(JSON.parse(poll.body).data).toMatchObject({
          id: data.id,
          status,
          output:
            status === 'failed'
              ? null
              : { url: 'https://media.example.com/video.mp4' },
        });
      });
    },
  );
  it('requires a bearer token, a valid body and a known task', async () => {
    expect((await proxiedRequest(engine, `${api}/tasks/unknown`)).status).toBe(
      401,
    );
    expect(
      (await proxiedRequest(engine, `${api}/tasks/unknown`, { headers }))
        .status,
    ).toBe(404);
    expect(
      (
        await proxiedRequest(engine, `${api}/videos/tasks`, {
          headers,
          method: 'POST',
          body: '{}',
        })
      ).status,
    ).toBe(400);
  });
});
