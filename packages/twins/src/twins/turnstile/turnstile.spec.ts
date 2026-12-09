import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { createTurnstileTwin } from './index.js';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

let engine: TwinsEngine;

beforeAll(async () => {
  engine = await startTwins({ twins: [createTurnstileTwin()] });
});

afterAll(async () => {
  await engine.close();
});

function verify(fields: Record<string, string>) {
  return proxiedRequest(engine, VERIFY_URL, {
    body: new URLSearchParams(fields).toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    method: 'POST',
  });
}

describe('Turnstile twin', () => {
  it('accepts a token', async () => {
    const response = await verify({ response: 'twin-token', secret: 's' });

    expect(JSON.parse(response.body)).toEqual({
      'error-codes': [],
      success: true,
    });
  });

  it('refuses a token that starts with twin-invalid', async () => {
    const response = await verify({ response: 'twin-invalid-1', secret: 's' });

    expect(JSON.parse(response.body)).toEqual({
      'error-codes': ['invalid-input-response'],
      success: false,
    });
  });

  it('refuses a check with no secret', async () => {
    const response = await verify({ response: 'twin-token' });

    expect(JSON.parse(response.body).success).toBe(false);
  });
});
