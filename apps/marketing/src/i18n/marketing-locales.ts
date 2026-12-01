import { metadata } from '@helpers/media/metadata/metadata.helper';
import {
  DEFAULT_MARKETING_LOCALE,
  LOCALIZED_MARKETING_LOCALES,
  type LocalizedMarketingLocale,
  type MarketingLocale,
} from './locale-codes';

export {
  DEFAULT_MARKETING_LOCALE,
  LOCALIZED_MARKETING_LOCALE_PATTERN,
  LOCALIZED_MARKETING_LOCALES,
  type LocalizedMarketingLocale,
  type MarketingLocale,
} from './locale-codes';

/** `og:locale` value for each language. */
export const MARKETING_OG_LOCALES: Readonly<Record<MarketingLocale, string>> = {
  de: 'de_DE',
  en: 'en_US',
  es: 'es_ES',
  fr: 'fr_FR',
};

/** Endonyms, for a language switcher and for `hreflang` link titles. */
export const MARKETING_LOCALE_LABELS: Readonly<
  Record<MarketingLocale, string>
> = {
  de: 'Deutsch',
  en: 'English',
  es: 'Español',
  fr: 'Français',
};

export type LocalizedPages = Readonly<
  Record<
    string,
    {
      readonly locales: readonly LocalizedMarketingLocale[];
      /** English name, for the site directory. */
      readonly title: string;
    }
  >
>;

/**
 * The pages that exist in another language, and which languages. Only a page
 * listed here is routable under a language prefix, linked with `hreflang` and
 * listed in the sitemap: a language version ships whole or not at all, never
 * as English text under a French URL.
 *
 * Add a path in the same change that adds its translated page.
 */
export const LOCALIZED_PAGES: LocalizedPages = {
  '/': { locales: ['fr', 'de', 'es'], title: 'Home' },
  '/faq': { locales: ['fr', 'de', 'es'], title: 'FAQ' },
  '/pricing': { locales: ['fr', 'de', 'es'], title: 'Pricing' },
};

export function isLocalizedMarketingLocale(
  value: unknown,
): value is LocalizedMarketingLocale {
  return (
    typeof value === 'string' &&
    (LOCALIZED_MARKETING_LOCALES as readonly string[]).includes(value)
  );
}

function normalizePath(path: string): string {
  if (path === '' || path === '/') {
    return '/';
  }
  return path.startsWith('/') ? path : `/${path}`;
}

/** The languages `path` exists in besides English. */
export function localesForPath(
  path: string,
  pages: LocalizedPages = LOCALIZED_PAGES,
): readonly LocalizedMarketingLocale[] {
  return pages[normalizePath(path)]?.locales ?? [];
}

export function isPageLocalized(
  path: string,
  locale: LocalizedMarketingLocale,
  pages: LocalizedPages = LOCALIZED_PAGES,
): boolean {
  return localesForPath(path, pages).includes(locale);
}

/** `/pricing` in English, `/fr/pricing` in French; the root is `/fr`. */
export function localizedPath(path: string, locale: MarketingLocale): string {
  const normalized = normalizePath(path);
  if (locale === DEFAULT_MARKETING_LOCALE) {
    return normalized;
  }
  return normalized === '/' ? `/${locale}` : `/${locale}${normalized}`;
}

/** A link on a translated page goes to its translation when it has one. */
export function localizeHref(href: string, locale: MarketingLocale): string {
  return isLocalizedMarketingLocale(locale) && isPageLocalized(href, locale)
    ? localizedPath(href, locale)
    : href;
}

export function localizedUrl(path: string, locale: MarketingLocale): string {
  return `${metadata.url}${localizedPath(path, locale) === '/' ? '' : localizedPath(path, locale)}`;
}

/**
 * The `hreflang` set for a page, or undefined when it has no other language.
 *
 * Google ignores `hreflang` unless every version lists itself and all the
 * others with absolute URLs, so the same set goes on the English page and on
 * each translation. `x-default` is the English page: it is what a visitor
 * whose language has no version should get.
 */
export function languageAlternates(
  path: string,
  pages: LocalizedPages = LOCALIZED_PAGES,
): Record<string, string> | undefined {
  const locales = localesForPath(path, pages);
  if (locales.length === 0) {
    return undefined;
  }

  return {
    'x-default': localizedUrl(path, DEFAULT_MARKETING_LOCALE),
    en: localizedUrl(path, DEFAULT_MARKETING_LOCALE),
    ...Object.fromEntries(
      locales.map((locale) => [locale, localizedUrl(path, locale)]),
    ),
  };
}

/**
 * Metadata `alternates` for a page in `locale`: its own canonical URL (never
 * the English one, or Google folds the translation into it) plus the language
 * set.
 */
export function localeAlternates(
  path: string,
  locale: MarketingLocale,
  pages: LocalizedPages = LOCALIZED_PAGES,
): { canonical: string; languages?: Record<string, string> } {
  const languages = languageAlternates(path, pages);
  return {
    canonical: localizedUrl(path, locale),
    ...(languages ? { languages } : {}),
  };
}

export interface SitemapEntryLike {
  url: string;
  alternates?: { languages?: Partial<Record<string, string>> };
}

/**
 * Adds the language versions to a sitemap. Every English URL whose page is
 * translated gets `alternates.languages`, and one entry per translation is
 * appended with the same set, which is the sitemap form of `hreflang` that
 * Google accepts in place of link tags.
 */
export function withLanguageVersions<T extends SitemapEntryLike>(
  entries: readonly T[],
  pages: LocalizedPages = LOCALIZED_PAGES,
): T[] {
  const result: T[] = [];
  const translations: T[] = [];

  for (const entry of entries) {
    const path = entry.url.startsWith(metadata.url)
      ? entry.url.slice(metadata.url.length)
      : null;
    const languages =
      path === null ? undefined : languageAlternates(path, pages);

    if (!languages) {
      result.push(entry);
      continue;
    }

    result.push({ ...entry, alternates: { languages } });
    for (const locale of localesForPath(path ?? '/', pages)) {
      translations.push({
        ...entry,
        alternates: { languages },
        url: localizedUrl(path ?? '/', locale),
      });
    }
  }

  return [...result, ...translations];
}
