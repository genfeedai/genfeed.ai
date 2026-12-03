import { describe, expect, it } from 'vitest';
import { normalizeVexqoMetaAd } from './vexqo';

describe('Vexqo compact Meta ads', () => {
  it('retains the library identity and media from every creative group', () => {
    const row = normalizeVexqoMetaAd({
      ad_archive_id: '90071992547409930',
      page_id: '12345',
      page_name: 'Example Sports',
      is_active: false,
      started_at: '2026-11-20T08:00:00Z',
      ended_at: '2026-11-25T08:00:00Z',
      format: 'DCO',
      creatives: [
        { source: 'snapshot', text: 'Weekend sale' },
        {
          source: 'snapshot.cards[0]',
          title: 'Shoes',
          destination_url: 'https://shop.example/shoes',
          images: ['https://cdn.example/shoes.jpg'],
        },
        {
          source: 'snapshot.cards[1]',
          title: 'Jackets',
          videos: ['https://cdn.example/media?id=2&sig=a%2Bb'],
        },
      ],
      extra_assets: { images: [{ url: 'https://cdn.example/extra.jpg' }] },
    });
    expect(row).toMatchObject({
      externalAdId: '90071992547409930',
      externalAccountId: '12345',
      advertiserName: 'Example Sports',
      platform: 'meta',
      isHalted: true,
      bodyText: 'Weekend sale',
      performanceScore: null,
      imageUrls: [
        'https://cdn.example/shoes.jpg',
        'https://cdn.example/extra.jpg',
      ],
      videoUrls: ['https://cdn.example/media?id=2&sig=a%2Bb'],
      archiveUrl: 'https://www.facebook.com/ads/library/?id=90071992547409930',
    });
    // The existing one-row-per-ad contract must not pair one card's title
    // with another card's destination or claim a rendered combination.
    expect(row?.headlineText).toBeUndefined();
    expect(row?.landingPageUrl).toBeUndefined();
    expect(row?.targetingCountries).toBeUndefined();
    expect(row?.estimatedReach).toBeUndefined();
    expect(row?.spend).toBeUndefined();
    expect(row?.impressions).toBeUndefined();
  });

  it('maps one creative without losing explicit false or inventing an end date', () => {
    const row = normalizeVexqoMetaAd({
      ad_archive_id: '123',
      is_active: true,
      ended_at: '2026-11-25',
      creatives: [
        {
          source: 'snapshot',
          title: 'One offer',
          cta: 'Shop now',
          destination_url: 'https://shop.example/',
          videos: ['https://cdn.example/v'],
        },
      ],
    });
    expect(row).toMatchObject({
      headlineText: 'One offer',
      ctaText: 'Shop now',
      landingPageUrl: 'https://shop.example/',
      isHalted: false,
      creativeType: 'video',
    });
    expect(row?.presentationEndDate).toBeUndefined();
  });

  it('rejects rows without exact string IDs and filters unsafe media URLs', () => {
    expect(
      normalizeVexqoMetaAd({ ad_archive_id: Number('90071992547409930') }),
    ).toBeUndefined();
    expect(normalizeVexqoMetaAd({ error: 'unavailable' })).toBeUndefined();
    const row = normalizeVexqoMetaAd({
      ad_archive_id: '42',
      creatives: [
        {
          source: 'snapshot',
          text: '{{product.name}}',
          images: [
            'javascript:alert(1)',
            'https://cdn.example/a.jpg',
            'https://cdn.example/a.jpg',
          ],
        },
      ],
    });
    expect(row?.imageUrls).toEqual(['https://cdn.example/a.jpg']);
    expect(row?.bodyText).toBeUndefined();
    expect(row?.isHalted).toBeUndefined();
  });
});
