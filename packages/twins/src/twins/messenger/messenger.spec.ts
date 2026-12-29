import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { createMessengerTwin } from './index.js';

let engine: TwinsEngine;

beforeAll(async () => {
  engine = await startTwins({ twins: [createMessengerTwin()] });
});

afterAll(async () => {
  await engine.close();
});

async function open(url: string) {
  const response = await proxiedRequest(engine, url, { method: 'GET' });
  return { body: JSON.parse(response.body), status: response.status };
}

describe('Messenger twin', () => {
  it('answers a link with the Page and the code it carries', async () => {
    expect(await open('https://m.me/1234567890?ref=abc123')).toEqual({
      body: { page: '1234567890', ref: 'abc123' },
      status: 200,
    });
  });

  it('says when a link carries no code', async () => {
    expect((await open('https://m.me/1234567890')).body.ref).toBeNull();
  });
});
