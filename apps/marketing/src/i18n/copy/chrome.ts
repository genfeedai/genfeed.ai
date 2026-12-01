import type { MarketingLocale } from '../locale-codes';
import { CHROME_COPY_DE } from './chrome.de';
import { CHROME_COPY_EN } from './chrome.en';
import { CHROME_COPY_ES } from './chrome.es';
import { CHROME_COPY_FR } from './chrome.fr';
import type { ChromeCopy } from './chrome-types';

/**
 * The words around a page: top bar, footer, consent banner. One typed object
 * per language, so a string added to English is a type error in the others
 * until it is translated.
 */
const CHROME_COPY: Readonly<Record<MarketingLocale, ChromeCopy>> = {
  de: CHROME_COPY_DE,
  en: CHROME_COPY_EN,
  es: CHROME_COPY_ES,
  fr: CHROME_COPY_FR,
};

export function getChromeCopy(locale: MarketingLocale): ChromeCopy {
  return CHROME_COPY[locale];
}
