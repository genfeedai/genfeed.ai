/*
 * The part of the language routing a browser bundle may import: no metadata
 * helper, so the top bar and the banner do not carry it.
 */
import {
  DEFAULT_MARKETING_LOCALE,
  LOCALIZED_MARKETING_LOCALES,
  type LocalizedMarketingLocale,
  type MarketingLocale,
} from './locale-codes';
import { LOCALE_ROUTE_PREFIX } from './locale-routes';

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
const ALL_LANGUAGES = ['fr', 'de', 'es'] as const;

export const christmasDirectory = {
  '/christmas': 'Christmas films',
  '/christmas/photos': 'Christmas photos',
  '/christmas/partner': 'Christmas film for your partner',
  '/christmas/kids': 'Christmas film for kids',
  '/christmas/mum': 'Christmas film for mum',
  '/christmas/parents': 'Christmas film for parents',
  '/christmas/grandparents': 'Christmas film for grandparents',
  '/christmas/everything': 'Christmas film for someone who has everything',
};
declare const __CHRISTMAS_DIRECTORY__: string;
const titles: typeof christmasDirectory =
  typeof __CHRISTMAS_DIRECTORY__ === 'string'
    ? JSON.parse(__CHRISTMAS_DIRECTORY__)
    : christmasDirectory;

export const LOCALIZED_PAGES: LocalizedPages = {
  '/': { locales: ['fr', 'de', 'es'], title: 'Home' },
  '/agent': { locales: ['fr', 'de', 'es'], title: 'Agent' },
  '/chatgpt': { locales: ALL_LANGUAGES, title: 'ChatGPT' },
  '/christmas': { locales: ALL_LANGUAGES, title: titles['/christmas'] },
  '/christmas/photos': {
    locales: ALL_LANGUAGES,
    title: titles['/christmas/photos'],
  },
  '/christmas/partner': {
    locales: ALL_LANGUAGES,
    title: titles['/christmas/partner'],
  },
  '/christmas/kids': {
    locales: ALL_LANGUAGES,
    title: titles['/christmas/kids'],
  },
  '/christmas/mum': { locales: ALL_LANGUAGES, title: titles['/christmas/mum'] },
  '/christmas/parents': {
    locales: ALL_LANGUAGES,
    title: titles['/christmas/parents'],
  },
  '/christmas/grandparents': {
    locales: ALL_LANGUAGES,
    title: titles['/christmas/grandparents'],
  },
  '/christmas/everything': {
    locales: ALL_LANGUAGES,
    title: titles['/christmas/everything'],
  },
  '/claude': { locales: ALL_LANGUAGES, title: 'Claude' },
  '/claude-code': { locales: ALL_LANGUAGES, title: 'Claude Code' },
  '/claude-cowork': { locales: ALL_LANGUAGES, title: 'Claude Cowork' },
  '/codex': { locales: ALL_LANGUAGES, title: 'Codex' },
  '/cursor': { locales: ALL_LANGUAGES, title: 'Cursor' },
  '/gemini': { locales: ALL_LANGUAGES, title: 'Gemini CLI' },
  '/grok': { locales: ALL_LANGUAGES, title: 'Grok' },
  '/grok-bot': { locales: ALL_LANGUAGES, title: 'Grok Bot' },
  '/hermes': { locales: ALL_LANGUAGES, title: 'Hermes' },
  '/faq': { locales: ['fr', 'de', 'es'], title: 'FAQ' },
  '/features': { locales: ['fr', 'de', 'es'], title: 'Features' },
  '/muse': { locales: ALL_LANGUAGES, title: 'Meta Muse' },
  '/openclaw': { locales: ALL_LANGUAGES, title: 'OpenClaw' },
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

/**
 * The address a visitor sees. While a translated page is prerendered,
 * `usePathname()` returns the internal `/locales/fr/pricing`; in the browser it
 * returns `/fr/pricing`. Rendering from the raw value breaks hydration.
 */
export function publicPathname(pathname: string | null): string {
  const path = pathname ?? '/';
  const inner = path.startsWith(`${LOCALE_ROUTE_PREFIX}/`)
    ? path.slice(LOCALE_ROUTE_PREFIX.length)
    : path;

  return isLocalizedMarketingLocale(inner.split('/')[1]) ? inner : path;
}

/**
 * Splits a pathname into its language and the English path of the page:
 * `/fr/pricing` is French `/pricing`, `/pricing` is English `/pricing`.
 */
export function splitLocalePath(pathname: string | null): {
  locale: MarketingLocale;
  path: string;
} {
  const address = publicPathname(pathname);
  const segments = address.split('/');
  const first = segments[1];

  if (isLocalizedMarketingLocale(first)) {
    return {
      locale: first,
      path: normalizePath(`/${segments.slice(2).join('/')}`),
    };
  }

  return {
    locale: DEFAULT_MARKETING_LOCALE,
    path: normalizePath(address),
  };
}

/** One way of reading a page: the language and where that version lives. */
export interface LanguageVersion {
  href: string;
  label: string;
  locale: MarketingLocale;
}

/**
 * Every version of the page at `path`, English first. A page with no
 * translation has one version, so a switcher built from this offers a
 * language only where the page really exists in it.
 */
export function languageVersions(
  path: string,
  pages: LocalizedPages = LOCALIZED_PAGES,
): LanguageVersion[] {
  return [DEFAULT_MARKETING_LOCALE, ...localesForPath(path, pages)].map(
    (locale) => ({
      href: localizedPath(path, locale),
      label: MARKETING_LOCALE_LABELS[locale],
      locale,
    }),
  );
}
