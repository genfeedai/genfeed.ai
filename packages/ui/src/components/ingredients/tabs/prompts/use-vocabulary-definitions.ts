'use client';

import { useLocale } from 'next-intl';
import { useCallback, useSyncExternalStore } from 'react';

type VocabularyDefinitions = Readonly<Record<string, string>>;

const TRANSLATIONS: Readonly<
  Record<string, () => Promise<{ definitions: VocabularyDefinitions }>>
> = {
  de: () => import('./vocabulary-definitions/de'),
  es: () => import('./vocabulary-definitions/es'),
  fr: () => import('./vocabulary-definitions/fr'),
};

/** English comes from the shared catalog, so the app and MCP explain terms alike. */
async function loadEnglish(): Promise<VocabularyDefinitions> {
  const { PRODUCTION_VOCABULARY } = await import(
    '@genfeedai/contracts/constants/production-vocabulary.constant'
  );
  return Object.fromEntries(
    PRODUCTION_VOCABULARY.map(({ definition, id }) => [id, definition]),
  );
}

/** A term with no translation, or a language that fails to load, is in English. */
export async function loadVocabularyDefinitions(
  locale: string,
): Promise<VocabularyDefinitions> {
  const [english, translated] = await Promise.all([
    loadEnglish(),
    TRANSLATIONS[locale]?.().then(
      ({ definitions }) => definitions,
      () => undefined,
    ),
  ]);
  return { ...english, ...translated };
}

const loadedDefinitions = new Map<string, VocabularyDefinitions>();
const pendingLoads = new Set<string>();
const listeners = new Set<() => void>();

/** Loads a language once for every receipt; a failed load is tried again later. */
async function requestDefinitions(locale: string): Promise<void> {
  if (loadedDefinitions.has(locale) || pendingLoads.has(locale)) return;
  pendingLoads.add(locale);
  try {
    loadedDefinitions.set(locale, await loadVocabularyDefinitions(locale));
    for (const notify of listeners) notify();
  } catch {
    // The receipt shows without its explanations; the next one tries again.
  } finally {
    pendingLoads.delete(locale);
  }
}

const getServerDefinitions = () => undefined;

/**
 * What each production term means, by term id. Two hundred definitions are too
 * many for the messages every page loads, so they load when a receipt shows
 * them. Undefined until then, and when they cannot be loaded.
 */
export function useVocabularyDefinitions(): VocabularyDefinitions | undefined {
  const locale = useLocale();
  const subscribe = useCallback(
    (notify: () => void) => {
      listeners.add(notify);
      void requestDefinitions(locale);
      return () => {
        listeners.delete(notify);
      };
    },
    [locale],
  );

  return useSyncExternalStore(
    subscribe,
    () => loadedDefinitions.get(locale),
    getServerDefinitions,
  );
}
