import { AdsChannel, AdsPlatform } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  getDiscoveryCountries,
  getDiscoveryProvider,
} from './ads-discovery.constants';

describe('getDiscoveryProvider', () => {
  it.each([
    ['all', AdsChannel.ALL, 'meta'],
    [AdsPlatform.META, AdsChannel.ALL, 'meta'],
    [AdsPlatform.GOOGLE, AdsChannel.ALL, 'google'],
    [AdsPlatform.GOOGLE, AdsChannel.SEARCH, 'google'],
    [AdsPlatform.GOOGLE, AdsChannel.YOUTUBE, 'youtube'],
    [AdsPlatform.TIKTOK, AdsChannel.ALL, 'tiktok'],
    [AdsPlatform.X, AdsChannel.ALL, null],
  ] as const)('maps %s + %s to %s', (platform, channel, provider) => {
    expect(getDiscoveryProvider(platform, channel)).toBe(provider);
  });
});

describe('getDiscoveryCountries', () => {
  it('limits TikTok to the covered European regions', () => {
    const countries = getDiscoveryCountries(AdsPlatform.TIKTOK);

    expect(countries).toContain('FR');
    expect(countries).not.toContain('US');
  });

  it('offers the wider list for the other archives', () => {
    expect(getDiscoveryCountries(AdsPlatform.META)).toContain('US');
  });
});
