import type {
  LocalizedMarketingLocale,
  MarketingLocale,
} from '../locale-codes';

/** The name of the language control, in the language of the page it sits on. */
export const LANGUAGE_SWITCHER_LABELS: Readonly<
  Record<MarketingLocale, string>
> = {
  de: 'Sprache',
  en: 'Language',
  es: 'Idioma',
  fr: 'Langue',
};

export interface LanguageSuggestionCopy {
  dismiss: string;
  message: string;
  switchLabel: string;
}

/**
 * What the suggestion says. It is written in the language it suggests, not in
 * the language of the page: the visitor's browser said they read that one, and
 * an English sentence offering French would not be read.
 */
export const LANGUAGE_SUGGESTIONS: Readonly<
  Record<LocalizedMarketingLocale, LanguageSuggestionCopy>
> = {
  de: {
    dismiss: 'Schließen',
    message: 'Diese Seite gibt es auch auf Deutsch.',
    switchLabel: 'Auf Deutsch ansehen',
  },
  es: {
    dismiss: 'Cerrar',
    message: 'Esta página también está disponible en español.',
    switchLabel: 'Ver en español',
  },
  fr: {
    dismiss: 'Fermer',
    message: 'Cette page est aussi disponible en français.',
    switchLabel: 'Voir en français',
  },
};
