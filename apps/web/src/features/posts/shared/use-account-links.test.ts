import { CredentialPlatform } from '@genfeedai/contracts';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAccountLinks } from '@/features/posts/shared/use-account-links';

const orgUrl = vi.hoisted(() => ({
  value: { brandSlug: 'main', orgSlug: 'acme' },
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => orgUrl.value,
}));

describe('useAccountLinks', () => {
  beforeEach(() => {
    orgUrl.value = { brandSlug: 'main', orgSlug: 'acme' };
  });

  it('sends the name to the brand page and the handle to the network profile', () => {
    const { result } = renderHook(() =>
      useAccountLinks({
        externalHandle: '@GenfeedAI',
        platform: CredentialPlatform.TWITTER,
      }),
    );

    expect(result.current).toEqual({
      handleHref: 'https://x.com/GenfeedAI',
      nameHref: '/acme/main/agent?settings=brand%2Fprofile',
    });
  });

  it("prefers the account's own brand over the brand in the URL", () => {
    const { result } = renderHook(() =>
      useAccountLinks({
        brand: { slug: 'shop' },
        externalHandle: 'studio',
        platform: CredentialPlatform.INSTAGRAM,
      }),
    );

    expect(result.current.nameHref).toBe(
      '/acme/shop/agent?settings=brand%2Fprofile',
    );
    expect(result.current.handleHref).toBe('https://www.instagram.com/studio');
  });

  it('has no profile link for an account without a handle', () => {
    const { result } = renderHook(() =>
      useAccountLinks({
        externalHandle: ' ',
        platform: CredentialPlatform.TWITTER,
      }),
    );

    expect(result.current.handleHref).toBeUndefined();
  });

  it('has no brand link when no brand is known', () => {
    orgUrl.value = { brandSlug: '', orgSlug: 'acme' };
    const { result } = renderHook(() =>
      useAccountLinks({
        externalHandle: 'genfeed',
        platform: CredentialPlatform.TIKTOK,
      }),
    );

    expect(result.current.nameHref).toBeUndefined();
    expect(result.current.handleHref).toBe('https://www.tiktok.com/@genfeed');
  });

  it('returns no links without an account', () => {
    const { result } = renderHook(() => useAccountLinks(undefined));

    expect(result.current).toEqual({});
  });
});
