const WORD_CHARACTER = '[\\p{L}\\p{N}\\p{M}_]';
const REGEX_SPECIAL_CHARACTERS = /[.*+?^${}()|[\]\\]/g;
const WHITESPACE_RUN = /\s+/g;

function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

/**
 * Whether the comment holds the keyword as a word or phrase of its own: any
 * case, any spacing between a phrase's words. "GTM" answers "gtm!" and "#GTM",
 * not "gtms"; "price" does not answer "priceless".
 */
export function hasCommentKeyword(text: string, keyword: string): boolean {
  const words = normalize(keyword).trim().split(WHITESPACE_RUN);
  if (words.length === 0 || words[0] === '') {
    return false;
  }
  const phrase = words
    .map((word) => word.replace(REGEX_SPECIAL_CHARACTERS, '\\$&'))
    .join('\\s+');
  return new RegExp(
    `(?<!${WORD_CHARACTER})${phrase}(?!${WORD_CHARACTER})`,
    'u',
  ).test(normalize(text));
}

/**
 * The comment trigger's filter: no excluded keyword, and one of the keywords
 * when any are set.
 */
export function matchesCommentKeywords(
  text: string,
  keywords: readonly string[],
  excludeKeywords: readonly string[],
): boolean {
  if (excludeKeywords.some((keyword) => hasCommentKeyword(text, keyword))) {
    return false;
  }
  const activeKeywords = keywords.filter((keyword) => keyword.trim() !== '');
  return (
    activeKeywords.length === 0 ||
    activeKeywords.some((keyword) => hasCommentKeyword(text, keyword))
  );
}
