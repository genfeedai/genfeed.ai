import { parseDocument } from 'htmlparser2';
import { marked } from 'marked';
import { z } from 'zod';

/**
 * Pure HTML / Markdown → X API v2 `ArticleCreateDraftRequest` converter and
 * validator (#12653).
 *
 * Mirrors the live X API v2 OpenAPI schemas (`ArticleCreateDraftRequest`,
 * `ArticleCreateDraftContentState`, `additionalProperties: false` on every
 * object).
 */

export const X_ARTICLE_BLOCK_TYPES = [
  'unstyled',
  'header-one',
  'header-two',
  'unordered-list-item',
  'ordered-list-item',
  'blockquote',
  'atomic',
] as const;

export type XArticleBlockType = (typeof X_ARTICLE_BLOCK_TYPES)[number];

export const X_ARTICLE_INLINE_STYLES = [
  'bold',
  'italic',
  'strikethrough',
] as const;

export type XArticleInlineStyle = (typeof X_ARTICLE_INLINE_STYLES)[number];

export const X_ARTICLE_ENTITY_TYPES = [
  'post',
  'link',
  'image',
  'emoji',
  'markdown',
  'divider',
  'latex',
] as const;

export type XArticleEntityType = (typeof X_ARTICLE_ENTITY_TYPES)[number];

export const X_ARTICLE_ENTITY_MUTABILITIES = [
  'immutable',
  'mutable',
  'segmented',
] as const;

export type XArticleEntityMutability =
  (typeof X_ARTICLE_ENTITY_MUTABILITIES)[number];

/** Maximum combined weighted length of `markdown` entities enforced by X. */
export const X_ARTICLE_MARKDOWN_MAX_WEIGHTED_CHARS = 10_000;

export interface XArticleInlineStyleRange {
  length: number;
  offset: number;
  style: XArticleInlineStyle;
}

export interface XArticleEntityRange {
  key: number;
  length: number;
  offset: number;
}

export interface XArticleMediaItem {
  media_category: string;
  media_id: string;
}

export interface XArticleEntityData {
  caption?: string;
  entity_key?: string;
  markdown?: string;
  media_items?: XArticleMediaItem[];
  post_id?: string;
  url?: string;
}

export interface XArticleEntity {
  key: string;
  value: {
    data: XArticleEntityData;
    mutability: XArticleEntityMutability;
    type: XArticleEntityType;
  };
}

export interface XArticleBlock {
  entity_ranges?: XArticleEntityRange[];
  inline_style_ranges?: XArticleInlineStyleRange[];
  key?: string;
  text: string;
  type: XArticleBlockType;
}

export interface XArticleContentState {
  blocks: XArticleBlock[];
  entities: XArticleEntity[];
}

export interface XArticleCoverMedia {
  media_category: 'tweet_image';
  media_id: string;
}

export interface ArticleCreateDraftRequest {
  content_state: XArticleContentState;
  cover_media?: XArticleCoverMedia;
  title: string;
}

export interface ConvertToXArticleDraftInput {
  content: string;
  coverMediaId?: string;
  /** Map of normalized image URLs to uploaded X `media_id` values. */
  inlineMediaIds?: ReadonlyMap<string, string>;
  title: string;
}

export class XArticleValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XArticleValidationError';
  }
}

const xArticleInlineStyleRangeSchema = z
  .object({
    length: z.number().int().min(1),
    offset: z.number().int().min(0),
    style: z.enum(X_ARTICLE_INLINE_STYLES),
  })
  .strict();

const xArticleEntityRangeSchema = z
  .object({
    key: z.number().int().min(0),
    length: z.number().int().min(0),
    offset: z.number().int().min(0),
  })
  .strict();

const xArticleBlockDataSpanSchema = z
  .object({
    from_index: z.number().int().min(0),
    text: z.string(),
    to_index: z.number().int().min(0),
  })
  .strict();

const xArticleBlockDataSchema = z
  .object({
    cashtags: z.array(xArticleBlockDataSpanSchema).optional(),
    hashtags: z.array(xArticleBlockDataSpanSchema).optional(),
    mentions: z.array(xArticleBlockDataSpanSchema).optional(),
    urls: z.array(xArticleBlockDataSpanSchema).optional(),
  })
  .strict();

const xArticleBlockSchema = z
  .object({
    data: xArticleBlockDataSchema.optional(),
    entity_ranges: z.array(xArticleEntityRangeSchema).optional(),
    inline_style_ranges: z.array(xArticleInlineStyleRangeSchema).optional(),
    key: z.string().optional(),
    text: z.string(),
    type: z.enum(X_ARTICLE_BLOCK_TYPES),
  })
  .strict();

const xArticleMediaItemSchema = z
  .object({
    media_category: z.string().min(1),
    media_id: z.string().min(1),
  })
  .strict();

const xArticleEntityDataSchema = z
  .object({
    caption: z.string().optional(),
    entity_key: z.string().optional(),
    markdown: z.string().optional(),
    media_items: z.array(xArticleMediaItemSchema).optional(),
    post_id: z.string().optional(),
    url: z.string().optional(),
  })
  .strict();

const xArticleEntityValueSchema = z
  .object({
    data: xArticleEntityDataSchema,
    mutability: z.enum(X_ARTICLE_ENTITY_MUTABILITIES),
    type: z.enum(X_ARTICLE_ENTITY_TYPES),
  })
  .strict();

const xArticleEntitySchema = z
  .object({
    key: z.string().min(1),
    value: xArticleEntityValueSchema,
  })
  .strict();

const xArticleContentStateSchema = z
  .object({
    blocks: z.array(xArticleBlockSchema).min(1),
    entities: z.array(xArticleEntitySchema),
  })
  .strict();

const xArticleCoverMediaSchema = z
  .object({
    media_category: z.string().min(1),
    media_id: z.string().min(1),
  })
  .strict();

const articleCreateDraftRequestSchema = z
  .object({
    content_state: xArticleContentStateSchema,
    cover_media: xArticleCoverMediaSchema.optional(),
    title: z.string().trim().min(1),
  })
  .strict();

// DOM node helpers (structural typing over htmlparser2 / domhandler nodes)
interface DomNode {
  type: string;
}

interface DomTextNode extends DomNode {
  data: string;
  type: 'text';
}

interface DomElementNode extends DomNode {
  attribs: Record<string, string>;
  children: DomNode[];
  name: string;
  type: 'tag' | 'script' | 'style';
}

interface DomContainerNode extends DomNode {
  children: DomNode[];
}

function isTextNode(node: DomNode): node is DomTextNode {
  return node.type === 'text';
}

function isElementNode(node: DomNode): node is DomElementNode {
  return node.type === 'tag' || node.type === 'script' || node.type === 'style';
}

const HTML_BLOCK_TAG_PATTERN =
  /<(?:p|h[1-6]|ul|ol|li|blockquote|pre|table|div|hr|figure|img|section|article|br)\b/i;
const WHITESPACE_RUN_PATTERN = /[ \t\r\n]+/g;
const LEADING_WHITESPACE_PATTERN = /^[ \t\r\n]+/;
const TRAILING_WHITESPACE_PATTERN = /[ \t\r\n]+$/;
const CODE_LANGUAGE_CLASS_PATTERN =
  /(?:^|\s)(?:language|lang)-([a-z0-9_+#.-]+)/i;
const PIPE_PATTERN = /\|/g;
const NEWLINE_PATTERN = /\r?\n/g;
const CRLF_PATTERN = /\r\n/g;
const TRAILING_NEWLINE_PATTERN = /\n$/;
const BACKTICK_RUN_PATTERN = /`{3,}/g;

const IGNORED_TAGS = new Set([
  'button',
  'embed',
  'form',
  'head',
  'iframe',
  'input',
  'noscript',
  'object',
  'script',
  'select',
  'style',
  'svg',
  'textarea',
]);

const CONTAINER_TAGS = new Set([
  'article',
  'aside',
  'body',
  'div',
  'footer',
  'header',
  'html',
  'main',
  'nav',
  'section',
]);

const HEADING_ONE_TAGS = new Set(['h1', 'h2']);
const HEADING_TWO_TAGS = new Set(['h3', 'h4', 'h5', 'h6']);

const INLINE_STYLE_BY_TAG: Record<string, XArticleInlineStyle> = {
  b: 'bold',
  del: 'strikethrough',
  em: 'italic',
  i: 'italic',
  s: 'strikethrough',
  strike: 'strikethrough',
  strong: 'bold',
};

/**
 * Normalize a link or image URL. Only `http:` and `https:` URLs are accepted so
 * unsafe schemes (`javascript:`, `data:`, `file:`) never enter X payloads.
 */
function normalizeWebUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Reject relative or malformed URLs
  }
  return undefined;
}

/**
 * Normalize input content into an HTML string. If the input already contains
 * HTML block markup it is parsed directly; otherwise it is rendered as GFM
 * Markdown via `marked`.
 */
function normalizeToHtml(content: string): string {
  const trimmed = content.trim();
  if (!trimmed) {
    return '';
  }
  if (HTML_BLOCK_TAG_PATTERN.test(trimmed)) {
    return trimmed;
  }
  return marked.parse(trimmed, { async: false, gfm: true });
}

/**
 * Weighted character length matching X's weighted counting (ASCII/Latin-1 code
 * points count as 1, wide/CJK/emoji code points count as 2).
 */
export function measureWeightedChars(text: string): number {
  let weight = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    weight += codePoint <= 0x10ff ? 1 : 2;
  }
  return weight;
}

/** Extract unique valid `http(s)` inline image URLs from HTML or Markdown. */
export function extractArticleImageUrls(content: string): string[] {
  const html = normalizeToHtml(content);
  if (!html) return [];

  const document = parseDocument(html);
  const urls: string[] = [];
  const seen = new Set<string>();

  const walk = (nodes: DomNode[]) => {
    for (const node of nodes) {
      if (!isElementNode(node)) continue;
      const tag = node.name.toLowerCase();
      if (IGNORED_TAGS.has(tag)) continue;
      if (tag === 'img') {
        const url = normalizeWebUrl(node.attribs.src);
        if (url && !seen.has(url)) {
          seen.add(url);
          urls.push(url);
        }
        continue;
      }
      if (node.children?.length) {
        walk(node.children);
      }
    }
  };

  walk(document.children);
  return urls;
}

interface PendingLinkRange {
  length: number;
  offset: number;
  url: string;
}

interface InlineBuffer {
  links: PendingLinkRange[];
  styles: XArticleInlineStyleRange[];
  text: string;
}

function createInlineBuffer(): InlineBuffer {
  return { links: [], styles: [], text: '' };
}

function appendText(
  buffer: InlineBuffer,
  raw: string,
  preserveWhitespace = false,
): void {
  const normalized = preserveWhitespace
    ? raw
    : raw.replace(WHITESPACE_RUN_PATTERN, ' ');
  if (!normalized) return;

  // Avoid duplicate spaces across adjacent inline nodes
  if (
    !preserveWhitespace &&
    normalized.startsWith(' ') &&
    (buffer.text.endsWith(' ') || buffer.text.endsWith('\n'))
  ) {
    const stripped = normalized.slice(1);
    if (!stripped) return;
    buffer.text += stripped;
    return;
  }
  buffer.text += normalized;
}

function extractPlainText(nodes: DomNode[]): string {
  let out = '';
  for (const node of nodes) {
    if (isTextNode(node)) {
      out += node.data;
    } else if (isElementNode(node)) {
      const tag = node.name.toLowerCase();
      if (IGNORED_TAGS.has(tag)) continue;
      if (tag === 'br') {
        out += '\n';
      } else if (node.children?.length) {
        out += extractPlainText(node.children);
      }
    }
  }
  return out;
}

function formatCodeFenceMarkdown(codeText: string, language?: string): string {
  const cleaned = codeText
    .replace(CRLF_PATTERN, '\n')
    .replace(TRAILING_NEWLINE_PATTERN, '');
  let maxBackticks = 2;
  for (const match of cleaned.matchAll(BACKTICK_RUN_PATTERN)) {
    maxBackticks = Math.max(maxBackticks, match[0].length);
  }
  const fence = '`'.repeat(maxBackticks + 1);
  const lang = language ? language.trim() : '';
  return `${fence}${lang}\n${cleaned}\n${fence}`;
}

function convertTableToGfmMarkdown(tableNode: DomElementNode): string | null {
  const rows: string[][] = [];

  const collectRows = (nodes: DomNode[]) => {
    for (const node of nodes) {
      if (!isElementNode(node)) continue;
      const tag = node.name.toLowerCase();
      if (IGNORED_TAGS.has(tag)) continue;
      if (tag === 'tr') {
        const cells: string[] = [];
        for (const cellNode of node.children ?? []) {
          if (!isElementNode(cellNode)) continue;
          const cellTag = cellNode.name.toLowerCase();
          if (cellTag === 'th' || cellTag === 'td') {
            const cellText = extractPlainText(cellNode.children ?? [])
              .replace(NEWLINE_PATTERN, ' ')
              .replace(WHITESPACE_RUN_PATTERN, ' ')
              .trim()
              .replace(PIPE_PATTERN, '\\|');
            cells.push(cellText);
          }
        }
        if (cells.length > 0) {
          rows.push(cells);
        }
      } else if (node.children?.length) {
        collectRows(node.children);
      }
    }
  };

  collectRows(tableNode.children ?? []);
  if (rows.length === 0) return null;

  const colCount = Math.max(...rows.map((row) => row.length));
  if (colCount === 0) return null;

  const padRow = (row: string[]) => {
    const padded = [...row];
    while (padded.length < colCount) {
      padded.push('');
    }
    return `| ${padded.join(' | ')} |`;
  };

  const header = padRow(rows[0]);
  const separator = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  const body = rows.slice(1).map(padRow);
  return [header, separator, ...body].join('\n');
}

class XArticleBuilder {
  readonly blocks: XArticleBlock[] = [];
  readonly entities: XArticleEntity[] = [];

  constructor(private readonly inlineMediaIds?: ReadonlyMap<string, string>) {}

  addEntity(value: XArticleEntity['value']): number {
    const key = this.entities.length;
    this.entities.push({ key: String(key), value });
    return key;
  }

  emitAtomicEntity(value: XArticleEntity['value']): void {
    const key = this.addEntity(value);
    this.blocks.push({
      entity_ranges: [{ key, length: 1, offset: 0 }],
      text: ' ',
      type: 'atomic',
    });
  }

  emitDivider(): void {
    this.emitAtomicEntity({
      data: {},
      mutability: 'immutable',
      type: 'divider',
    });
  }

  emitMarkdown(markdown: string): void {
    const trimmed = markdown.trim();
    if (!trimmed) return;
    this.emitAtomicEntity({
      data: { markdown: trimmed },
      mutability: 'mutable',
      type: 'markdown',
    });
  }

  emitImage(rawSrc: string | undefined, caption?: string): void {
    const url = normalizeWebUrl(rawSrc);
    if (!url) return;
    const mediaId = this.inlineMediaIds?.get(url);
    if (!mediaId) return;
    const trimmedCaption = caption?.trim();
    this.emitAtomicEntity({
      data: {
        ...(trimmedCaption ? { caption: trimmedCaption } : {}),
        media_items: [{ media_category: 'tweet_image', media_id: mediaId }],
      },
      mutability: 'immutable',
      type: 'image',
    });
  }

  flushInlineBuffer(type: XArticleBlockType, buffer: InlineBuffer): void {
    const leadingMatch = buffer.text.match(LEADING_WHITESPACE_PATTERN);
    const leadTrim = leadingMatch ? leadingMatch[0].length : 0;
    const text = buffer.text
      .replace(LEADING_WHITESPACE_PATTERN, '')
      .replace(TRAILING_WHITESPACE_PATTERN, '');

    if (!text) {
      return;
    }

    const inlineStyleRanges: XArticleInlineStyleRange[] = [];
    for (const range of buffer.styles) {
      const start = Math.max(0, range.offset - leadTrim);
      const end = Math.min(text.length, range.offset + range.length - leadTrim);
      if (end > start) {
        inlineStyleRanges.push({
          length: end - start,
          offset: start,
          style: range.style,
        });
      }
    }

    const entityRanges: XArticleEntityRange[] = [];
    for (const link of buffer.links) {
      const start = Math.max(0, link.offset - leadTrim);
      const end = Math.min(text.length, link.offset + link.length - leadTrim);
      if (end > start) {
        const key = this.addEntity({
          data: { url: link.url },
          mutability: 'mutable',
          type: 'link',
        });
        entityRanges.push({
          key,
          length: end - start,
          offset: start,
        });
      }
    }

    const block: XArticleBlock = {
      ...(entityRanges.length > 0 ? { entity_ranges: entityRanges } : {}),
      ...(inlineStyleRanges.length > 0
        ? { inline_style_ranges: inlineStyleRanges }
        : {}),
      text,
      type,
    };
    this.blocks.push(block);
  }

  collectInlineNodes(
    nodes: DomNode[],
    blockType: XArticleBlockType,
    buffer: InlineBuffer,
    activeStyles: ReadonlySet<XArticleInlineStyle> = new Set(),
  ): void {
    for (const node of nodes) {
      if (isTextNode(node)) {
        const startOffset = buffer.text.length;
        appendText(buffer, node.data);
        const addedLength = buffer.text.length - startOffset;
        if (addedLength > 0) {
          for (const style of activeStyles) {
            buffer.styles.push({
              length: addedLength,
              offset: startOffset,
              style,
            });
          }
        }
        continue;
      }

      if (!isElementNode(node)) continue;
      const tag = node.name.toLowerCase();
      if (IGNORED_TAGS.has(tag)) continue;

      if (tag === 'br') {
        buffer.text += '\n';
        continue;
      }

      if (tag === 'img') {
        // Split inline images into their own atomic blocks so they render natively.
        this.flushInlineBuffer(blockType, buffer);
        buffer.text = '';
        buffer.styles = [];
        buffer.links = [];
        this.emitImage(node.attribs.src, node.attribs.alt);
        continue;
      }

      if (tag === 'a') {
        const url = normalizeWebUrl(node.attribs.href);
        const linkStart = buffer.text.length;
        this.collectInlineNodes(
          node.children ?? [],
          blockType,
          buffer,
          activeStyles,
        );
        const linkEnd = buffer.text.length;
        if (url && linkEnd > linkStart) {
          buffer.links.push({
            length: linkEnd - linkStart,
            offset: linkStart,
            url,
          });
        }
        continue;
      }

      const inlineStyle = INLINE_STYLE_BY_TAG[tag];
      if (inlineStyle) {
        const nextStyles = new Set(activeStyles);
        nextStyles.add(inlineStyle);
        this.collectInlineNodes(
          node.children ?? [],
          blockType,
          buffer,
          nextStyles,
        );
        continue;
      }

      // Recurse into other inline wrappers (`span`, `code`, `mark`, `u`, `sup`, etc.)
      this.collectInlineNodes(
        node.children ?? [],
        blockType,
        buffer,
        activeStyles,
      );
    }
  }

  processBlockNodes(
    nodes: DomNode[],
    defaultBlockType: XArticleBlockType = 'unstyled',
  ): void {
    let strayInline = createInlineBuffer();
    const flushStray = () => {
      if (strayInline.text.trim()) {
        this.flushInlineBuffer(defaultBlockType, strayInline);
      }
      strayInline = createInlineBuffer();
    };

    for (const node of nodes) {
      if (isTextNode(node)) {
        if (node.data.trim() || strayInline.text) {
          this.collectInlineNodes([node], defaultBlockType, strayInline);
        }
        continue;
      }

      if (!isElementNode(node)) continue;
      const tag = node.name.toLowerCase();
      if (IGNORED_TAGS.has(tag)) continue;

      if (CONTAINER_TAGS.has(tag)) {
        flushStray();
        this.processBlockNodes(node.children ?? [], defaultBlockType);
        continue;
      }

      if (HEADING_ONE_TAGS.has(tag)) {
        flushStray();
        const buffer = createInlineBuffer();
        this.collectInlineNodes(node.children ?? [], 'header-one', buffer);
        this.flushInlineBuffer('header-one', buffer);
        continue;
      }

      if (HEADING_TWO_TAGS.has(tag)) {
        flushStray();
        const buffer = createInlineBuffer();
        this.collectInlineNodes(node.children ?? [], 'header-two', buffer);
        this.flushInlineBuffer('header-two', buffer);
        continue;
      }

      if (tag === 'p') {
        flushStray();
        const buffer = createInlineBuffer();
        this.collectInlineNodes(node.children ?? [], defaultBlockType, buffer);
        this.flushInlineBuffer(defaultBlockType, buffer);
        continue;
      }

      if (tag === 'ul' || tag === 'ol') {
        flushStray();
        this.processList(
          node,
          tag === 'ul' ? 'unordered-list-item' : 'ordered-list-item',
        );
        continue;
      }

      if (tag === 'blockquote') {
        flushStray();
        this.processBlockNodes(node.children ?? [], 'blockquote');
        continue;
      }

      if (tag === 'hr') {
        flushStray();
        this.emitDivider();
        continue;
      }

      if (tag === 'pre') {
        flushStray();
        this.processCodeBlock(node);
        continue;
      }

      if (tag === 'table') {
        flushStray();
        const markdown = convertTableToGfmMarkdown(node);
        if (markdown) {
          this.emitMarkdown(markdown);
        }
        continue;
      }

      if (tag === 'figure') {
        flushStray();
        this.processFigure(node);
        continue;
      }

      if (tag === 'img') {
        flushStray();
        this.emitImage(node.attribs.src, node.attribs.alt);
        continue;
      }

      // Inline element directly inside container/document
      this.collectInlineNodes([node], defaultBlockType, strayInline);
    }

    flushStray();
  }

  private processList(
    listNode: DomElementNode,
    itemType: 'unordered-list-item' | 'ordered-list-item',
  ): void {
    for (const child of listNode.children ?? []) {
      if (!isElementNode(child)) continue;
      const tag = child.name.toLowerCase();
      if (tag === 'li') {
        this.processListItem(child, itemType);
      } else if (tag === 'ul') {
        this.processList(child, 'unordered-list-item');
      } else if (tag === 'ol') {
        this.processList(child, 'ordered-list-item');
      }
    }
  }

  private processListItem(
    itemNode: DomElementNode,
    itemType: 'unordered-list-item' | 'ordered-list-item',
  ): void {
    const inlineNodes: DomNode[] = [];
    const nestedLists: DomElementNode[] = [];

    for (const child of itemNode.children ?? []) {
      if (isElementNode(child)) {
        const tag = child.name.toLowerCase();
        if (tag === 'ul' || tag === 'ol') {
          nestedLists.push(child);
          continue;
        }
        if (tag === 'p') {
          if (inlineNodes.length > 0) {
            const buffer = createInlineBuffer();
            this.collectInlineNodes(inlineNodes, itemType, buffer);
            this.flushInlineBuffer(itemType, buffer);
            inlineNodes.length = 0;
          }
          const buffer = createInlineBuffer();
          this.collectInlineNodes(child.children ?? [], itemType, buffer);
          this.flushInlineBuffer(itemType, buffer);
          continue;
        }
      }
      inlineNodes.push(child);
    }

    if (inlineNodes.length > 0) {
      const buffer = createInlineBuffer();
      this.collectInlineNodes(inlineNodes, itemType, buffer);
      this.flushInlineBuffer(itemType, buffer);
    }

    for (const nested of nestedLists) {
      const nestedType =
        nested.name.toLowerCase() === 'ul'
          ? 'unordered-list-item'
          : 'ordered-list-item';
      this.processList(nested, nestedType);
    }
  }

  private processCodeBlock(preNode: DomElementNode): void {
    const codeChild = (preNode.children ?? []).find(
      (child): child is DomElementNode =>
        isElementNode(child) && child.name.toLowerCase() === 'code',
    );
    const className = codeChild?.attribs.class ?? preNode.attribs.class ?? '';
    const langMatch = className.match(CODE_LANGUAGE_CLASS_PATTERN);
    const language = langMatch?.[1];
    const rawCode = extractPlainText(
      codeChild ? (codeChild.children ?? []) : (preNode.children ?? []),
    );
    if (!rawCode.trim()) return;
    this.emitMarkdown(formatCodeFenceMarkdown(rawCode, language));
  }

  private processFigure(figureNode: DomElementNode): void {
    const imgNode = (figureNode.children ?? []).find(
      (child): child is DomElementNode =>
        isElementNode(child) && child.name.toLowerCase() === 'img',
    );
    if (!imgNode) {
      this.processBlockNodes(figureNode.children ?? []);
      return;
    }

    const figcaptionNode = (figureNode.children ?? []).find(
      (child): child is DomElementNode =>
        isElementNode(child) && child.name.toLowerCase() === 'figcaption',
    );
    const caption = figcaptionNode
      ? extractPlainText(figcaptionNode.children ?? [])
          .replace(WHITESPACE_RUN_PATTERN, ' ')
          .trim()
      : imgNode.attribs.alt;

    this.emitImage(imgNode.attribs.src, caption);
  }
}

/**
 * Validate an `ArticleCreateDraftRequest` against X API v2's strict OpenAPI
 * constraints before sending a network request.
 */
export function validateXArticleDraftRequest(
  payload: ArticleCreateDraftRequest,
): ArticleCreateDraftRequest {
  const parsed = articleCreateDraftRequestSchema.safeParse(payload);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'payload'}: ${issue.message}`)
      .join('; ');
    throw new XArticleValidationError(
      `Invalid X Article draft payload: ${details}`,
    );
  }

  const entityKeys = new Set<string>();
  let totalMarkdownWeight = 0;

  for (const entity of parsed.data.content_state.entities) {
    if (entityKeys.has(entity.key)) {
      throw new XArticleValidationError(
        `Duplicate X Article entity key: ${entity.key}`,
      );
    }
    entityKeys.add(entity.key);

    if (entity.value.type === 'markdown') {
      const markdown = entity.value.data.markdown ?? '';
      totalMarkdownWeight += measureWeightedChars(markdown);
    }
    if (entity.value.type === 'link' && !entity.value.data.url) {
      throw new XArticleValidationError(
        `X Article link entity "${entity.key}" is missing data.url`,
      );
    }
    if (
      entity.value.type === 'image' &&
      (!entity.value.data.media_items ||
        entity.value.data.media_items.length === 0)
    ) {
      throw new XArticleValidationError(
        `X Article image entity "${entity.key}" is missing data.media_items`,
      );
    }
  }

  if (totalMarkdownWeight > X_ARTICLE_MARKDOWN_MAX_WEIGHTED_CHARS) {
    throw new XArticleValidationError(
      `X Article code blocks and tables exceed the ${X_ARTICLE_MARKDOWN_MAX_WEIGHTED_CHARS} weighted-character Markdown limit (${totalMarkdownWeight}).`,
    );
  }

  for (const [
    blockIndex,
    block,
  ] of parsed.data.content_state.blocks.entries()) {
    const textLength = block.text.length;

    for (const styleRange of block.inline_style_ranges ?? []) {
      if (styleRange.offset + styleRange.length > textLength) {
        throw new XArticleValidationError(
          `Block ${blockIndex} inline style range (${styleRange.offset}+${styleRange.length}) exceeds text length (${textLength}).`,
        );
      }
    }

    for (const entityRange of block.entity_ranges ?? []) {
      if (entityRange.offset + entityRange.length > textLength) {
        throw new XArticleValidationError(
          `Block ${blockIndex} entity range (${entityRange.offset}+${entityRange.length}) exceeds text length (${textLength}).`,
        );
      }
      if (!entityKeys.has(String(entityRange.key))) {
        throw new XArticleValidationError(
          `Block ${blockIndex} references missing entity key ${entityRange.key}.`,
        );
      }
    }
  }

  return payload;
}

/**
 * Convert Genfeed article title + HTML/Markdown content (plus optional uploaded
 * cover and inline media IDs) into a validated X API v2
 * `ArticleCreateDraftRequest`.
 */
export function convertToXArticleDraft(
  input: ConvertToXArticleDraftInput,
): ArticleCreateDraftRequest {
  const title = input.title.trim();
  if (!title) {
    throw new XArticleValidationError('X Article requires a non-empty title.');
  }

  const html = normalizeToHtml(input.content);
  if (!html) {
    throw new XArticleValidationError(
      'X Article requires non-empty body content.',
    );
  }

  const document = parseDocument(html) as DomContainerNode;
  const builder = new XArticleBuilder(input.inlineMediaIds);
  builder.processBlockNodes(document.children ?? []);

  if (builder.blocks.length === 0) {
    throw new XArticleValidationError(
      'X Article body produced no publishable content blocks.',
    );
  }

  const request: ArticleCreateDraftRequest = {
    content_state: {
      blocks: builder.blocks,
      entities: builder.entities,
    },
    ...(input.coverMediaId?.trim()
      ? {
          cover_media: {
            media_category: 'tweet_image',
            media_id: input.coverMediaId.trim(),
          },
        }
      : {}),
    title,
  };

  return validateXArticleDraftRequest(request);
}
