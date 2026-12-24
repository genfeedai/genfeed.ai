import { createSecureServer } from 'node:http2';
import type { AddressInfo } from 'node:net';
import tls from 'node:tls';
import { generateCACertificate } from 'mockttp';
import { getCA } from 'mockttp/dist/util/certificates';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { createApnsTwin } from './index.js';

let engine: TwinsEngine;

beforeAll(async () => {
  engine = await startTwins({ twins: [createApnsTwin()] });
});

afterAll(async () => {
  await engine.close();
});

async function send(host: string, token: string, authorization = 'bearer jwt') {
  const response = await proxiedRequest(
    engine,
    `https://${host}/3/device/${token}`,
    {
      body: JSON.stringify({ aps: { alert: { title: 'Drafts ready' } } }),
      headers: {
        'apns-topic': 'ai.genfeed.mobile',
        authorization,
        'content-type': 'application/json',
      },
      method: 'POST',
    },
  );
  return {
    reason: response.body ? JSON.parse(response.body).reason : null,
    status: response.status,
  };
}

describe('Apple push twin', () => {
  it('accepts a token only on the server it belongs to', async () => {
    const production = 'api.push.apple.com';
    const sandbox = 'api.sandbox.push.apple.com';
    const delivered = { reason: null, status: 200 };
    const bad = { reason: 'BadDeviceToken', status: 400 };

    await expect(send(production, 'aa01')).resolves.toEqual(delivered);
    await expect(send(sandbox, 'aa01')).resolves.toEqual(bad);
    await expect(send(production, 'dev001')).resolves.toEqual(bad);
    await expect(send(sandbox, 'dev001')).resolves.toEqual(delivered);
    await expect(send(production, 'bad001')).resolves.toEqual(bad);
    await expect(send(sandbox, 'bad001')).resolves.toEqual(bad);
  });

  it('reports a removed app and a missing provider token', async () => {
    await expect(send('api.push.apple.com', 'dead01')).resolves.toEqual({
      reason: 'Unregistered',
      status: 410,
    });
    await expect(send('api.push.apple.com', 'aa01', '')).resolves.toEqual({
      reason: 'MissingProviderToken',
      status: 403,
    });
  });
});

// The twin proxy cannot show this, and push stops working without it.
it('runs on a Node whose fetch reaches an HTTP/2-only server, as Apple is', async () => {
  const authority = await generateCACertificate();
  const certificate = await (await getCA(authority)).generateCertificate(
    'localhost',
  );
  const server = createSecureServer({ ...certificate, allowHTTP1: false });
  server.on('stream', (stream, headers) => {
    stream.respond({ ':status': 200, 'x-path': headers[':path'] });
    stream.end();
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const trusted = tls.getCACertificates('default');
  tls.setDefaultCACertificates([...trusted, authority.cert]);
  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`https://localhost:${port}/3/device/aa01`, {
      body: '{}',
      method: 'POST',
    });
    expect(response.headers.get('x-path')).toBe('/3/device/aa01');
  } finally {
    tls.setDefaultCACertificates(trusted);
    server.close();
  }
});
