const WHITESPACE_RUN_PATTERN = /\s+/;

/** Reading speed behind every "N min read" label. */
export const ARTICLE_WORDS_PER_MINUTE = 200;

/** Whitespace-separated words of an article body; zero for an empty one. */
export function countArticleWords(content?: string | null): number {
  if (!content) {
    return 0;
  }
  return content.split(WHITESPACE_RUN_PATTERN).length;
}

/**
 * Whole minutes to read an article body. The public list drops `content` and
 * sends this number instead, so a card can still say "N min read".
 */
export function articleReadingTimeMinutes(content?: string | null): number {
  return Math.ceil(countArticleWords(content) / ARTICLE_WORDS_PER_MINUTE);
}

export const ARTICLE_SECTION_WORD_LIMIT = 2 * ARTICLE_WORDS_PER_MINUTE;
export const ARTICLE_SECTION_GUIDANCE = `For articles over ${ARTICLE_SECTION_WORD_LIMIT} words, add at least two distinct, descriptive H2 section headings.`;

const NON_PROSE_PATTERN =
  /<!--[\s\S]*?-->|<(pre|script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const HTML_MARKUP_PATTERN = /<[^>]*>|&(?:nbsp|#160|#xa0);/gi;
const SECTION_HEADING_PATTERN = /<h2\b[^>]*>([\s\S]*?)<\/h2\s*>/gi;
const HEADING_LABEL_PATTERN = /[\p{L}\p{N}]/u;

export function needsArticleSections(html?: string | null): boolean {
  if (!html) return false;
  const body = html.replace(NON_PROSE_PATTERN, ' ');
  const prose = body
    .replace(SECTION_HEADING_PATTERN, ' ')
    .replace(HTML_MARKUP_PATTERN, ' ')
    .trim();
  if (countArticleWords(prose) <= ARTICLE_SECTION_WORD_LIMIT) return false;
  const labels = new Set<string>();
  for (const match of body.matchAll(SECTION_HEADING_PATTERN)) {
    const label = (match[1] ?? '')
      .replace(HTML_MARKUP_PATTERN, ' ')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
    if (HEADING_LABEL_PATTERN.test(label)) labels.add(label);
    if (labels.size >= 2) return false;
  }
  return true;
}
