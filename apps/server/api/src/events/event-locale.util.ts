export const EVENT_LOCALES = ['en', 'fr', 'de', 'es'] as const;

export type EventLocale = (typeof EVENT_LOCALES)[number];

export const DEFAULT_EVENT_LOCALE: EventLocale = 'en';

/** A stored order language, read back as one the pages and Stripe offer. */
export function toEventLocale(value: string | null | undefined): EventLocale {
  return (
    EVENT_LOCALES.find((locale) => locale === value) ?? DEFAULT_EVENT_LOCALE
  );
}
