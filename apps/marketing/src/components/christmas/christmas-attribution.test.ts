import { describe, expect, it } from 'vitest';
import {
  discoverGenfeedUrl,
  readEventAttribution,
} from './christmas-attribution';

describe('Christmas attribution', () => {
  it('keeps the ad tags of the landing URL and drops what is absent', () => {
    expect(
      readEventAttribution({
        href: 'https://genfeed.ai/christmas?utm_source=meta&utm_campaign=xmas&fbclid=F1&ref=abc#top',
        search: '?utm_source=meta&utm_campaign=xmas&fbclid=F1&ref=abc',
      }),
    ).toEqual({
      fbclid: 'F1',
      landingUrl:
        'https://genfeed.ai/christmas?utm_source=meta&utm_campaign=xmas&fbclid=F1&ref=abc',
      ref: 'abc',
      utmCampaign: 'xmas',
      utmSource: 'meta',
    });
  });

  it('tags every link to Genfeed with the Christmas source, and a ref only when the visitor had one', () => {
    const plain = new URL(discoverGenfeedUrl('photos'));
    expect(plain.origin).toBe('https://genfeed.ai');
    expect(plain.searchParams.get('utm_source')).toBe('event-christmas');
    expect(plain.searchParams.get('utm_medium')).toBe('photos');
    expect(plain.searchParams.has('ref')).toBe(false);

    const withRef = new URL(discoverGenfeedUrl('landing', 'friend'));
    expect(withRef.searchParams.get('ref')).toBe('friend');
  });
});
