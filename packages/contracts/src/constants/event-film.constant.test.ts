import { expect, it } from 'vitest';
import {
  CHRISTMAS_FILM,
  EVENT_PAGES,
  FILM_ORDER_ADDONS,
  FILM_TIERS,
  FILM_TYPES,
  filmOffered,
  filmTypeFor,
  getEventCurrency,
  VALENTINES_FILM,
} from './event-pages.constant';

it('takes Christmas Eve film orders until 24 December, 10:00 CET', () => {
  expect(CHRISTMAS_FILM.cutoff).toBe('2026-12-24T09:00:00Z');
});

it('quotes the published story lengths and add-ons in local cents', () => {
  expect(FILM_TIERS.map((t) => CHRISTMAS_FILM.tiers[t])).toEqual([
    {
      seconds: 90,
      scenes: 12,
      prices: { eur: 3990, usd: 3999 },
      formatPrices: { eur: 1990, usd: 1999 },
    },
    {
      seconds: 120,
      scenes: 16,
      prices: { eur: 4990, usd: 4999 },
      formatPrices: { eur: 2490, usd: 2499 },
    },
    {
      seconds: 180,
      scenes: 24,
      prices: { eur: 5990, usd: 5999 },
      formatPrices: { eur: 3490, usd: 3499 },
    },
  ]);
  for (const locale of ['de', 'es', 'fr', 'en']) {
    const currency = getEventCurrency(locale);
    expect(
      FILM_ORDER_ADDONS.map((key) => CHRISTMAS_FILM.addons[key][currency]),
    ).toEqual(
      locale === 'en'
        ? [499, 999, 1299, 1499, 2399]
        : [490, 990, 1290, 1490, 2390],
    );
  }
});

it('sells Valentine’s films at the Christmas prices, without the kids’ film', () => {
  expect(VALENTINES_FILM.tiers).toEqual(CHRISTMAS_FILM.tiers);
  expect(VALENTINES_FILM.addons).toEqual(CHRISTMAS_FILM.addons);
  expect(VALENTINES_FILM.cutoff).toBe('2027-02-13T11:00:00Z');
  expect(
    FILM_TYPES.filter((type) => filmOffered(VALENTINES_FILM, type, 'partner')),
  ).toEqual(['couple', 'two-adults']);
});

it('offers each event only its own recipients', () => {
  expect(filmOffered(VALENTINES_FILM, 'couple', 'abroad')).toBe(true);
  expect(filmOffered(VALENTINES_FILM, 'couple', 'kids')).toBe(false);
  expect(filmOffered(CHRISTMAS_FILM, 'couple', 'abroad')).toBe(false);
  expect(filmOffered(CHRISTMAS_FILM, 'kids', 'kids')).toBe(true);
});

it('sells every other occasion at the Christmas prices with no arrival date', () => {
  const { christmas, 'valentines-day': valentines, ...rest } = EVENT_PAGES;
  expect([christmas.film.cutoff, valentines.film.cutoff]).not.toContain(null);
  expect(Object.keys(rest)).toHaveLength(15);
  for (const [slug, page] of Object.entries(rest)) {
    expect(page.slug).toBe(slug);
    expect(page.film).toMatchObject({
      addons: CHRISTMAS_FILM.addons,
      cutoff: null,
      presetPrefix: `${slug}-film`,
      tiers: CHRISTMAS_FILM.tiers,
    });
    expect(page.pricing.prices).toEqual({ eur: [], usd: [] });
  }
});

it('sells the film that suits each recipient, and no film nobody needs', () => {
  for (const { film } of Object.values(EVENT_PAGES)) {
    const suited = film.recipients.map(filmTypeFor);
    expect(new Set(film.types)).toEqual(new Set(suited));
  }
  expect(EVENT_PAGES.easter.film.types).toEqual(['two-adults', 'kids']);
  expect(EVENT_PAGES.wedding.film.types).toEqual(['couple', 'two-adults']);
  expect(EVENT_PAGES['pet-memorial'].film.types).toEqual(['two-adults']);
});
