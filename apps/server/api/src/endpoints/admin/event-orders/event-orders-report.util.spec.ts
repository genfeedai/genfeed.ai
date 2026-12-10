import {
  isPaidTier,
  pickBestTier,
  readEventAttribution,
  resolveConversionStage,
} from '@api/endpoints/admin/event-orders/event-orders-report.util';
import { describe, expect, it } from 'vitest';

describe('readEventAttribution', () => {
  it('keeps the known tags and drops everything else', () => {
    expect(
      readEventAttribution({
        fbclid: 'abc',
        secret: 'x',
        utmCampaign: 'xmas-1',
        utmSource: 42,
      }),
    ).toEqual({ fbclid: 'abc', utmCampaign: 'xmas-1' });
  });

  it('keeps a landing URL the checkout stored in full', () => {
    const landingUrl = `https://genfeed.ai/christmas?${'a'.repeat(600)}`;

    expect(readEventAttribution({ landingUrl }).landingUrl).toBe(landingUrl);
  });

  it('returns an empty object for anything that is not an object', () => {
    expect(readEventAttribution(null)).toEqual({});
    expect(readEventAttribution('x')).toEqual({});
    expect(readEventAttribution(['utmCampaign'])).toEqual({});
  });
});

describe('conversion stage', () => {
  it('is none without an account', () => {
    expect(resolveConversionStage(false, [])).toBe('none');
  });

  it('is account while every organization is on the free plan or has none', () => {
    expect(resolveConversionStage(true, [])).toBe('account');
    expect(resolveConversionStage(true, [null, 'free'])).toBe('account');
  });

  it('is paid when any organization is on a paid plan', () => {
    expect(resolveConversionStage(true, ['free', 'pro'])).toBe('paid');
  });

  it('treats an empty or free tier as not paid', () => {
    expect(isPaidTier(null)).toBe(false);
    expect(isPaidTier('')).toBe(false);
    expect(isPaidTier('FREE')).toBe(false);
    expect(isPaidTier('creator')).toBe(true);
  });

  it('shows the strongest plan', () => {
    expect(pickBestTier(['free', 'creator', 'scale', 'pro'])).toBe('scale');
    expect(pickBestTier([null, 'free'])).toBe('free');
    expect(pickBestTier([])).toBeNull();
  });
});
