import { describe, expect, it } from 'vitest';
import { getProfileSignupHref } from './profile-signup-href';

describe('getProfileSignupHref', () => {
  it('carries the owner referral code to sign-up', () => {
    const url = new URL(getProfileSignupHref('frend2345xyz'));

    expect(url.pathname).toBe('/sign-up');
    expect(url.searchParams.get('ref')).toBe('frend2345xyz');
  });

  it('is a plain sign-up when the owner has no code', () => {
    const url = new URL(getProfileSignupHref(null));

    expect(url.pathname).toBe('/sign-up');
    expect(url.searchParams.has('ref')).toBe(false);
  });

  it('drops a malformed code instead of forwarding it', () => {
    const url = new URL(getProfileSignupHref('NOT A CODE!'));

    expect(url.searchParams.has('ref')).toBe(false);
  });
});
