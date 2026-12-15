import type {
  ProductionVocabularyCategory,
  ProductionVocabularyTerm,
} from '../interfaces/content/production-vocabulary.interface';

const COMBINING_MARKS_PATTERN = /[̀-ͯ]/g;
const APOSTROPHES_PATTERN = /['’]/g;
const NON_SLUG_PATTERN = /[^a-z0-9]+/g;

export function productionVocabularyTermId(name: string): string {
  return name
    .normalize('NFD')
    .replace(COMBINING_MARKS_PATTERN, '')
    .replace(APOSTROPHES_PATTERN, '')
    .toLowerCase()
    .replace(NON_SLUG_PATTERN, '-');
}

export function technique(
  category: ProductionVocabularyCategory,
  name: string,
  definition: string,
  whenToUse: string,
  aliases: readonly string[] = [],
  synonyms: readonly string[] = [],
): ProductionVocabularyTerm {
  return {
    aliases,
    category,
    definition,
    id: productionVocabularyTermId(name),
    name,
    synonyms,
    whenToUse,
  };
}
