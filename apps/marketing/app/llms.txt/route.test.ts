import { buildLlmsIndex } from '@data/llms-text.data';
import { describe, expect, it } from 'vitest';
import { GET } from './route';

describe('GET /llms.txt', () => {
  it('serves the compact index as plain text', async () => {
    const response = GET();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(
      'text/plain; charset=utf-8',
    );
    const body = await response.text();
    expect(body).toMatch(/^# Genfeed\.ai\n/);
    expect(body).toBe(buildLlmsIndex());
  });
});
