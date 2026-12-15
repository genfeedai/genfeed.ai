'use client';

import { useLocale } from 'next-intl';
import { useEffect, useState } from 'react';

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

/**
 * What each production term means, by term id. Two hundred definitions are too
 * many for the messages every page loads, so they load when a receipt shows
 * them. Undefined until then, and when they cannot be loaded.
 */
export function useVocabularyDefinitions(): VocabularyDefinitions | undefined {
  const locale = useLocale();
  const [definitions, setDefinitions] = useState<VocabularyDefinitions>();

  useEffect(() => {
    let isCurrent = true;
    loadVocabularyDefinitions(locale).then(
      (loaded) => {
        if (isCurrent) setDefinitions(loaded);
      },
      () => {
        if (isCurrent) setDefinitions(undefined);
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [locale]);

  return definitions;
}
