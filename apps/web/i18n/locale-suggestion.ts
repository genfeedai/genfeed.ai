'use client';

import { useSyncExternalStore } from 'react';

/**
 * The one-time "this app is available in your language" notice.
 *
 * The copy is written in the language it offers, so a French reader can read
 * it before switching; it is not part of the catalogs, which only hold the
 * language that is showing. The saved and error lines repeat the language
 * picker's own, because the pack of the new language may not have loaded yet
 * when they show.
 */
export const SUGGESTED_LOCALES = ['fr', 'de', 'es'] as const;

export type SuggestedLocale = (typeof SUGGESTED_LOCALES)[number];

export interface SuggestionCopy {
  cancel: string;
  close: string;
  confirm: string;
  description: string;
  saveError: string;
  saved: string;
  title: string;
}

export const SUGGESTION_COPY: Readonly<
  Record<SuggestedLocale, SuggestionCopy>
> = {
  de: {
    cancel: 'Nicht jetzt',
    close: 'Schließen',
    confirm: 'Auf Deutsch wechseln',
    description: 'Jederzeit in den Einstellungen änderbar.',
    saveError: 'Ihre Sprache konnte nicht gespeichert werden.',
    saved: 'Sprache gespeichert.',
    title: 'Genfeed gibt es auch auf Deutsch',
  },
  es: {
    cancel: 'Ahora no',
    close: 'Cerrar',
    confirm: 'Cambiar a español',
    description: 'Puedes cambiarlo cuando quieras en Ajustes.',
    saveError: 'No se pudo guardar tu idioma.',
    saved: 'Idioma guardado.',
    title: 'Genfeed también está disponible en español',
  },
  fr: {
    cancel: 'Pas maintenant',
    close: 'Fermer',
    confirm: 'Passer en français',
    description: 'Modifiable à tout moment dans Paramètres.',
    saveError: 'Impossible d’enregistrer votre langue.',
    saved: 'Langue enregistrée.',
    title: 'Genfeed est disponible en français',
  },
};

/**
 * The language the browser asks for first among the ones this app knows.
 * English first means no suggestion, so `['en-US', 'fr']` stays English.
 */
export function suggestedLocaleFor(
  languages: readonly string[],
): SuggestedLocale | null {
  for (const language of languages) {
    const primary = language.trim().toLowerCase().split('-')[0];

    if (primary === 'en') {
      return null;
    }

    const match = SUGGESTED_LOCALES.find((locale) => locale === primary);

    if (match) {
      return match;
    }
  }

  return null;
}

const DISMISSED_KEY = 'locale-suggestion-dismissed';
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);

  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    // Blocked storage: treat the notice as answered rather than nag every visit.
    return true;
  }
}

/** Ends the notice for this browser: a switch and a "not now" both do. */
export function dismissLocaleSuggestion(): void {
  try {
    window.localStorage.setItem(DISMISSED_KEY, '1');
  } catch {
    // Nothing to keep; the notice stays gone for this tab.
  }

  for (const listener of listeners) {
    listener();
  }
}

/** Whether this browser already answered the notice. `true` while hydrating. */
export function useIsLocaleSuggestionDismissed(): boolean {
  return useSyncExternalStore(subscribe, readDismissed, () => true);
}

function subscribeNever(): () => void {
  return () => undefined;
}

/** The language this browser asks for that the app can switch to. `null` while hydrating. */
export function useBrowserSuggestedLocale(): SuggestedLocale | null {
  const joined = useSyncExternalStore(
    subscribeNever,
    () => window.navigator.languages?.join(',') ?? '',
    () => '',
  );

  return suggestedLocaleFor(joined ? joined.split(',') : []);
}
