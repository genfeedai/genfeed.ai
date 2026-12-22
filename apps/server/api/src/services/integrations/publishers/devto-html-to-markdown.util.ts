import { DEVTO_AI_DISCLOSURE_LEVELS } from '@genfeedai/contracts/api-types/contracts/devto-publishing.contract';
import { sanitizeHtml } from '@genfeedai/helpers';
import { traced } from '@libs/tracing/traced';
import type TurndownService from 'turndown';

const NON_ALPHANUMERIC_CHARS_PATTERN = /[^a-z0-9]/g;
const FENCED_CODE_BLOCKS_PATTERN = /(```[\s\S]*?```)/g;
const HTML_TAGS_PATTERN = /<\/?[a-zA-Z][^<>\n]*>/g;

/** Dev.to accepts at most four tags on `POST /articles`. */
const DEVTO_TAG_LIMIT = 4;
const DEVTO_TAG_MAX_LENGTH = 30;

let turndown: TurndownService | undefined;

/**
 * The converter, loaded on the first article instead of when the API bundle
 * loads (boot heap budget, #11148).
 */
async function getTurndown(): Promise<TurndownService> {
  if (!turndown) {
    const { default: Turndown } = await import('turndown');
    turndown = new Turndown({
      bulletListMarker: '-',
      codeBlockStyle: 'fenced',
      emDelimiter: '*',
      fence: '```',
      headingStyle: 'atx',
      strongDelimiter: '**',
    });
  }
  return turndown;
}

/**
 * `Article.content` is HTML. Dev.to only accepts Markdown in `body_markdown`,
 * so this publisher converts at the edge. Sanitization runs first so script
 * and other disallowed markup never become article text. Leftover tags
 * outside fenced code are dropped so the body is not HTML sent as Markdown.
 */
export const htmlToDevtoMarkdown = traced(
  'htmlToDevtoMarkdown',
  async (html: string): Promise<string> => {
    const sanitized = sanitizeHtml(html);
    if (!sanitized.trim()) {
      return '';
    }
    const converter = await getTurndown();
    return stripHtmlOutsideFences(converter.turndown(sanitized)).trim();
  },
);

/**
 * Dev.to tags are a comma-separated channel setting. Keep the first four
 * alphanumeric tags; anything past that is dropped rather than rejected by
 * the provider.
 */
export function readDevtoTags(value: string | undefined): string[] {
  if (!value) {
    return [];
  }
  const tags: string[] = [];
  for (const part of value.split(',')) {
    const tag = part
      .trim()
      .toLowerCase()
      .replace(NON_ALPHANUMERIC_CHARS_PATTERN, '')
      .slice(0, DEVTO_TAG_MAX_LENGTH);
    if (!tag || tags.includes(tag)) {
      continue;
    }
    tags.push(tag);
    if (tags.length === DEVTO_TAG_LIMIT) {
      break;
    }
  }
  return tags;
}

/**
 * The canonical URL channel setting. Dev.to takes an absolute URL; anything
 * else would leave Dev.to as the original while the author believes otherwise,
 * so a value that is not a valid https URL is reported, never dropped.
 */
export function readDevtoCanonicalUrl(
  value: string | undefined,
): { url: string | undefined } | { error: string } {
  if (!value) {
    return { url: undefined };
  }
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol === 'https:') {
      return { url: parsed.toString() };
    }
  } catch {
    // falls through to the error below
  }
  return { error: 'Dev.to canonical URL must be a valid https URL' };
}

/**
 * The cover image channel setting. Dev.to fetches the image from an absolute
 * URL, so a value that is not a valid https URL is reported, never dropped:
 * the author would otherwise publish believing a cover was set.
 */
export function readDevtoCoverImageUrl(
  value: string | undefined,
): { url: string | undefined } | { error: string } {
  if (!value?.trim()) {
    return { url: undefined };
  }
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol === 'https:') {
      return { url: parsed.toString() };
    }
  } catch {
    // falls through to the error below
  }
  return { error: 'Dev.to cover image URL must be a valid https URL' };
}

/**
 * The AI disclosure channel setting. Dev.to accepts three levels; anything
 * else is reported, never dropped, so an article is not delivered without the
 * disclosure its author chose.
 */
export function readDevtoAiDisclosureLevel(
  value: string | undefined,
): { level: string | undefined } | { error: string } {
  const level = value?.trim();
  if (!level) {
    return { level: undefined };
  }
  if ((DEVTO_AI_DISCLOSURE_LEVELS as readonly string[]).includes(level)) {
    return { level };
  }
  return {
    error: `Dev.to AI disclosure must be one of: ${DEVTO_AI_DISCLOSURE_LEVELS.join(', ')}`,
  };
}

const WHOLE_NUMBER_PATTERN = /^\d+$/;

/**
 * The organization id channel setting. Dev.to takes a positive integer id.
 * MCP and API callers may send it as a numeric string, so both are read. A
 * value that is not a positive whole number is reported, never dropped, so an
 * article meant for an organization is not published on the personal profile.
 */
export function readDevtoOrganizationId(
  value: unknown,
): { organizationId: number | undefined } | { error: string } {
  if (value === undefined || value === null || value === '') {
    return { organizationId: undefined };
  }
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && WHOLE_NUMBER_PATTERN.test(value.trim())
        ? Number(value.trim())
        : Number.NaN;
  if (Number.isSafeInteger(parsed) && parsed > 0) {
    return { organizationId: parsed };
  }
  return { error: 'Dev.to organization id must be a positive whole number' };
}

function stripHtmlOutsideFences(markdown: string): string {
  return markdown
    .split(FENCED_CODE_BLOCKS_PATTERN)
    .map((part, index) =>
      index % 2 === 1 ? part : part.replace(HTML_TAGS_PATTERN, ''),
    )
    .join('');
}
