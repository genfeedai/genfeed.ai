/** Most posts of one thread a translation request accepts. */
export const POST_TRANSLATION_MAX_POSTS = 25;

/** Most source characters a translation request accepts, thread included. */
export const POST_TRANSLATION_MAX_CHARACTERS = 20_000;

/** Source characters one credit translates into one language. */
export const POST_TRANSLATION_CHARACTERS_PER_CREDIT = 2_000;

/**
 * Credits for translating a post, or its whole thread, into `languageCount`
 * languages: one per started block of source characters, per language.
 * Shared by the API charge and the agent tool; the app states the rule.
 */
export function postTranslationCredits(
  sourceCharacters: number,
  languageCount: number,
): number {
  return (
    Math.max(
      1,
      Math.ceil(sourceCharacters / POST_TRANSLATION_CHARACTERS_PER_CREDIT),
    ) * Math.max(0, languageCount)
  );
}
