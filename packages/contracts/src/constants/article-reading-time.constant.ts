import {
  findHtmlBlocks,
  replaceHtmlBlocks,
  stripHtmlTags,
} from './html-markup.constant';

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

const NON_PROSE_OPENING = /<!--|<(pre|script|style)\b/gi;
const SECTION_HEADING_OPENING = /<h2\b/gi;
const ENTITY_SPACE_PATTERN = /&(?:nbsp|#160|#xa0);/gi;
const HEADING_LABEL_PATTERN = /[\p{L}\p{N}]/u;

function closeNonProse(element: string): RegExp {
  return element ? new RegExp(`</${element}\\s*>`, 'gi') : /-->/g;
}

function closeSectionHeading(): RegExp {
  return /<\/h2\s*>/gi;
}

function toProse(html: string): string {
  return stripHtmlTags(html, ' ').replace(ENTITY_SPACE_PATTERN, ' ').trim();
}

export function needsArticleSections(html?: string | null): boolean {
  if (!html) return false;
  const body = replaceHtmlBlocks(html, NON_PROSE_OPENING, closeNonProse, ' ');
  const prose = toProse(
    replaceHtmlBlocks(body, SECTION_HEADING_OPENING, closeSectionHeading, ' '),
  );
  if (countArticleWords(prose) <= ARTICLE_SECTION_WORD_LIMIT) return false;
  const labels = new Set<string>();
  for (const heading of findHtmlBlocks(
    body,
    SECTION_HEADING_OPENING,
    closeSectionHeading,
  )) {
    const label = toProse(heading.inner).replace(/\s+/g, ' ').toLowerCase();
    if (HEADING_LABEL_PATTERN.test(label)) labels.add(label);
    if (labels.size >= 2) return false;
  }
  return true;
}
