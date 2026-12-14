import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { createExpoPushTwin } from './index.js';

const SEND_URL = 'https://exp.host/--/api/v2/push/send';

let engine: TwinsEngine;

beforeAll(async () => {
  engine = await startTwins({ twins: [createExpoPushTwin()] });
});

afterAll(async () => {
  await engine.close();
});

describe('Expo push twin', () => {
  it('returns ok tickets for valid tokens and DeviceNotRegistered for twin-invalid tokens', async () => {
    const response = await proxiedRequest(engine, SEND_URL, {
      body: JSON.stringify([
        {
          body: 'New drafts are ready for review.',
          data: { topic: 'publishing.drafts_ready' },
          title: 'Drafts ready',
          to: 'ExponentPushToken[valid-device-1]',
        },
        {
          body: 'New drafts are ready for review.',
          data: { topic: 'publishing.drafts_ready' },
          title: 'Drafts ready',
          to: 'ExponentPushToken[twin-invalid-1]',
        },
      ]),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({
      data: [
        { id: 'expo-ticket-1', status: 'ok' },
        expect.objectContaining({
          details: { error: 'DeviceNotRegistered' },
          status: 'error',
        }),
      ],
    });
  });
});
