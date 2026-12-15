import { expect, it } from 'vitest';
import {
  CHRISTMAS_FILM,
  FILM_ADDONS,
  FILM_TIERS,
  getEventCurrency,
} from './event-pages.constant';

it('takes Christmas Eve film orders until 24 December, 10:00 CET', () => {
  expect(CHRISTMAS_FILM.cutoff).toBe('2026-12-24T09:00:00Z');
});

it('quotes the published story lengths and add-ons in local cents', () => {
  expect(FILM_TIERS.map((t) => CHRISTMAS_FILM.tiers[t])).toEqual([
    { seconds: 90, scenes: 12, prices: { eur: 3990, usd: 3999 } },
    { seconds: 120, scenes: 16, prices: { eur: 5490, usd: 5499 } },
    { seconds: 180, scenes: 24, prices: { eur: 5990, usd: 5999 } },
  ]);
  for (const locale of ['de', 'es', 'fr', 'en']) {
    const currency = getEventCurrency(locale);
    expect(
      FILM_ADDONS.map((key) => CHRISTMAS_FILM.addons[key][currency]),
    ).toEqual(
      locale === 'en'
        ? [499, 999, 1299, 1499, 2399]
        : [490, 990, 1290, 1490, 2390],
    );
  }
});
