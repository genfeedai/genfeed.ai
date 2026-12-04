import { createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { createReplicateTwin } from './index.js';

const SECRET = `whsec_${randomBytes(24).toString('base64')}`;
const JSON_HEADERS = {
  authorization: `Bearer twin-${randomBytes(6).toString('hex')}`,
  'content-type': 'application/json',
};
const MODEL_URL =
  'https://api.replicate.com/v1/models/black-forest-labs/flux-schnell/predictions';

interface Received {
  headers: http.IncomingHttpHeaders;
  body: string;
}

let engine: TwinsEngine;
let receiver: http.Server;
let hookUrl: string;
const received: Received[] = [];

beforeAll(async () => {
  engine = await startTwins({
    twins: [createReplicateTwin({ webhookSecret: SECRET })],
  });
  receiver = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      received.push({
        body: Buffer.concat(chunks).toString('utf8'),
        headers: request.headers,
      });
      response.end('ok');
    });
  });
  await new Promise<void>((resolve) =>
    receiver.listen(0, '127.0.0.1', resolve),
  );
  hookUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;
});

afterAll(async () => {
  await engine.close();
  receiver.close();
});

function create(
  input: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return proxiedRequest(engine, MODEL_URL, {
    body: JSON.stringify({ input, ...extra }),
    headers: JSON_HEADERS,
    method: 'POST',
  });
}

async function until<T>(
  read: () => Promise<T | undefined> | T | undefined,
): Promise<T> {
  return vi.waitFor(
    async () => {
      const value = await read();
      if (value === undefined) {
        throw new Error('Not yet.');
      }
      return value;
    },
    { interval: 50, timeout: 10_000 },
  );
}

async function fetchPrediction(id: string) {
  const response = await proxiedRequest(
    engine,
    `https://api.replicate.com/v1/predictions/${id}`,
    { headers: JSON_HEADERS },
  );
  return JSON.parse(response.body) as {
    status: string;
    output: string[] | null;
    error: string | null;
  };
}

describe('Replicate twin', () => {
  it('refuses a missing or invalid key', async () => {
    const missing = await proxiedRequest(engine, MODEL_URL, {
      body: '{}',
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });
    expect(missing.status).toBe(401);
    const invalid = await proxiedRequest(engine, MODEL_URL, {
      body: '{}',
      headers: { ...JSON_HEADERS, authorization: 'Bearer twin-invalid' },
      method: 'POST',
    });
    expect(invalid.status).toBe(401);
  });

  it('starts a prediction that then succeeds with a fixture URL', async () => {
    const response = await create({ prompt: 'a lighthouse' });
    expect(response.status).toBe(201);
    const created = JSON.parse(response.body) as { id: string; status: string };
    expect(created.status).toBe('starting');
    const done = await until(async () => {
      const prediction = await fetchPrediction(created.id);
      return prediction.status === 'succeeded' ? prediction : undefined;
    });
    expect(done.output).toEqual(['https://media.example.com/image.png']);
  });

  it('answers 404 for an unknown prediction', async () => {
    const response = await proxiedRequest(
      engine,
      'https://api.replicate.com/v1/predictions/nope',
      { headers: JSON_HEADERS },
    );
    expect(response.status).toBe(404);
  });

  it('fails a prediction whose input holds the fail word', async () => {
    const created = JSON.parse(
      (await create({ prompt: 'twin-fail please' })).body,
    ) as { id: string };
    const failed = await until(async () => {
      const prediction = await fetchPrediction(created.id);
      return prediction.status === 'failed' ? prediction : undefined;
    });
    expect(failed.error).toBeTruthy();
    expect(failed.output).toBeNull();
  });

  it('cancels a slow prediction', async () => {
    const created = JSON.parse(
      (await create({ prompt: 'twin-slow please' })).body,
    ) as { id: string };
    expect((await fetchPrediction(created.id)).status).not.toBe('succeeded');
    await proxiedRequest(
      engine,
      `https://api.replicate.com/v1/predictions/${created.id}/cancel`,
      { headers: JSON_HEADERS, method: 'POST' },
    );
    expect((await fetchPrediction(created.id)).status).toBe('canceled');
  });

  it('posts a webhook signed the way the SDK checks it', async () => {
    const created = JSON.parse(
      (
        await create(
          { prompt: 'hook' },
          { webhook: hookUrl, webhook_events_filter: ['completed'] },
        )
      ).body,
    ) as { id: string };
    const delivery = await until(() =>
      received.find((entry) => entry.body.includes(created.id)),
    );
    const id = String(delivery.headers['webhook-id']);
    const timestamp = String(delivery.headers['webhook-timestamp']);
    const expected = createHmac(
      'sha256',
      Buffer.from(SECRET.slice('whsec_'.length), 'base64'),
    )
      .update(`${id}.${timestamp}.${delivery.body}`)
      .digest('base64');
    expect(delivery.headers['webhook-signature']).toBe(`v1,${expected}`);
    expect(JSON.parse(delivery.body).status).toBe('succeeded');
  });
});
