import { describe, expect, it, vi } from 'vitest';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));

describe('GET /api/consent-region', () => {
  it('asks a visitor in the EEA, UK or Switzerland and never caches the answer', async () => {
    const { GET } = await import('./route');

    const response = await GET(
      new Request('https://app.genfeed.ai/api/consent-region', {
        headers: { 'x-vercel-ip-country': 'DE' },
      }),
    );

    expect(await response.json()).toEqual({ isConsentRequired: true });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('does not ask a visitor elsewhere', async () => {
    const { GET } = await import('./route');

    const response = await GET(
      new Request('https://app.genfeed.ai/api/consent-region', {
        headers: { 'x-vercel-ip-country': 'US' },
      }),
    );

    expect(await response.json()).toEqual({ isConsentRequired: false });
  });
});
