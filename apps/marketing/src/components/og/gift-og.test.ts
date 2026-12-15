// @vitest-environment node

import type { ResolvingMetadata } from 'next';
import { describe, expect, it } from 'vitest';
import { giftArtwork } from './gift-art';
import { createGiftOgHandler, type GiftPreview } from './gift-og';
import {
  createGiftPageMetadataWithCanonical,
  createPageMetadataWithCanonical,
} from './marketing-metadata';

const parent = Promise.resolve({
  openGraph: { images: ['https://genfeed.ai/og'] },
}) as unknown as ResolvingMetadata;
const title = 'Fête des Mères';
const description = 'Pour maman';
const path = '/fr/mothers-day/mum';

describe('opt-in public gift metadata', () => {
  it('keeps canonical and search metadata while replacing the inherited social cards', async () => {
    const original = await createPageMetadataWithCanonical(
      title,
      description,
      path,
    )({}, parent);
    const result = await createGiftPageMetadataWithCanonical(
      title,
      description,
      path,
    )({}, parent);
    expect(result.alternates).toEqual({
      canonical: 'https://genfeed.ai/fr/mothers-day/mum',
    });
    expect(result.title).toBe(original.title);
    expect(result.description).toBe(original.description);
    expect(result.openGraph?.url).toBe(result.alternates?.canonical);
    expect(result.openGraph?.siteName).toBeUndefined();
    expect(result.twitter).not.toHaveProperty('creator');
    expect(result.twitter).not.toHaveProperty('site');
    for (const social of [result.openGraph, result.twitter]) {
      expect(social?.title).toBe(title);
      expect(social?.description).toBe(description);
      expect(social?.images).toEqual([
        {
          url: 'https://genfeed.ai/og/gifts/fr/mothers-day/mum',
          alt: title,
          width: 1200,
          height: 630,
          type: 'image/png',
        },
      ]);
    }
  });

  it.each([
    '/products',
    '/christmas',
    '/de/christmas/photos',
    '/fr/christmas/mum',
  ])('leaves existing metadata alone for %s', async (publicPath) => {
    const value = await createPageMetadataWithCanonical(
      'Example',
      'Example page',
      publicPath,
    )({}, parent);
    expect(value.openGraph?.siteName).toBe('Genfeed.ai');
    expect(value.twitter?.title).toBe('Example | Genfeed.ai');
    expect(value.openGraph?.images).toEqual([
      expect.objectContaining({
        url:
          publicPath === '/products'
            ? 'https://genfeed.ai/og/products'
            : 'https://genfeed.ai/og',
      }),
    ]);
  });
  it.each([
    [
      '/assets/folder/test.png',
      'https://genfeed.ai/assets/folder/test.png',
      'image/png',
    ],
    [
      'https://cdn.genfeed.ai/assets/cards/a-b.jpg',
      'https://cdn.genfeed.ai/assets/cards/a-b.jpg',
      'image/jpeg',
    ],
  ])('allows static artwork at %s', async (source, url, type) => {
    const value = await createGiftPageMetadataWithCanonical(
      title,
      description,
      path,
      source,
    )({}, parent);
    expect(value.openGraph?.images).toEqual([
      expect.objectContaining({ url, type }),
    ]);
    expect(value.twitter?.images).toEqual(value.openGraph?.images);
  });
  it.each([
    '//other.host/assets/a.jpg',
    'https://cdn.genfeed.ai.evil.test/assets/a.png',
    '/assets/../buyer/a.png',
    '/assets/%2e%2e/a.png',
    '/assets/a.png?token=secret',
    '/assets/a.svg',
    '/og',
  ])('uses the localized renderer for rejected image %s', async (source) => {
    const value = await createGiftPageMetadataWithCanonical(
      title,
      description,
      path,
      source,
    )({}, parent);
    expect(value.twitter?.images).toEqual([
      expect.objectContaining({
        url: 'https://genfeed.ai/og/gifts/fr/mothers-day/mum',
      }),
    ]);
  });
});

const pages: Record<string, GiftPreview> = {
  '/valentines-day': {
    title: 'Valentine’s Day',
    subtitle: 'Love & friendship',
    locale: 'en',
  },
  '/fr/valentines-day/partner': {
    title: 'Saint-Valentin',
    subtitle: 'Pour toi',
    locale: 'fr',
  },
  '/de/birthday/photos': {
    title: 'Geburtstag',
    subtitle: 'Fotos',
    locale: 'de',
  },
  '/ar/eid-al-fitr': { title: 'عيد الفطر', subtitle: 'للعائلة', locale: 'ar' },
  '/he/hanukkah': { title: 'חנוכה', subtitle: 'לילדים', locale: 'he' },
  '/hi/diwali': { title: 'दीपावली', subtitle: 'परिवार के लिए', locale: 'hi' },
  '/ta/diwali': { title: 'தீபாவளி', subtitle: 'பெற்றோருக்கு', locale: 'ta' },
  '/es/gifts': { title: 'Regalos', subtitle: 'Para ti', locale: 'es' },
};
const get = createGiftOgHandler((key) => pages[key] ?? null);
function request(page: string, query = '') {
  return get(new Request(`https://genfeed.ai/og/gifts${page}${query}`), {
    params: Promise.resolve({ path: page.slice(1).split('/') }),
  });
}
describe('public gift image route', () => {
  it.each([
    '/unknown',
    '/birthday/photos/token',
    '/fr/birthday/film/token',
    '/../private',
    '/birthday/thanks',
    '/birthday/start',
    '/christmas',
  ])('rejects unpublished path %s', async (key) => {
    expect((await request(key)).status).toBe(404);
  });
  it.each(Object.keys(pages))(
    'renders %s with local artwork and fonts',
    async (key) => {
      const response = await request(key);
      expect(response.headers.get('content-type')).toBe('image/png');
      const png = Buffer.from(await response.arrayBuffer());
      expect(png.readUInt32BE(16)).toBe(1200);
      expect(png.readUInt32BE(20)).toBe(630);
    },
  );
  it('cannot put query text on a card', async () => {
    const image = async (query: string) =>
      Buffer.from(
        await (await request('/valentines-day', query)).arrayBuffer(),
      );
    expect((await image('?title=private')).equals(await image(''))).toBe(true);
  });
});

it('has distinct illustrations for the hub and every supported occasion', () => {
  const slugs = [
    'gifts',
    'valentines-day',
    'birthday',
    'anniversary',
    'wedding',
    'new-baby',
    'pet-memorial',
    'retirement',
    'mothers-day',
    'fathers-day',
    'easter',
    'hanukkah',
    'diwali',
    'eid-al-fitr',
    'eid-al-adha',
    'thanksgiving-ca',
    'thanksgiving',
  ];
  const artwork = slugs.map((slug) =>
    giftArtwork(slug, undefined, false).toString(),
  );
  expect(new Set(artwork).size).toBe(slugs.length);
  expect(artwork.join('')).not.toMatch(/genfeed|<image|<text/i);
});

it('distinguishes recipient and photo artwork independently of the caption', () => {
  const variants = ['partner', 'friends', 'abroad', 'photos'];
  expect(
    new Set(
      variants.map((subject) =>
        giftArtwork('valentines-day', subject, false).toString(),
      ),
    ).size,
  ).toBe(variants.length);
});
