import {
  ENHANCE_PROMPT_BASE,
  isCinematicPromptCategory,
  loadCinematicLexiconGuidance,
  resolveEnhancePromptSystemPrompt,
} from '@api/endpoints/ai-actions/prompts/cinematic-enhancement';
import { PromptCategory } from '@genfeedai/contracts';
import { PRODUCTION_VOCABULARY } from '@genfeedai/contracts/constants/production-vocabulary.constant';

describe('cinematic enhancement', () => {
  it('ships at least 100 named techniques across every lexicon category', () => {
    expect(PRODUCTION_VOCABULARY.length).toBeGreaterThanOrEqual(100);

    const categories = new Set(
      PRODUCTION_VOCABULARY.map((entry) => entry.category),
    );
    expect(categories).toEqual(
      new Set([
        'art-style',
        'camera-movement',
        'film-genre',
        'color-grade',
        'editing-transitions',
        'framing-composition',
        'lens-optics',
        'lighting',
        'stylistic-effects',
      ]),
    );

    for (const entry of PRODUCTION_VOCABULARY) {
      expect(entry.name.trim().length).toBeGreaterThan(0);
      expect(entry.definition.trim().length).toBeGreaterThan(0);
      expect(entry.whenToUse.trim().length).toBeGreaterThan(0);
    }
  });

  it('treats image and video prompt categories as cinematic', () => {
    expect(isCinematicPromptCategory(PromptCategory.MODELS_PROMPT_IMAGE)).toBe(
      true,
    );
    expect(isCinematicPromptCategory(PromptCategory.MODELS_PROMPT_VIDEO)).toBe(
      true,
    );
    expect(
      isCinematicPromptCategory(PromptCategory.PRESET_DESCRIPTION_IMAGE),
    ).toBe(true);
    expect(
      isCinematicPromptCategory(PromptCategory.PRESET_DESCRIPTION_VIDEO),
    ).toBe(true);
  });

  it('does not treat text-only categories as cinematic', () => {
    expect(
      isCinematicPromptCategory(PromptCategory.PRESET_DESCRIPTION_TEXT),
    ).toBe(false);
    expect(isCinematicPromptCategory(PromptCategory.ARTICLE)).toBe(false);
    expect(isCinematicPromptCategory(PromptCategory.POST_CONTENT_TWITTER)).toBe(
      false,
    );
    expect(isCinematicPromptCategory(PromptCategory.MODELS_PROMPT_MUSIC)).toBe(
      false,
    );
  });

  it('includes lexicon guidance for IMAGE and VIDEO enhancement system prompts', () => {
    const imagePrompt = resolveEnhancePromptSystemPrompt({
      category: PromptCategory.MODELS_PROMPT_IMAGE,
    });
    const videoPrompt = resolveEnhancePromptSystemPrompt({
      category: PromptCategory.MODELS_PROMPT_VIDEO,
    });

    expect(imagePrompt).toContain(ENHANCE_PROMPT_BASE);
    expect(imagePrompt).toContain('high-angle shot');
    expect(imagePrompt).toContain('golden hour');
    expect(imagePrompt).toContain('never invent camera jargon');
    expect(imagePrompt).not.toContain('Problem → Goal → Correction');
    expect(imagePrompt).not.toContain('full-quality model');
    expect(videoPrompt).toContain('whip pan');
    expect(videoPrompt).toContain('Preserve the user subject');
    expect(imagePrompt).toContain('Lens and optics');
    expect(imagePrompt).toContain('telephoto compression');
    expect(imagePrompt).toContain('Color and grade');
    expect(imagePrompt).toContain('lifted blacks');
    expect(imagePrompt).toContain('three-quarter light');
    expect(imagePrompt).toContain('film noir');
    expect(imagePrompt).toMatch(/high-angle shot: .* Plain words: from above/);
  });

  it('omits lexicon guidance for text-only enhancement system prompts', () => {
    const textPrompt = resolveEnhancePromptSystemPrompt({
      category: PromptCategory.PRESET_DESCRIPTION_TEXT,
    });
    const articlePrompt = resolveEnhancePromptSystemPrompt({
      category: PromptCategory.ARTICLE,
    });

    expect(textPrompt).toBe(ENHANCE_PROMPT_BASE);
    expect(textPrompt).not.toContain('Cinematography vocabulary');
    expect(articlePrompt).toBe(ENHANCE_PROMPT_BASE);
  });

  it('keeps subject pronouns out of lexicon aliases', () => {
    for (const technique of PRODUCTION_VOCABULARY) {
      for (const alias of technique.aliases) {
        expect(alias.toLowerCase()).not.toMatch(/\bhim\b/);
        expect(alias.toLowerCase()).not.toMatch(/\bher\b/);
      }
    }
  });

  it('falls back to the baseline enhance prompt when the lexicon loader fails', () => {
    const prompt = resolveEnhancePromptSystemPrompt({
      category: PromptCategory.MODELS_PROMPT_IMAGE,
      loadGuidance: () => {
        throw new Error('lexicon unavailable');
      },
    });

    expect(prompt).toBe(ENHANCE_PROMPT_BASE);
    expect(prompt).not.toContain('Cinematography vocabulary');
  });

  it('falls back when the lexicon loader returns empty guidance', () => {
    const prompt = resolveEnhancePromptSystemPrompt({
      category: PromptCategory.MODELS_PROMPT_VIDEO,
      loadGuidance: () => '',
    });

    expect(prompt).toBe(ENHANCE_PROMPT_BASE);
  });

  it('returns empty guidance when the module loader throws', () => {
    expect(
      loadCinematicLexiconGuidance(() => {
        throw new Error('cannot load');
      }),
    ).toBe('');
  });
});
