import { describe, expect, it } from 'vitest';
import {
  findProductionVocabularyTerm,
  isAmbiguousProductionTerm,
  PRODUCTION_VOCABULARY,
} from './production-vocabulary.constant';

describe('production vocabulary', () => {
  it('gives every term its own readable id', () => {
    const ids = PRODUCTION_VOCABULARY.map(({ id }) => id);

    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(findProductionVocabularyTerm('cinema-verite')?.name).toBe(
      'cinéma vérité',
    );
    expect(findProductionVocabularyTerm('unknown')).toBeUndefined();
  });

  it('never gives one professional phrase to two terms', () => {
    const phrases = PRODUCTION_VOCABULARY.flatMap((term) =>
      [term.name, ...term.synonyms].map((phrase) =>
        phrase.toLowerCase().replace(/[\s-]+/g, ' '),
      ),
    );
    const repeated = phrases.filter(
      (phrase, index) => phrases.indexOf(phrase) !== index,
    );

    expect(repeated).toEqual([]);
  });

  it('marks everyday words that are also techniques', () => {
    const ambiguous = PRODUCTION_VOCABULARY.filter(
      isAmbiguousProductionTerm,
    ).map(({ name }) => name);

    expect(ambiguous).toContain('pan');
    expect(ambiguous).not.toContain('golden hour');
    expect(ambiguous).toHaveLength(18);
  });
});
