/*
 * Free of path aliases: `next.config.ts` imports this file, and the config is
 * loaded before the aliases exist.
 */

/**
 * Languages of the marketing site besides English.
 *
 * English is the source language and keeps the bare URLs (`/pricing`). Each
 * other language lives under its own subdirectory (`/fr/pricing`), which is
 * the shape Google recommends for a gTLD site: one crawlable URL per language,
 * no cookie, IP or Accept-Language decision behind a URL.
 */
export const LOCALIZED_MARKETING_LOCALES = ['fr', 'de', 'es'] as const;

export type LocalizedMarketingLocale =
  (typeof LOCALIZED_MARKETING_LOCALES)[number];

export type MarketingLocale = 'en' | LocalizedMarketingLocale;

export const DEFAULT_MARKETING_LOCALE = 'en' as const;

/** `fr|de|es`, for a route pattern. */
export const LOCALIZED_MARKETING_LOCALE_PATTERN =
  LOCALIZED_MARKETING_LOCALES.join('|');
