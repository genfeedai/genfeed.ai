export type ProductionVocabularyCategory =
  | 'camera-movement'
  | 'framing-composition'
  | 'lens-optics'
  | 'lighting'
  | 'color-grade'
  | 'editing-transitions'
  | 'stylistic-effects'
  | 'film-genre'
  | 'art-style';

export interface ProductionVocabularyTerm {
  /** Plain words a person without the vocabulary would use. */
  aliases: readonly string[];
  category: ProductionVocabularyCategory;
  definition: string;
  /** Stable slug of `name`: the receipt and translation key. */
  id: string;
  name: string;
  /** Other professional spellings of the same term. */
  synonyms: readonly string[];
  whenToUse: string;
}

export type ProductionVocabularySource = 'user' | 'brand' | 'enhanced';

/** One professional term found in the prompt a generation submitted. */
export interface ProductionVocabularyReceiptEntry {
  category: ProductionVocabularyCategory;
  /** The user's own words that the term translates. */
  heard?: string;
  /** Who put the term in the prompt. */
  source: ProductionVocabularySource;
  term: string;
  termId: string;
}
