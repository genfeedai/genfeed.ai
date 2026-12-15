import { PRODUCTION_VOCABULARY } from '@genfeedai/contracts/constants/production-vocabulary.constant';
import { loadVocabularyDefinitions } from '@ui/ingredients/tabs/prompts/use-vocabulary-definitions';
import { describe, expect, it } from 'vitest';
import { definitions as de } from './vocabulary-definitions/de';
import { definitions as es } from './vocabulary-definitions/es';
import { definitions as fr } from './vocabulary-definitions/fr';

const english = Object.fromEntries(
  PRODUCTION_VOCABULARY.map(({ definition, id }) => [id, definition]),
);

describe('production vocabulary definitions', () => {
  it('uses the shared catalog in English, so the app and MCP explain terms alike', async () => {
    await expect(loadVocabularyDefinitions('en')).resolves.toEqual(english);
  });

  it.each([
    ['de', de],
    ['es', es],
    ['fr', fr],
  ])(
    'explains every catalog term, and only those, in %s',
    async (locale, definitions) => {
      expect(Object.keys(definitions).sort()).toEqual(
        Object.keys(english).sort(),
      );
      expect(Object.values(definitions).every((text) => text.trim())).toBe(
        true,
      );
      await expect(loadVocabularyDefinitions(locale)).resolves.toEqual(
        definitions,
      );
    },
  );

  it('falls back to English for a language with no definitions', async () => {
    await expect(loadVocabularyDefinitions('en-XA')).resolves.toEqual(english);
  });
});
