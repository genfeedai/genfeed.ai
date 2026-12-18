import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { createDeviceCheckTwin } from './index.js';

let engine: TwinsEngine;
beforeAll(async () => {
  engine = await startTwins({ twins: [createDeviceCheckTwin()] });
});
afterAll(async () => {
  await engine.close();
});

function request(
  token: string,
  bits?: { bit0: boolean; bit1: boolean },
  auth = true,
) {
  return proxiedRequest(
    engine,
    `https://api.devicecheck.apple.com/v1/${bits ? 'update_two_bits' : 'query_two_bits'}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(auth ? { authorization: 'Bearer twin-token' } : {}),
      },
      body: JSON.stringify({
        device_token: token,
        transaction_id: randomUUID(),
        timestamp: Date.now(),
        ...bits,
      }),
    },
  );
}
it('stores both flags independently for each device', async () => {
  expect((await request('phone-a')).body).toBe('Bit State Not Found');
  const bits = { bit0: true, bit1: false };
  expect((await request('phone-a', bits)).status).toBe(200);
  expect(JSON.parse((await request('phone-a')).body)).toEqual(bits);
  expect((await request('phone-b')).body).toBe('Bit State Not Found');
});
it('rejects invalid tokens and unauthenticated updates', async () => {
  expect((await request('twin-invalid-phone')).status).toBe(400);
  expect(
    (await request('phone-c', { bit0: true, bit1: true }, false)).status,
  ).toBe(401);
  expect((await request('phone-c')).body).toBe('Bit State Not Found');
});
