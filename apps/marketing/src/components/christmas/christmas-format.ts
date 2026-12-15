import {
  CHRISTMAS_FILM,
  type EventCurrency,
  type EventFilmConfig,
  type EventLook,
  type EventPack,
  type EventPageConfig,
  FILM_TIERS,
  type FilmTier,
  findEventPack,
  getEventCurrency,
  getEventPackMaxLooks,
  getEventPacks,
} from '@genfeedai/contracts/constants';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';

export function filmDuration(key: FilmTier) {
  const seconds = CHRISTMAS_FILM.tiers[key].seconds;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const INTL_LOCALES: Record<MarketingLocale, string> = {
  de: 'de-DE',
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
};

/** `$2.99` on the English page, `2,99 €` on the French one: the amount is already in the page's own currency. */
export function formatPrice(cents: number, locale: MarketingLocale): string {
  return new Intl.NumberFormat(INTL_LOCALES[locale], {
    currency: getEventCurrency(locale),
    style: 'currency',
  }).format(cents / 100);
}

/** What an event's shortest film costs: the price an offer opens with. */
export function filmFromPrice(
  { tiers }: Pick<EventFilmConfig, 'tiers'>,
  locale: MarketingLocale,
): string {
  const currency = getEventCurrency(locale);
  return formatPrice(
    Math.min(...FILM_TIERS.map((key) => tiers[key].prices[currency])),
    locale,
  );
}

/** The pack most buyers are pointed to: it carries the "most popular" tag and is chosen first. */
export const MOST_POPULAR_PACK_PHOTOS = 3;

/** The packs sold on this page: dollars on the English page, euros on the French, German and Spanish ones. */
export function packsFor(
  config: EventPageConfig,
  locale: MarketingLocale,
): readonly EventPack[] {
  return getEventPacks(config, getEventCurrency(locale));
}

/** What a pack of `photos` costs, from the config the API served. */
export function packPrice(
  config: EventPageConfig,
  photos: number,
  locale: MarketingLocale,
): string {
  const pack = findEventPack(config, photos, getEventCurrency(locale));
  return pack ? formatPrice(pack.cents, locale) : '';
}

/** A pack's price and currency for the ad platforms, in whole units; none when the pack is not sold. */
export function packValue(
  config: EventPageConfig,
  photos: number,
  locale: MarketingLocale,
): { currency: EventCurrency; value: number } | undefined {
  const currency = getEventCurrency(locale);
  const pack = findEventPack(config, photos, currency);
  return pack ? { currency, value: pack.cents / 100 } : undefined;
}

/** Most looks a pack of `photos` can cover. */
export function maxLooksFor(
  config: EventPageConfig,
  photos: number,
  locale: MarketingLocale,
): number {
  const pack = findEventPack(config, photos, getEventCurrency(locale));
  return pack ? getEventPackMaxLooks(config, pack) : 1;
}

/** The look's name and line in the page language; a look this copy does not know keeps the API's English. */
export function lookText(
  copy: ChristmasCopy,
  look: Pick<EventLook, 'description' | 'key' | 'label'>,
): { description: string; label: string } {
  return (
    copy.looks.items[look.key] ?? {
      description: look.description,
      label: look.label,
    }
  );
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const PHOTO_MAX_BYTES = 10 * 1024 * 1024;

export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
