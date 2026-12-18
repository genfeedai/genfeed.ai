import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  hasFliqCredentialBinding,
  validateFliqKey,
} from './fliq-key-validation';

describe('Fliq credential binding', () => {
  it('accepts platform jobs and matching organization credentials', () => {
    expect(hasFliqCredentialBinding({})).toBe(true);
    expect(
      hasFliqCredentialBinding({ byokProvider: 'fliq', apiKeyOverride: 'org' }),
    ).toBe(true);
  });

  it.each([
    { byokProvider: 'fliq' },
    { byokProvider: 'fliq', apiKeyOverride: '' },
    { byokProvider: 'fal', apiKeyOverride: 'org' },
    { apiKeyOverride: 'org' },
  ])('rejects missing and mismatched credentials', (request) => {
    expect(hasFliqCredentialBinding(request)).toBe(false);
  });

  it('rejects malformed keys before making a request', async () => {
    expect((await validateFliqKey('invalid\nheader')).isValid).toBe(false);
  });
});

describe('Fliq key validation', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Answers like Fliq: the good key reaches the missing task, others do not. */
  function stubFliq(respond: (authorization: string | null) => Response) {
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) =>
      respond(new Headers(init.headers).get('Authorization')),
    );
  }

  const failure = (status: number, code: string) =>
    Response.json({ error: { code, message: code } }, { status });

  it('accepts a working key and rejects one Fliq does not know', async () => {
    stubFliq((authorization) =>
      authorization === 'Bearer good-key'
        ? failure(404, 'ResourceNotFound')
        : failure(401, 'AuthenticationError'),
    );

    expect(await validateFliqKey('good-key')).toEqual({ isValid: true });
    expect((await validateFliqKey('bad-key')).isValid).toBe(false);
  });

  it.each([
    ['another 404', () => failure(404, 'InvalidEndpoint')],
    ['a rate limit', () => failure(429, 'RateLimitExceeded')],
    ['an outage', () => failure(503, 'ResourceNotFound')],
    ['an unexpected success', () => Response.json({ status: 'succeeded' })],
  ])('does not accept a key on %s', async (_case, respond) => {
    stubFliq(respond);

    expect((await validateFliqKey('good-key')).isValid).toBe(false);
  });
});
