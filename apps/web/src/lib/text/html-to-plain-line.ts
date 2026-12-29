import { stripHtmlTags } from '@genfeedai/contracts/constants';

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
};

const BLOCK_END_PATTERN = /<\/(?:p|div|h[1-6]|li)>|<br\s*\/?>/gi;
const ENTITY_PATTERN = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;

function decodeEntity(match: string, body: string): string {
  if (body[0] === '#') {
    const code =
      body[1].toLowerCase() === 'x'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
    return Number.isInteger(code) && code > 0 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : match;
  }
  return NAMED_ENTITIES[body.toLowerCase()] ?? match;
}

/**
 * Post copy is stored as editor HTML; a feed row needs it as plain text, one
 * line per paragraph. Dependency-free on purpose: it is imported by the app
 * shell, where the full parser in `strip-html.helper` (htmlparser2) added
 * ~22 kB of first-load JS to every route. Tags are dropped before entities are
 * decoded, in one pass, so `&lt;p&gt;` stays literal text and never re-opens.
 */
export function htmlToPlainLines(value?: string | null): string {
  if (!value) {
    return '';
  }
  return stripHtmlTags(value.replace(BLOCK_END_PATTERN, '\n'))
    .replace(ENTITY_PATTERN, decodeEntity)
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}
