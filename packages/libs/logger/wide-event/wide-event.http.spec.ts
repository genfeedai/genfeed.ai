import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type Request } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enrichWideEvent, recordWideEventError } from './wide-event.context';
import { createWideEventMiddleware } from './wide-event.http';
import type { WideEventRecord } from './wide-event.interface';
import { markSecurityEvent } from './wide-event.security';

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const PARENT_SPAN_ID = '00f067aa0ba902b7';

describe('createWideEventMiddleware', () => {
  let server: Server;
  let baseUrl: string;
  let events: WideEventRecord[];
  let errors: string[];
  let isSlowReaderEntered = false;

  /** Resolves once the response has been sent and the event had its chance to emit. */
  async function request(
    path: string,
    init?: RequestInit,
  ): Promise<{ response: Response; body: string }> {
    const response = await fetch(`${baseUrl}${path}`, init);
    const body = await response.text();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    return { body, response };
  }

  beforeEach(async () => {
    // Pin the baseline sample so ordinary successes are kept.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    events = [];
    errors = [];
    isSlowReaderEntered = false;
    const app = express();
    app.use(
      createWideEventMiddleware({
        describeRequest: (req: Request) => ({
          user: { id: req.header('x-test-user') },
        }),
        // What the API does for its webhook routes.
        classifySecurityEvent: (req) =>
          req.path.startsWith('/v1/webhooks/')
            ? 'webhook_signature_invalid'
            : undefined,
        identity: { service: 'api', version: '1.2.3' },
        redactPath: (path) =>
          path.replace(/\/click\/[^/]+/, '/click/[redacted]'),
        sink: {
          error: (message) => {
            errors.push(message);
            throw new Error('logger failed');
          },
          wideEvent: (event) => events.push(event),
        },
      }),
    );
    app.get('/v1/denied', (_req, res) => {
      res.status(403).json({ error: 'denied' });
    });
    app.get('/v1/unauthorized', (_req, res) => {
      res.status(401).json({ error: 'unauthorized' });
    });
    app.get('/v1/blocked', (_req, res) => {
      markSecurityEvent('outbound_destination_blocked');
      res.status(400).json({ error: 'blocked' });
    });
    for (const provider of ['acme', 'other'])
      app.post(`/v1/webhooks/${provider}`, (_req, res) => {
        res.status(401).json({ error: 'signature' });
      });
    app.get('/v1/health', (_req, res) => {
      res.json({ status: 'ok' });
    });
    app.get('/v1/posts/:id', (req, res) => {
      enrichWideEvent({ post: { id: req.params.id } });
      res.json({ ok: true });
    });
    app.get('/v1/click/:token', (_req, res) => {
      res.json({ ok: true });
    });
    app.get('/v1/missing', (_req, res) => {
      res.status(404).json({ error: 'missing' });
    });
    app.get('/v1/boom', (_req, res) => {
      recordWideEventError(new Error('database unavailable'), { status: 500 });
      res.status(500).json({ error: 'boom' });
    });
    // Never answers: the client hangs up first.
    app.get('/v1/slow-reader', () => {
      isSlowReaderEntered = true;
    });

    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  });

  it('emits exactly one event per request, carrying everything learned along the way', async () => {
    const { response } = await request('/v1/posts/p-1?token=secret', {
      headers: { 'user-agent': 'vitest', 'x-test-user': 'u-7' },
    });

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      duration_ms: expect.any(Number),
      kind: 'http',
      method: 'GET',
      outcome: 'success',
      path: '/v1/posts/p-1',
      post: { id: 'p-1' },
      route: '/v1/posts/:id',
      sample_rate: expect.any(Number),
      service: 'api',
      status_code: 200,
      user: { id: 'u-7' },
      user_agent: 'vitest',
      version: '1.2.3',
    });
    expect(response.headers.get('x-request-id')).toBe(events[0]?.request_id);
  });

  it('records the client address and names a failed auth or access check as a security event', async () => {
    await request('/v1/unauthorized');
    await request('/v1/denied');
    await request('/v1/posts/p-1');

    expect(events[0]).toMatchObject({
      client_ip: expect.stringMatching(/127\.0\.0\.1$/),
      security_event: 'auth_failed',
    });
    expect(events[1]).toMatchObject({ security_event: 'access_denied' });
    expect(events[2]?.security_event).toBeUndefined();
  });

  it('keeps a security event that code named more precisely than its status', async () => {
    await request('/v1/blocked');

    expect(events[0]).toMatchObject({
      security_event: 'outbound_destination_blocked',
      status_code: 400,
    });
  });

  it('reports a webhook that keeps refusing signed deliveries once, and never for unsigned probes', async () => {
    const deliver = async (
      provider: string,
      isSigned: boolean,
      times: number,
    ) => {
      for (let i = 0; i < times; i += 1)
        await request(`/v1/webhooks/${provider}`, {
          headers: isSigned ? { 'x-hub-signature-256': 'sha256=bad' } : {},
          method: 'POST',
        });
    };
    const report = (provider: string) =>
      `Signed webhook deliveries keep being rejected: /v1/webhooks/${provider}`;

    // The sink's error() throws, and every event is still emitted.
    await deliver('acme', true, 3);
    expect(errors).toEqual([report('acme')]);
    expect(events).toHaveLength(3);

    // Enough to spend the log budget for this address.
    await deliver('other', false, 40);
    expect(errors).toEqual([report('acme')]);
    expect(events.length).toBeLessThan(43);

    await deliver('other', true, 5);
    expect(errors).toEqual([report('acme'), report('other')]);
  });

  it('never records query strings, which can carry tokens', async () => {
    await request('/v1/posts/p-1?token=secret');

    expect(JSON.stringify(events[0])).not.toContain('secret');
  });

  it('continues an incoming traceparent and honours a caller request id', async () => {
    await request('/v1/boom', {
      headers: {
        traceparent: `00-${TRACE_ID}-${PARENT_SPAN_ID}-01`,
        'x-request-id': 'caller-req-9',
      },
    });

    expect(events[0]).toMatchObject({
      parent_span_id: PARENT_SPAN_ID,
      request_id: 'caller-req-9',
      trace_id: TRACE_ID,
    });
  });

  it('records a failure with its status and error', async () => {
    await request('/v1/boom');

    expect(events[0]).toMatchObject({
      error: { message: 'database unavailable', status: 500 },
      outcome: 'error',
      status_code: 500,
    });
  });

  it('marks a 404 as the caller’s mistake', async () => {
    await request('/v1/missing');

    // 404s are thinned to the baseline rate, so this event may be sampled out.
    for (const event of events) {
      expect(event).toMatchObject({
        outcome: 'client_error',
        status_code: 404,
      });
    }
  });

  it('redacts secrets that ride in the path', async () => {
    await request('/v1/click/abc123');

    expect(events[0]?.path).toBe('/v1/click/[redacted]');
  });

  it('skips health probes', async () => {
    await request('/v1/health');

    expect(events).toHaveLength(0);
  });

  it('records a client that hung up before the response as aborted', async () => {
    const controller = new AbortController();
    const pending = fetch(`${baseUrl}/v1/slow-reader`, {
      signal: controller.signal,
    }).catch(() => undefined);
    await vi.waitFor(() => expect(isSlowReaderEntered).toBe(true));
    controller.abort();
    await pending;
    await vi.waitFor(() => expect(events).toHaveLength(1));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      client_aborted: true,
      outcome: 'client_error',
      status_code: 499,
    });
  });
});
