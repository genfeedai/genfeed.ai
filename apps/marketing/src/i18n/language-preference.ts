import {
  DEFAULT_MARKETING_LOCALE,
  LOCALIZED_MARKETING_LOCALES,
  type LocalizedMarketingLocale,
  type MarketingLocale,
} from './locale-codes';
import type { LanguageVersion } from './locale-pages';

/** The one thing stored: the language the visitor chose, or chose to stay in. */
export const LANGUAGE_PREFERENCE_KEY = 'genfeed.language';

const SUPPORTED: readonly string[] = [
  DEFAULT_MARKETING_LOCALE,
  ...LOCALIZED_MARKETING_LOCALES,
];

function isSupported(value: string): value is MarketingLocale {
  return SUPPORTED.includes(value);
}

/** The language a visitor chose earlier, or null when they never did. */
export function readStoredLanguage(): MarketingLocale | null {
  try {
    const value = window.localStorage.getItem(LANGUAGE_PREFERENCE_KEY);
    return value !== null && isSupported(value) ? value : null;
  } catch {
    return null;
  }
}

/** Remembers a choice. Storage can be blocked; the page works without it. */
export function storeLanguage(locale: MarketingLocale): void {
  try {
    window.localStorage.setItem(LANGUAGE_PREFERENCE_KEY, locale);
  } catch {
    // A private window or blocked storage: the suggestion simply shows again.
  }
}

/**
 * The language the browser ranks first among the ones the site has. A browser
 * listing `en-US` before `fr` means the visitor reads English first, so
 * nothing is suggested.
 */
export function pickBrowserLanguage(
  languages: readonly string[],
): MarketingLocale | null {
  for (const tag of languages) {
    const primary = tag.toLowerCase().split('-')[0] ?? '';
    if (isSupported(primary)) {
      return primary;
    }
  }
  return null;
}

function isLocalized(
  locale: MarketingLocale,
): locale is LocalizedMarketingLocale {
  return (LOCALIZED_MARKETING_LOCALES as readonly string[]).includes(locale);
}

/**
 * The version of this page to suggest, or null. Only a language the page
 * exists in is ever suggested, and never English: English pages are the
 * default, so there is nothing to offer a visitor who already reads them.
 */
export function suggestedVersion(
  languages: readonly string[],
  versions: readonly LanguageVersion[],
): (LanguageVersion & { locale: LocalizedMarketingLocale }) | null {
  const preferred = pickBrowserLanguage(languages);
  if (preferred === null) {
    return null;
  }

  const version = versions.find((item) => item.locale === preferred);
  return version && isLocalized(version.locale)
    ? { ...version, locale: version.locale }
    : null;
}
