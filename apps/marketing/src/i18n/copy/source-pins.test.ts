import { describe, expect, it } from 'vitest';
import { LOCALIZED_MARKETING_LOCALES } from '../locale-codes';
import {
  englishFingerprint,
  readSourcePins,
  SOURCE_NAMESPACES,
} from './source-pins';

describe('translations follow the English copy', () => {
  const pins = readSourcePins();

  it.each(
    SOURCE_NAMESPACES.flatMap((namespace) =>
      LOCALIZED_MARKETING_LOCALES.map((locale) => [namespace, locale] as const),
    ),
  )('%s in %s was written from the current English', (namespace, locale) => {
    expect(
      pins[namespace][locale],
      `The English ${namespace} copy changed. Bring its ${locale} translation up to date, then run: bun run i18n:pin ${namespace} ${locale}`,
    ).toBe(englishFingerprint(namespace));
  });
});
