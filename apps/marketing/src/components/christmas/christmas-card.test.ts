// @vitest-environment node

import { CHRISTMAS_RECIPIENTS } from '@genfeedai/contracts/constants';
import type { ResolvingMetadata } from 'next';
import { describe, expect, it } from 'vitest';
import { resolveChristmasCard } from './christmas-card';
import {
  buildChristmasMetadata,
  buildChristmasPhotosMetadata,
} from './christmas-page-data';

const parent = Promise.resolve({
  openGraph: { images: ['https://genfeed.ai/og'] },
}) as unknown as ResolvingMetadata;
const events = {
  en: 'Christmas',
  de: 'Weihnachten',
  fr: 'Noël',
  es: 'Navidad',
} as const;
const locales = Object.keys(events) as (keyof typeof events)[];
const pages = locales.flatMap((locale) => [
  { locale, path: '', build: () => buildChristmasMetadata(locale) },
  {
    locale,
    path: '/photos',
    build: () => buildChristmasPhotosMetadata(locale),
  },
  ...CHRISTMAS_RECIPIENTS.map((recipient) => ({
    locale,
    path: `/${recipient}`,
    build: () => buildChristmasMetadata(locale, recipient),
  })),
]);

describe('Christmas social cards', () => {
  it.each(pages)(
    'shows the event and not the site for $locale $path',
    async ({ locale, path, build }) => {
      const publicPath = `${locale === 'en' ? '' : `/${locale}`}/christmas${path}`;
      const { alternates, openGraph, twitter } = await build()({}, parent);
      expect(alternates?.canonical).toBe(`https://genfeed.ai${publicPath}`);
      expect(alternates?.languages).toMatchObject({
        de: `https://genfeed.ai/de/christmas${path}`,
      });
      expect(openGraph).toMatchObject({
        alternateLocale: expect.any(Array),
        locale: expect.stringMatching(new RegExp(`^${locale}`)),
      });
      for (const social of [openGraph, twitter]) {
        expect(JSON.stringify(social?.title)).not.toMatch(/genfeed/i);
        expect(social?.description).not.toMatch(/genfeed/i);
        expect(social?.images).toEqual([
          expect.objectContaining({
            type: 'image/jpeg',
            url: `https://genfeed.ai/og/gifts${publicPath}`,
          }),
        ]);
      }
      expect(openGraph?.siteName).toBeUndefined();
      expect(twitter).not.toHaveProperty('creator');

      const card = resolveChristmasCard(publicPath);
      expect(card).toMatchObject({ locale, title: events[locale] });
      expect(card?.subtitle).toBeTruthy();
      expect(card?.subtitle).not.toMatch(/genfeed/i);
      expect(card?.image).toMatch(/\/assets\/.+\.webp$/);
    },
  );
  it.each([
    '/christmas/start',
    '/christmas/thanks',
    '/christmas/film/token',
    '/it/christmas',
    '/en/christmas',
    '/birthday',
  ])('has no card for %s', (path) => {
    expect(resolveChristmasCard(path)).toBeNull();
  });
});
