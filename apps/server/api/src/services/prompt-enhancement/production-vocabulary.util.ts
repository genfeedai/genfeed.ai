import type {
  CanonicalStructuredPrompt,
  ReportedVocabularyTerm,
  StructuredPromptSlotProvenance,
} from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import {
  findProductionVocabularyTerm,
  isAmbiguousProductionTerm,
  PRODUCTION_VOCABULARY,
} from '@genfeedai/contracts/constants/production-vocabulary.constant';
import type {
  GenerationHarnessReceipt,
  ProductionVocabularyReceiptEntry,
  ProductionVocabularySource,
  ProductionVocabularyTerm,
} from '@genfeedai/contracts/interfaces';

const MAX_RECEIPT_TERMS = 8;
const COMBINING_MARKS_PATTERN = /[̀-ͯ]/g;
const CURLY_APOSTROPHE_PATTERN = /’/g;
const SEPARATORS_PATTERN = /[\s-]+/g;
const REGEX_SPECIAL_CHARS_PATTERN = /[.*+?^${}()|[\]\\]/g;
const PLURAL_S_PATTERN = /s$/;
const PLURAL_ES_PATTERN = /es$/;
/** A negation at most three words before the term, in the same clause. */
const NEGATION_PATTERN =
  /(?:^|[^\p{L}])(?:no|not|without|avoid|never|exclude|don't)\s+(?:[\p{L}\p{N}'-]+\s+){0,3}$/iu;

/**
 * Slots that describe the picture. Exclusions, spoken or rendered words and
 * notes for people are not evidence of a technique.
 */
const VISUAL_SLOTS = [
  'cameraMovement',
  'camera',
  'lens',
  'lighting',
  'style',
  'theme',
  'mood',
  'pacing',
  'layout',
  'scene',
  'action',
  'subject',
] as const;

const SOURCE_RANK: Record<ProductionVocabularySource, number> = {
  enhanced: 0,
  user: 1,
  brand: 2,
};

export interface ResolveProductionVocabularyInput {
  finalPrompt: string;
  originalPrompt: string;
  reported?: readonly ReportedVocabularyTerm[];
  slotProvenance?: StructuredPromptSlotProvenance;
  structuredPrompt?: CanonicalStructuredPrompt;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(COMBINING_MARKS_PATTERN, '')
    .replace(CURLY_APOSTROPHE_PATTERN, "'")
    .toLowerCase();
}

function phraseKey(value: string): string {
  return normalizeText(value).replace(SEPARATORS_PATTERN, ' ').trim();
}

function phrasePattern(phrases: readonly string[], suffix = ''): RegExp {
  const alternatives = [...phrases]
    .sort((left, right) => right.length - left.length)
    .map((phrase) =>
      phraseKey(phrase)
        .split(' ')
        .map((word) => word.replace(REGEX_SPECIAL_CHARS_PATTERN, '\\$&'))
        .join('[\\s-]+'),
    );
  return new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${alternatives.join('|')})${suffix}(?![\\p{L}\\p{N}])`,
    'gu',
  );
}

const TERM_BY_PHRASE: ReadonlyMap<string, ProductionVocabularyTerm> = new Map(
  PRODUCTION_VOCABULARY.flatMap((term) =>
    [term.name, ...term.synonyms].map(
      (phrase) => [phraseKey(phrase), term] as const,
    ),
  ),
);
const TERM_PATTERN = phrasePattern([...TERM_BY_PHRASE.keys()], '(?:e?s)?');

function findTerm(phrase: string): ProductionVocabularyTerm | undefined {
  const key = phraseKey(phrase);
  return (
    TERM_BY_PHRASE.get(key) ??
    TERM_BY_PHRASE.get(key.replace(PLURAL_S_PATTERN, '')) ??
    TERM_BY_PHRASE.get(key.replace(PLURAL_ES_PATTERN, ''))
  );
}

/**
 * Ids of the terms a text asks for. The longest term wins a span, so
 * "extreme close-up" is not also "close-up", and "no lens flare" is none.
 */
function findMentionedTermIds(text: string): Set<string> {
  const normalized = normalizeText(text);
  const ids = new Set<string>();
  for (const match of normalized.matchAll(TERM_PATTERN)) {
    const term = findTerm(match[0]);
    if (term && !NEGATION_PATTERN.test(normalized.slice(0, match.index))) {
      ids.add(term.id);
    }
  }
  return ids;
}

const LOOK_CATEGORIES: ReadonlySet<ProductionVocabularyTerm['category']> =
  new Set([
    'art-style',
    'color-grade',
    'film-genre',
    'lens-optics',
    'lighting',
  ]);

/** A term that says how the picture looks, not how it is shot or cut. */
export function isLookTerm({ category }: ProductionVocabularyTerm): boolean {
  return LOOK_CATEGORIES.has(category);
}

/** Look terms a text names, without the words that also have a plain meaning. */
export function findLookVocabulary(text: string): ProductionVocabularyTerm[] {
  return [...findMentionedTermIds(text)].flatMap((termId) => {
    const term = findProductionVocabularyTerm(termId);
    return term && isLookTerm(term) && !isAmbiguousProductionTerm(term)
      ? [term]
      : [];
  });
}

/** Whether a text already names a genre or an art style. */
export function hasNamedStyle(text: string): boolean {
  return findLookVocabulary(text).some(
    ({ category }) => category === 'art-style' || category === 'film-genre',
  );
}

function slotText(
  prompt: CanonicalStructuredPrompt | undefined,
  slot: (typeof VISUAL_SLOTS)[number],
): string {
  if (!prompt) return '';
  const value: unknown = Object.entries(prompt).find(
    ([key]) => key === slot,
  )?.[1];
  return typeof value === 'string' ? value : '';
}

function hasPhrase(text: string, phrase: string): boolean {
  return phrasePattern([phrase]).test(normalizeText(text));
}

/** The user's own words behind a term: only words the user really wrote. */
function resolveHeard(
  term: ProductionVocabularyTerm,
  originalPrompt: string,
  reportedHeard: string | undefined,
): string | undefined {
  const candidates = [
    ...(reportedHeard ? [reportedHeard] : []),
    ...[...term.aliases].sort((left, right) => right.length - left.length),
  ];
  for (const candidate of candidates) {
    if (!phraseKey(candidate)) continue;
    const match = phrasePattern([candidate]).exec(
      normalizeText(originalPrompt),
    );
    if (match) return match[0];
  }
  return undefined;
}

/**
 * Professional terms in a visual prompt, each with who asked for it and, when
 * the enhancer translated plain words, those words. Every term is checked
 * against the text: what the enhancer reports is never trusted on its own.
 */
export function resolveProductionVocabulary(
  input: ResolveProductionVocabularyInput,
): ProductionVocabularyReceiptEntry[] {
  const reportedHeard = new Map<string, string>();
  for (const { heard, term: name } of input.reported ?? []) {
    const term = findTerm(name);
    if (term) reportedHeard.set(term.id, heard);
  }
  const originalIds = findMentionedTermIds(input.originalPrompt);
  const slots = VISUAL_SLOTS.map((slot) => ({
    ids: findMentionedTermIds(slotText(input.structuredPrompt, slot)),
    slot,
  }));

  const entries: ProductionVocabularyReceiptEntry[] = [];
  for (const termId of findMentionedTermIds(input.finalPrompt)) {
    const term = findProductionVocabularyTerm(termId);
    if (!term) continue;
    const holder = slots.find(({ ids }) => ids.has(termId));
    const isUserTerm = originalIds.has(termId);
    if (!holder && !isUserTerm) continue;
    const isConfirmed =
      !isAmbiguousProductionTerm(term) ||
      reportedHeard.has(termId) ||
      (holder?.slot === 'cameraMovement' &&
        term.category === 'camera-movement');
    if (!isConfirmed) continue;

    const source: ProductionVocabularySource = isUserTerm
      ? 'user'
      : ((holder && input.slotProvenance?.[holder.slot]) ?? 'enhanced');
    const heard = isUserTerm
      ? undefined
      : resolveHeard(term, input.originalPrompt, reportedHeard.get(termId));
    entries.push({
      category: term.category,
      ...(heard ? { heard } : {}),
      source,
      term: term.name,
      termId,
    });
  }

  return entries
    .sort(
      (left, right) =>
        Number(Boolean(right.heard)) - Number(Boolean(left.heard)) ||
        SOURCE_RANK[left.source] - SOURCE_RANK[right.source],
    )
    .slice(0, MAX_RECEIPT_TERMS);
}

/**
 * Match the receipt's terms to what was finally submitted. A model-specific
 * compile can drop a term, and the words the user typed can differ from the
 * text the enhancer received, so both are checked again before saving.
 */
export function alignVocabularyWithSubmission(
  receipt: GenerationHarnessReceipt,
): void {
  if (!receipt.vocabulary) return;
  const submittedIds = findMentionedTermIds(receipt.enhancedPrompt);
  const originalIds = findMentionedTermIds(receipt.originalPrompt);
  const vocabulary = receipt.vocabulary
    .filter(
      ({ source, termId }) =>
        submittedIds.has(termId) &&
        (source !== 'user' || originalIds.has(termId)),
    )
    .map(({ heard, ...entry }) =>
      heard && hasPhrase(receipt.originalPrompt, heard)
        ? { ...entry, heard }
        : entry,
    );
  if (vocabulary.length > 0) {
    receipt.vocabulary = vocabulary;
  } else {
    delete receipt.vocabulary;
  }
}
