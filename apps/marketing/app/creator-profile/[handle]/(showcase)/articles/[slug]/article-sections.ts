import { findHtmlBlocks, stripHtmlTags } from '@genfeedai/contracts/constants';
import type {
  ArticleSection,
  ArticleSections,
} from '@props/content/public-article.props';

const HEADING_OPENING_PATTERN = /<h([23])(?=[\s>])/gi;
const ID_ATTRIBUTE_PATTERN = /\sid\s*=\s*(["'])(.*?)\1/i;
const NON_ALPHANUMERIC_RUNS_PATTERN = /[^a-z0-9]+/g;
const EDGE_HYPHENS_PATTERN = /^-+|-+$/g;
const MAX_ID_LENGTH = 80;
const SOURCES_LABEL_PATTERN =
  /^(?:sources|references|further reading|sources and further reading)$/i;
const LIST_ITEM_PATTERN = /<li[\s>]/gi;

const HTML_ENTITIES: Record<string, string> = {
  '&#39;': "'",
  '&amp;': '&',
  '&apos;': "'",
  '&gt;': '>',
  '&lt;': '<',
  '&nbsp;': ' ',
  '&quot;': '"',
};
const HTML_ENTITY_PATTERN = /&(?:#39|amp|apos|gt|lt|nbsp|quot);/g;

function headingText(innerHtml: string): string {
  return stripHtmlTags(innerHtml)
    .replace(HTML_ENTITY_PATTERN, (entity) => HTML_ENTITIES[entity] ?? entity)
    .replace(/\s+/g, ' ')
    .trim();
}

function slugifyHeading(label: string): string {
  return label
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(NON_ALPHANUMERIC_RUNS_PATTERN, '-')
    .slice(0, MAX_ID_LENGTH)
    .replace(EDGE_HYPHENS_PATTERN, '');
}

/**
 * A "Sources" list is reference material: ten links between the conclusion and
 * the footer push the end of the article a screen away. The heading stays
 * where it is, so the outline and `#sources` links keep working, and the list
 * beneath it folds into a native `details` that is closed until asked for.
 * No script: the fold works before the page hydrates.
 */
function foldSourcesSection(
  html: string,
  sections: readonly ArticleSection[],
): string {
  const source = sections.find(
    (section) =>
      section.level === 2 && SOURCES_LABEL_PATTERN.test(section.label),
  );
  const headingStart = source ? html.indexOf(`<h2 id="${source.id}"`) : -1;
  const headingEnd =
    headingStart === -1 ? -1 : html.indexOf('</h2>', headingStart);
  if (headingEnd === -1) {
    return html;
  }

  const bodyStart = headingEnd + '</h2>'.length;
  const nextHeading = html.indexOf('<h2', bodyStart);
  const bodyEnd = nextHeading === -1 ? html.length : nextHeading;
  const body = html.slice(bodyStart, bodyEnd).trim();
  if (!body) {
    return html;
  }

  const count = body.match(LIST_ITEM_PATTERN)?.length ?? 0;
  const noun = count === 1 ? 'source' : 'sources';
  const openLabel = count > 0 ? `Show ${count} ${noun}` : 'Show sources';
  return `${html.slice(0, bodyStart)}<details class="gen-article-sources"><summary><span class="gen-sources-closed">${openLabel}</span><span class="gen-sources-open">Hide ${noun}</span></summary>${body}</details>${html.slice(bodyEnd)}`;
}

/**
 * Gives every h2 and h3 of an already-sanitized article body a stable id
 * derived from its text (`#stage-1-build-the-cast`) plus a `#` link to
 * itself, and returns the outline. Done on the server so anchors exist in the
 * first byte a reader or crawler receives, and a shared `#section` link lands
 * before any script runs.
 */
export function buildArticleSections(sanitizedHtml: string): ArticleSections {
  const sections: ArticleSection[] = [];
  const usedIds = new Map<string, number>();

  let html = '';
  let copied = 0;

  for (const heading of findHtmlBlocks(
    sanitizedHtml,
    HEADING_OPENING_PATTERN,
    (rawLevel) => new RegExp(`</h${rawLevel}>`, 'gi'),
  )) {
    const label = headingText(heading.inner);
    if (!label) {
      continue;
    }

    const level = sanitizedHtml[heading.start + 2] === '2' ? 2 : 3;
    const attributes = sanitizedHtml.slice(
      heading.start + '<h2'.length,
      sanitizedHtml.indexOf('>', heading.start),
    );
    const existingId = attributes.match(ID_ATTRIBUTE_PATTERN)?.[2];
    const baseId =
      slugifyHeading(existingId ?? '') || slugifyHeading(label) || 'section';
    let id = baseId;
    let suffix = usedIds.get(baseId) ?? 1;
    while (usedIds.has(id)) {
      suffix += 1;
      id = `${baseId}-${suffix}`;
    }
    usedIds.set(baseId, suffix);
    if (id !== baseId) usedIds.set(id, 1);
    sections.push({ id, label, level });

    const keptAttributes = attributes.replace(ID_ATTRIBUTE_PATTERN, '');
    html += `${sanitizedHtml.slice(copied, heading.start)}<h${level} id="${id}" class="scroll-mt-24"${keptAttributes}>${heading.inner}<a class="gen-heading-anchor" href="#${id}" aria-label="Copy link to section ${id}">#</a></h${level}>`;
    copied = heading.end;
  }
  html += sanitizedHtml.slice(copied);

  return { html: foldSourcesSection(html, sections), sections };
}
