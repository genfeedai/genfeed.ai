import type { Request } from 'express';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createWebhookRejectionMonitor,
  WEBHOOK_REJECTION_WINDOW_MS,
} from './wide-event.webhook-rejection';

const ROUTE = '/v1/webhooks/instagram';

function delivery(
  headers: Record<string, string> = { 'x-hub-signature-256': 'sha256=bad' },
  query: Record<string, string> = {},
): Request {
  return { headers, query } as unknown as Request;
}

describe('createWebhookRejectionMonitor', () => {
  let time: number;
  let errors: unknown[];
  let monitor: ReturnType<typeof createWebhookRejectionMonitor>;

  beforeEach(() => {
    time = 0;
    errors = [];
    monitor = createWebhookRejectionMonitor(
      { error: (message: unknown) => errors.push(message) },
      () => time,
    );
  });

  function reject(request: Request, times: number, route = ROUTE): void {
    for (let i = 0; i < times; i += 1) {
      monitor(request, 'webhook_signature_invalid', route);
      time += 60 * 60 * 1000;
    }
  }

  it('reports once when signed deliveries hours apart keep failing', () => {
    reject(delivery(), 2);
    expect(errors).toEqual([]);

    reject(delivery(), 10);
    expect(errors).toEqual([
      `Signed webhook deliveries keep being rejected: ${ROUTE}`,
    ]);
  });

  it('reports again in the next window while the route is still broken', () => {
    reject(delivery(), 3);
    time += WEBHOOK_REJECTION_WINDOW_MS;
    reject(delivery(), 3);

    expect(errors).toHaveLength(2);
  });

  it('counts each route alone', () => {
    reject(delivery(), 2);
    reject(delivery(), 2, '/v1/webhooks/facebook');

    expect(errors).toEqual([]);
  });

  it('counts a callback that carries our URL token', () => {
    reject(delivery({}, { token: 'old' }), 3);

    expect(errors).toHaveLength(1);
  });

  it.each([
    ['an unsigned probe', delivery({})],
    [
      "Discord's routine bad-signature check",
      delivery({ 'x-signature-ed25519': 'bad' }),
    ],
  ])('ignores %s', (_name, request) => {
    reject(request, 50);

    expect(errors).toEqual([]);
  });

  it('ignores other security events and unrouted requests', () => {
    for (let i = 0; i < 5; i += 1) {
      monitor(delivery(), 'auth_failed', ROUTE);
      monitor(delivery(), 'webhook_signature_invalid', undefined);
    }

    expect(errors).toEqual([]);
  });
});
