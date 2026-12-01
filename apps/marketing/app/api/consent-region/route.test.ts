import { describe, expect, it } from 'vitest';
import { GET } from './route';

async function ask(country?: string, origin = 'https://genfeed.ai') {
  const response = GET(
    new Request(`${origin}/api/consent-region`, {
      headers: country ? { 'x-vercel-ip-country': country } : {},
    }),
  );
  return {
    body: await response.json(),
    cache: response.headers.get('Cache-Control'),
  };
}

describe('GET /api/consent-region', () => {
  it('asks for consent in the EEA, UK and Switzerland, and never caches the answer', async () => {
    expect(await ask('MT')).toEqual({
      body: { isConsentRequired: true },
      cache: 'no-store',
    });
  });

  it('does not ask elsewhere', async () => {
    expect((await ask('US')).body).toEqual({ isConsentRequired: false });
  });

  it('never asks off the hosted domain', async () => {
    expect((await ask('DE', 'http://localhost:3000')).body).toEqual({
      isConsentRequired: false,
    });
  });

  it('asks when no country is known', async () => {
    expect((await ask()).body).toEqual({ isConsentRequired: true });
  });
});
