import type { MarketingLocale } from '../locale-codes';
import { CHRISTMAS_COPY_DE } from './christmas.de';
import { CHRISTMAS_COPY_EN } from './christmas.en';
import { CHRISTMAS_COPY_ES } from './christmas.es';
import { CHRISTMAS_COPY_FR } from './christmas.fr';
import type { ChristmasCopy } from './christmas-types';

const FALLBACK: Readonly<Record<MarketingLocale, ChristmasCopy>> = {
  de: CHRISTMAS_COPY_DE,
  en: CHRISTMAS_COPY_EN,
  es: CHRISTMAS_COPY_ES,
  fr: CHRISTMAS_COPY_FR,
};

declare const __CHRISTMAS_PHOTOS__: string;
const COPY: typeof FALLBACK =
  typeof __CHRISTMAS_PHOTOS__ === 'string'
    ? JSON.parse(__CHRISTMAS_PHOTOS__)
    : FALLBACK;

/** The words of the Christmas pages in one language. */
export function getChristmasCopy(locale: MarketingLocale): ChristmasCopy {
  return COPY[locale];
}

/** Fills `{name}` markers in a copy string. Unknown markers are left as written. */
export function fillCopy(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return template.replace(/\{(\w+)\}/g, (marker, name: string) =>
    name in values ? String(values[name]) : marker,
  );
}

/** "1 look", "3 looks": the count words of one language. French counts 0 as singular. */
export function countLabel(
  copy: ChristmasCopy,
  noun: 'looks' | 'photos',
  count: number,
  locale: MarketingLocale,
): string {
  const isOne = count === 1 || (locale === 'fr' && count === 0);
  const template = isOne ? copy.count[`${noun}One`] : copy.count[`${noun}Many`];
  return fillCopy(template, { n: count });
}
