const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/g;

function normalise(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ');
}

/**
 * Whether `keyword` appears in `text` as a whole word or phrase. Matching is
 * case-insensitive and bounded by anything that is not a letter or digit, so
 * "link" does not fire on "linkedin" but does on "LINK!" or "send me the link".
 */
export function containsKeyword(text: string, keyword: string): boolean {
  const needle = normalise(keyword).trim();
  if (needle.length === 0) {
    return false;
  }

  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])${needle.replace(REGEX_SPECIALS, '\\$&')}(?![\\p{L}\\p{N}])`,
    'u',
  );

  return pattern.test(normalise(text));
}

export interface CommentKeywordFilters {
  excludeKeywords?: readonly string[];
  includeKeywords?: readonly string[];
}

/**
 * A comment triggers a rule when it contains at least one include keyword and
 * none of the exclude keywords. A rule with no include keywords never triggers:
 * an empty list must not turn into "DM everyone who comments".
 */
export function matchesCommentKeywords(
  text: string,
  filters: CommentKeywordFilters,
): boolean {
  const include = filters.includeKeywords ?? [];
  if (!include.some((keyword) => containsKeyword(text, keyword))) {
    return false;
  }

  return !(filters.excludeKeywords ?? []).some((keyword) =>
    containsKeyword(text, keyword),
  );
}

/**
 * Fills `{username}` and `{link}` in a DM template. A placeholder with no value
 * is removed rather than sent literally.
 */
export function renderDmTemplate(
  template: string,
  values: { link?: string; username?: string },
): string {
  return template
    .replaceAll('{username}', () => values.username ?? '')
    .replaceAll('{link}', () => values.link ?? '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
