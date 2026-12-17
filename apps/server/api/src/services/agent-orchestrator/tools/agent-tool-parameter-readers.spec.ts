import {
  readAdsChannel,
  readAdsPlatform,
  readAdsSource,
} from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import {
  AdsChannel,
  AdsPlatform,
  adsChannelValues,
  adsResearchPlatformValues,
} from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';

/**
 * `readAdsPlatform` is the gate on `get_ads_research` / `get_ad_research_detail`
 * — a platform it rejects is silently dropped from the filters, so the tool
 * answers about the wrong platform instead of erroring. It must accept exactly
 * the `AdsPlatform` product-channel enum.
 */
describe('readAdsPlatform', () => {
  it.each(adsResearchPlatformValues)('accepts %s', (platform) => {
    expect(readAdsPlatform(platform)).toBe(platform);
  });

  it('accepts AdsPlatform.GOOGLE, not CredentialPlatform.GOOGLE_ADS', () => {
    expect(readAdsPlatform(AdsPlatform.GOOGLE)).toBe(AdsPlatform.GOOGLE);
    expect(readAdsPlatform('google_ads')).toBeUndefined();
  });

  it.each([
    'tiktok_ads',
    'TikTok',
    'facebook',
    'linkedin',
    '',
    undefined,
    null,
    42,
  ])('rejects %s', (value) => {
    expect(readAdsPlatform(value)).toBeUndefined();
  });
});

describe('readAdsSource', () => {
  it.each(['public', 'my_accounts', 'all'])('accepts %s', (source) => {
    expect(readAdsSource(source)).toBe(source);
  });

  it('rejects an unknown source', () => {
    expect(readAdsSource('connected')).toBeUndefined();
  });
});

describe('readAdsChannel', () => {
  it.each(adsChannelValues)('accepts %s', (channel) => {
    expect(readAdsChannel(channel)).toBe(channel);
  });

  it('accepts AdsChannel.YOUTUBE as youtube inventory, not CredentialPlatform', () => {
    expect(readAdsChannel(AdsChannel.YOUTUBE)).toBe(AdsChannel.YOUTUBE);
  });

  it('rejects an unknown channel', () => {
    expect(readAdsChannel('shopping')).toBeUndefined();
  });
});
