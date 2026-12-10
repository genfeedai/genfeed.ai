import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { get } from 'node:https';
import { createServer } from 'node:net';
import { buffer } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { createProviderTwins, localCdn } from '../../registry.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { readMediaFixtures } from '../storage/fixtures.js';
import { createBeatApiTwin } from './index.js';

const fixturesDirectory = fileURLToPath(
  new URL('../../../fixtures/media/', import.meta.url),
);
const api = 'https://api.beatapi.io/v1';
const headers = {
  authorization: `Bearer twin-${randomUUID()}`,
  'content-type': 'application/json',
};
let engine: TwinsEngine;
beforeAll(async () => {
  engine = await startTwins({
    fixturesDirectory,
    twins: [createBeatApiTwin()],
  });
});
afterAll(async () => {
  await engine.close();
});

async function pollTask(engine: TwinsEngine, id: string, status: string) {
  return vi.waitFor(
    async () => {
      const response = await proxiedRequest(engine, `${api}/tasks/${id}`, {
        headers,
      });
      expect(response.status).toBe(200);
      const { data } = JSON.parse(response.body);
      expect(data).toMatchObject({ id, status });
      return data;
    },
    { timeout: 5000 },
  );
}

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
      const task = await pollTask(engine, data.id, status);
      if (status === 'failed') {
        expect(task.output).toBeNull();
      } else {
        const download = await proxiedRequest(engine, task.output.url);
        expect(download.status).toBe(200);
        expect(download.headers['content-type']).toBe('video/mp4');
        expect(download.body.slice(4, 8)).toBe('ftyp');
        expect(download.body).toContain('mdat');
      }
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

it('downloads the registered BeatAPI output directly from the CLI trusted CDN origin', async () => {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, 'localhost', resolve));
  const { port } = probe.address() as { port: number };
  await new Promise((resolve) => probe.close(resolve));
  const cdn = localCdn(port);
  const registered = await startTwins({
    directListeners: [cdn.listener],
    twins: createProviderTwins({
      apiOrigin: 'http://127.0.0.1:3010',
      cdnOrigin: cdn.origin,
      mediaFixtures: readMediaFixtures(fixturesDirectory),
      replicateWebhookSecret: randomUUID(),
      stripeWebhookSecret: randomUUID(),
    }),
  });
  try {
    const created = await proxiedRequest(registered, `${api}/videos/tasks`, {
      headers,
      method: 'POST',
      body: JSON.stringify({ model: 'seedance-2', prompt: 'Sunrise' }),
    });
    expect(created.status).toBe(201);
    const { output } = await pollTask(
      registered,
      JSON.parse(created.body).data.id,
      'succeeded',
    );
    expect(new URL(output.url).origin).toBe(cdn.origin);
    expect(new URL(output.url).protocol).toBe('https:');
    // The files service connects directly and trusts the CA exported by the CLI.
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      get(output.url, { ca: registered.caCertificate }, resolve).once(
        'error',
        reject,
      );
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('video/mp4');
    expect(await buffer(response)).toEqual(
      readFileSync(
        new URL('../../../fixtures/media/video.mp4', import.meta.url),
      ),
    );
  } finally {
    await registered.close();
  }
});
