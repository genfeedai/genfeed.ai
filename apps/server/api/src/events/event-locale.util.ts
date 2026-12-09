export const EVENT_LOCALES = ['en', 'fr', 'de', 'es'] as const;

export type EventLocale = (typeof EVENT_LOCALES)[number];

export const DEFAULT_EVENT_LOCALE: EventLocale = 'en';
