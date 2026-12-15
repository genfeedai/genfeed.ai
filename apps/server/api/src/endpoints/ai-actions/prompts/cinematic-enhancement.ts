import { PromptCategory } from '@genfeedai/contracts';
import { PRODUCTION_VOCABULARY } from '@genfeedai/contracts/constants/production-vocabulary.constant';
import type {
  ProductionVocabularyCategory,
  ProductionVocabularyTerm,
} from '@genfeedai/contracts/interfaces';

export const ENHANCE_PROMPT_BASE = `You are an expert at writing prompts for AI image and video generation models. Enhance the user's prompt to be more detailed, descriptive, and effective for AI generation. Add specific details about lighting, composition, style, mood, and technical aspects. Return ONLY the enhanced prompt text, nothing else.`;

const CINEMATIC_PROMPT_CATEGORIES: ReadonlySet<string> = new Set([
  PromptCategory.MODELS_PROMPT_IMAGE,
  PromptCategory.MODELS_PROMPT_VIDEO,
  PromptCategory.PRESET_DESCRIPTION_IMAGE,
  PromptCategory.PRESET_DESCRIPTION_VIDEO,
]);

const CATEGORY_HEADINGS: Record<ProductionVocabularyCategory, string> = {
  'camera-movement': 'Camera movement',
  'art-style': 'Art style',
  'color-grade': 'Color and grade',
  'editing-transitions': 'Editing and transitions',
  'film-genre': 'Film genre',
  'framing-composition': 'Framing and composition',
  'lens-optics': 'Lens and optics',
  lighting: 'Lighting',
  'stylistic-effects': 'Stylistic effects',
};

export interface ResolveEnhancePromptSystemPromptOptions {
  category?: string;
  loadGuidance?: () => string;
}

export function isCinematicPromptCategory(
  category: string | undefined,
): boolean {
  if (!category) {
    return false;
  }
  return CINEMATIC_PROMPT_CATEGORIES.has(category);
}

function formatCinematicLexiconGuidance(
  lexicon: readonly ProductionVocabularyTerm[] = PRODUCTION_VOCABULARY,
): string {
  const grouped = new Map<
    ProductionVocabularyCategory,
    ProductionVocabularyTerm[]
  >();
  for (const entry of lexicon) {
    const bucket = grouped.get(entry.category) ?? [];
    bucket.push(entry);
    grouped.set(entry.category, bucket);
  }

  const sections: string[] = [];
  for (const [category, heading] of Object.entries(CATEGORY_HEADINGS) as Array<
    [ProductionVocabularyCategory, string]
  >) {
    const entries = grouped.get(category) ?? [];
    if (entries.length === 0) {
      continue;
    }
    const lines = entries.map(
      (entry) =>
        `- ${entry.name}: ${entry.definition} When to use: ${entry.whenToUse}${
          entry.aliases.length > 0
            ? ` Plain words: ${entry.aliases.join(', ')}.`
            : ''
        }`,
    );
    sections.push(`${heading}:\n${lines.join('\n')}`);
  }

  return [
    'Cinematography vocabulary (use only these named techniques; never invent camera jargon that is not listed):',
    sections.join('\n\n'),
    'Rewriting rules:',
    '- Translate naive spatial or mood words into the closest lexicon term.',
    '- Name a film genre or art style only when the request points to one.',
    '- Preserve the user subject, characters, and named references verbatim.',
    '- Do not bury the original intent under extra plot or new objects.',
  ].join('\n\n');
}

function loadCinematicLexiconModule(): readonly ProductionVocabularyTerm[] {
  return PRODUCTION_VOCABULARY;
}

export function loadCinematicLexiconGuidance(
  loader: () => readonly ProductionVocabularyTerm[] = loadCinematicLexiconModule,
): string {
  try {
    const lexicon = loader();
    if (!lexicon || lexicon.length === 0) {
      return '';
    }
    return formatCinematicLexiconGuidance(lexicon);
  } catch {
    return '';
  }
}

export function resolveEnhancePromptSystemPrompt(
  options: ResolveEnhancePromptSystemPromptOptions = {},
): string {
  const { category, loadGuidance = loadCinematicLexiconGuidance } = options;
  const shouldIncludeLexicon =
    category === undefined || isCinematicPromptCategory(category);

  if (!shouldIncludeLexicon) {
    return ENHANCE_PROMPT_BASE;
  }

  let guidance = '';
  try {
    guidance = loadGuidance();
  } catch {
    return ENHANCE_PROMPT_BASE;
  }

  if (!guidance) {
    return ENHANCE_PROMPT_BASE;
  }

  return `${ENHANCE_PROMPT_BASE}\n\n${guidance}`;
}
