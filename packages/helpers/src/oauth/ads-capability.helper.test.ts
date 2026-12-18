import { describe, expect, it } from 'vitest';
import {
  resolveAdsCapability,
  resolveAdsEditCapability,
} from './ads-capability.helper';

const CAPTURED_AT = new Date('2026-12-01T00:00:00.000Z');

describe('resolveAdsCapability', () => {
  it.each([
    {
      expected: 'ok',
      grantedScopes: ['ads_read', 'pages_show_list'],
      grantedScopesCapturedAt: CAPTURED_AT,
      name: 'Facebook grant with ads_read',
    },
    {
      expected: 'reconnect',
      grantedScopes: ['pages_show_list', 'pages_manage_posts'],
      grantedScopesCapturedAt: CAPTURED_AT,
      name: 'Facebook grant for pages only',
    },
    {
      expected: 'unknown',
      grantedScopes: [],
      grantedScopesCapturedAt: null,
      name: 'Facebook grant from before scope capture',
    },
  ])('$name → $expected', ({ expected, ...input }) => {
    expect(resolveAdsCapability({ ...input, platform: 'facebook' })).toBe(
      expected,
    );
  });

  it('has no ads capability for platforms without an ads scope requirement', () => {
    expect(
      resolveAdsCapability({
        grantedScopes: [],
        grantedScopesCapturedAt: CAPTURED_AT,
        platform: 'twitter',
      }),
    ).toBeUndefined();
  });
});

describe('resolveAdsEditCapability', () => {
  it.each([
    {
      expected: 'ok',
      grantedScopes: ['ads_management'],
      grantedScopesCapturedAt: CAPTURED_AT,
      name: 'Facebook grant with ads_management',
    },
    {
      expected: 'reconnect',
      grantedScopes: ['ads_read'],
      grantedScopesCapturedAt: CAPTURED_AT,
      name: 'Facebook grant that may only read ads',
    },
    {
      expected: 'unknown',
      grantedScopes: [],
      grantedScopesCapturedAt: null,
      name: 'Facebook grant from before scope capture',
    },
  ])('$name → $expected', ({ expected, ...input }) => {
    expect(resolveAdsEditCapability({ ...input, platform: 'facebook' })).toBe(
      expected,
    );
  });

  it('has no edit capability for platforms without an ads scope requirement', () => {
    expect(
      resolveAdsEditCapability({
        grantedScopes: [],
        grantedScopesCapturedAt: CAPTURED_AT,
        platform: 'twitter',
      }),
    ).toBeUndefined();
  });
});
