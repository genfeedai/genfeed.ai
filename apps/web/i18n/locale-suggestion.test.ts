import { describe, expect, it } from 'vitest';
import { suggestedLocaleFor } from './locale-suggestion';

describe('suggestedLocaleFor', () => {
  it.each([
    [['fr-FR', 'en'], 'fr'],
    [['de'], 'de'],
    [['es-MX', 'es'], 'es'],
    [['it-IT', 'fr'], 'fr'],
    [['FR'], 'fr'],
  ])('suggests the first language we ship: %j', (languages, expected) => {
    expect(suggestedLocaleFor(languages)).toBe(expected);
  });

  it.each([[['en-US', 'fr']], [['en']], [['it-IT', 'pt']], [[]]])(
    'suggests nothing when English comes first or nothing matches: %j',
    (languages) => {
      expect(suggestedLocaleFor(languages)).toBeNull();
    },
  );
});
