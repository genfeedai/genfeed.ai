import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { createVoyagerTwin } from './index.js';

const HEADERS = {
  authorization: `Bearer twin-${randomBytes(6).toString('hex')}`,
  'content-type': 'application/json',
};
const JOBS_URL = 'https://api.voyager.so/v1/jobs';

let engine: TwinsEngine;

beforeAll(async () => {
  engine = await startTwins({ twins: [createVoyagerTwin()] });
});

afterAll(async () => {
  await engine.close();
});

interface JobBody {
  id: string;
  status: string;
  outputs: { url: string }[];
  error: { code: string; retryable: boolean } | null;
}

async function createJob(
  input: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  const response = await proxiedRequest(engine, JOBS_URL, {
    body: JSON.stringify({
      input,
      model: 'seedance-2-0',
      operation: 'text-to-video',
    }),
    headers: { ...HEADERS, ...headers },
    method: 'POST',
  });
  return {
    body: JSON.parse(response.body) as JobBody,
    status: response.status,
  };
}

async function readJob(id: string, query = ''): Promise<JobBody> {
  const response = await proxiedRequest(engine, `${JOBS_URL}/${id}${query}`, {
    headers: HEADERS,
  });
  return JSON.parse(response.body) as JobBody;
}

describe('Voyager twin', () => {
  it('refuses a missing or invalid key', async () => {
    for (const authorization of [undefined, 'Bearer twin-invalid']) {
      const response = await proxiedRequest(
        engine,
        'https://api.voyager.so/v1/account',
        {
          headers: {
            ...(authorization ? { authorization } : {}),
            'content-type': 'application/json',
          },
        },
      );
      expect(response.status).toBe(401);
    }
  });

  it('accepts a valid key on the account read', async () => {
    const response = await proxiedRequest(
      engine,
      'https://api.voyager.so/v1/account',
      { headers: HEADERS },
    );
    expect(response.status).toBe(200);
  });

  it('queues a job that then succeeds with a fixture URL', async () => {
    const created = await createJob({ prompt: 'a lighthouse' });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('queued');
    const done = await vi.waitFor(
      async () => {
        const job = await readJob(created.body.id);
        if (job.status !== 'succeeded') {
          throw new Error('Not yet.');
        }
        return job;
      },
      { interval: 50, timeout: 10_000 },
    );
    expect(done.outputs[0]?.url).toBe('https://media.example.com/image.png');
  });

  it('returns the finished job when the create holds with Prefer wait', async () => {
    const created = await createJob({ prompt: 'a pier' }, { prefer: 'wait=5' });
    expect(created.status).toBe(200);
    expect(created.body.status).toBe('succeeded');
  });

  it('long-polls a job with ?wait=', async () => {
    const created = await createJob({ prompt: 'a harbour' });
    const job = await readJob(created.body.id, '?wait=5');
    expect(job.status).toBe('succeeded');
  });

  it('replays the same job for the same idempotency key and body', async () => {
    const headers = {
      'idempotency-key': `key-${randomBytes(4).toString('hex')}`,
    };
    const first = await createJob({ prompt: 'a cliff' }, headers);
    const second = await createJob({ prompt: 'a cliff' }, headers);
    expect(second.body.id).toBe(first.body.id);
    const conflict = await createJob({ prompt: 'another' }, headers);
    expect(conflict.status).toBe(409);
  });

  it('fails a job with the fail word as a retryable error', async () => {
    const created = await createJob(
      { prompt: 'twin-fail' },
      { prefer: 'wait=5' },
    );
    expect(created.body.status).toBe('failed');
    expect(created.body.error).toMatchObject({
      code: 'upstream_unavailable',
      retryable: true,
    });
  });

  it('refuses a job with the policy word as content_policy', async () => {
    const created = await createJob(
      { prompt: 'twin-policy' },
      { prefer: 'wait=5' },
    );
    expect(created.body.error).toMatchObject({
      code: 'content_policy',
      retryable: false,
    });
  });

  it('cancels a slow job', async () => {
    const created = await createJob({ prompt: 'twin-slow' });
    const response = await proxiedRequest(
      engine,
      `${JOBS_URL}/${created.body.id}/cancel`,
      { headers: HEADERS, method: 'POST' },
    );
    expect((JSON.parse(response.body) as JobBody).status).toBe('canceled');
  });

  it('answers 404 for an unknown job', async () => {
    const response = await proxiedRequest(engine, `${JOBS_URL}/nope`, {
      headers: HEADERS,
    });
    expect(response.status).toBe(404);
  });
});
