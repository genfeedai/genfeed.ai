import { describe, expect, it } from 'vitest';
import {
  buildBrowserAuthCallbackURL,
  isSafeBrowserAuthCallbackURL,
  resolveAuthContinuation,
} from './callback';

const ORIGIN = 'https://app.genfeed.ai';
const CONSENT =
  '/oauth/consent?client_id=c1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&state=s1&code_challenge=x1&code_challenge_method=S256&resource=https%3A%2F%2Fmcp.genfeed.ai%2Fmcp';

/**
 * What Better Auth 1.7 does with a magic link's `callbackURL`: it is set on
 * the emailed verify URL, parsed back out of the query, and used as the
 * redirect target as is (1.6 decoded it once more; 1.7 does not, #11795).
 */
function followMagicLink(callbackURL: string): URL {
  const emailed = new URL('https://api.genfeed.ai/v1/auth/magic-link/verify');
  emailed.searchParams.set('callbackURL', callbackURL);
  const parsed = new URL(emailed.toString()).searchParams.get('callbackURL');
  return new URL(parsed ?? '/', ORIGIN);
}

describe('resolveAuthContinuation', () => {
  it.each([
    ['/acme/moonrise/workspace/overview', '/acme/moonrise'],
    ['/acme/~/workspace/overview', '/'],
  ])('opens the home app instead of a bare Overview: %s', (path, home) => {
    expect(resolveAuthContinuation(path)).toBe(home);
  });

  it.each([
    '/acme/moonrise/workspace/overview?settings=brand%2Fprofile',
    '/acme/moonrise/workspace/tasks',
    '/acme/moonrise/library/assets?tab=drafts',
    CONSENT,
  ])('keeps a page with something to do there: %s', (path) => {
    expect(resolveAuthContinuation(path)).toBe(path);
  });
});

describe('buildBrowserAuthCallbackURL (#6268, #11795)', () => {
  it('lands a magic link on the full continuation after the verify redirect', () => {
    const landed = followMagicLink(
      buildBrowserAuthCallbackURL(CONSENT, ORIGIN),
    );

    expect(landed.pathname).toBe('/');
    expect([...landed.searchParams.keys()]).toEqual(['callbackUrl']);
    expect(landed.searchParams.get('callbackUrl')).toBe(CONSENT);
  });

  it('keeps simple continuations and the bare root working', () => {
    expect(
      followMagicLink(
        buildBrowserAuthCallbackURL('/acme/~/settings', ORIGIN),
      ).searchParams.get('callbackUrl'),
    ).toBe('/acme/~/settings');
    expect(buildBrowserAuthCallbackURL('/', ORIGIN)).toBe(`${ORIGIN}/`);
  });

  it('builds a callback the mailer accepts', () => {
    expect(
      isSafeBrowserAuthCallbackURL(
        buildBrowserAuthCallbackURL(CONSENT, ORIGIN),
        ORIGIN,
      ),
    ).toBe(true);
  });
});
