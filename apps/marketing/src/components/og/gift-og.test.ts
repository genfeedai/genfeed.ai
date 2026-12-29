// @vitest-environment node

import type { ResolvingMetadata } from 'next';
import sharp from 'sharp';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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
          type: 'image/jpeg',
        },
      ]);
    }
  });

  it('leaves the metadata of other pages alone', async () => {
    const value = await createPageMetadataWithCanonical(
      'Example',
      'Example page',
      '/products',
    )({}, parent);
    expect(value.openGraph?.siteName).toBe('Genfeed.ai');
    expect(value.twitter?.title).toBe('Example | Genfeed.ai');
    expect(value.openGraph?.images).toEqual([
      expect.objectContaining({
        url: 'https://genfeed.ai/og/products?v=giants-1',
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
      expect(response.headers.get('content-type')).toBe('image/jpeg');
      expect(
        await sharp(await response.arrayBuffer()).metadata(),
      ).toMatchObject({ format: 'jpeg', width: 1200, height: 630 });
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

describe('a card with a hero picture', () => {
  const image = '/assets/events/example/hero.webp';
  const card = (locale: string, subtitle = 'A film'): GiftPreview => ({
    title: 'Event',
    subtitle,
    locale,
    image,
  });
  const render = (preview: GiftPreview) =>
    createGiftOgHandler(() => preview)(
      new Request('https://genfeed.ai/og/gifts/birthday'),
      { params: Promise.resolve({ path: ['birthday'] }) },
    );
  /** The mean colour of a part of the card. */
  const region = async (
    jpeg: ArrayBuffer,
    [left, top, width, height]: [number, number, number, number],
  ) => {
    const part = await sharp(jpeg)
      .extract({ left, top, width, height })
      .toBuffer();
    const { channels } = await sharp(part).stats();
    return channels.map(({ mean, max }) => ({ mean, max }));
  };
  const answerWith = (response: () => Response | Promise<Response>) => {
    const request = vi.fn(async (_url: URL) => response());
    vi.stubGlobal('fetch', request);
    return request;
  };
  let picture: Uint8Array<ArrayBuffer>;
  beforeAll(async () => {
    picture = new Uint8Array(
      await sharp({
        create: {
          width: 1600,
          height: 1200,
          channels: 3,
          background: '#c02020',
        },
      })
        .webp()
        .toBuffer(),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('fills the whole frame with the picture and puts white words on it', async () => {
    const request = answerWith(() => new Response(picture));
    const response = await render(card('en'));
    expect(String(request.mock.calls[0][0])).toBe(
      `https://cdn.genfeed.ai${image}`,
    );
    expect(response.headers.get('cache-control')).toContain('s-maxage=86400');
    const jpeg = await response.arrayBuffer();
    expect(await sharp(jpeg).metadata()).toMatchObject({
      width: 1200,
      height: 630,
    });
    // Every top corner shows the picture itself, up to the edge.
    for (const left of [0, 1180]) {
      const [red, green] = await region(jpeg, [left, 0, 20, 20]);
      expect(red.mean).toBeGreaterThan(180);
      expect(green.mean).toBeLessThan(50);
    }
    const [, words] = await region(jpeg, [57, 480, 400, 100]);
    expect(words.max).toBeGreaterThan(230);
    const [, empty] = await region(jpeg, [800, 480, 400, 100]);
    expect(empty.max).toBeLessThan(60);
  });
  it.each(['ar', 'he'])(
    'starts the words at the right edge in %s',
    async (locale) => {
      answerWith(() => new Response(picture));
      const jpeg = await (
        await render(card(locale, locale === 'ar' ? 'للعائلة' : 'לילדים'))
      ).arrayBuffer();
      const [, right] = await region(jpeg, [800, 480, 343, 100]);
      const [, left] = await region(jpeg, [57, 480, 400, 100]);
      expect(right.max).toBeGreaterThan(230);
      expect(left.max).toBeLessThan(60);
    },
  );
  it('keeps a very long headline off the top half of the picture', async () => {
    answerWith(() => new Response(picture));
    const jpeg = await (
      await render(card('de', 'Weihnachtsgeschichte für Großeltern '.repeat(8)))
    ).arrayBuffer();
    const [, green] = await region(jpeg, [0, 0, 1200, 300]);
    expect(green.max).toBeLessThan(60);
  });
  it.each([
    ['an error', () => new Response(null, { status: 503 })],
    ['something else than a picture', () => new Response('<html>')],
    ['nothing', () => Promise.reject(new Error('offline'))],
  ])(
    'draws the card and keeps it a minute when the CDN answers %s',
    async (_, answer) => {
      answerWith(answer);
      const response = await render(card('en'));
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe(
        'public, max-age=60, s-maxage=60',
      );
      const drawn = await createGiftOgHandler(() => ({
        ...card('en'),
        image: undefined,
      }))(new Request('https://genfeed.ai/og/gifts/birthday'), {
        params: Promise.resolve({ path: ['birthday'] }),
      });
      expect(
        Buffer.from(await response.arrayBuffer()).equals(
          Buffer.from(await drawn.arrayBuffer()),
        ),
      ).toBe(true);
    },
  );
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
