import { parseDocument } from 'htmlparser2';
import { marked } from 'marked';
import {
  type ArticleCreateDraftRequest,
  validateXArticleDraftRequest,
  type XArticleBlock,
  type XArticleBlockType,
  type XArticleEntity,
  type XArticleEntityRange,
  type XArticleInlineStyle,
  type XArticleInlineStyleRange,
  XArticleValidationError,
} from './x-article-draft-schema.util';

export {
  type ArticleCreateDraftRequest,
  validateXArticleDraftRequest,
  XArticleValidationError,
};

interface ConvertToXArticleDraftInput {
  content: string;
  coverMediaId?: string;
  /** Map of normalized image URLs to uploaded X `media_id` values. */
  inlineMediaIds?: ReadonlyMap<string, string>;
  title: string;
}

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
const BACKSLASH_PATTERN = /\\/g;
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

function normalizeToHtml(content: string): string {
  const trimmed = content.trim();
  if (!trimmed) return '';
  if (HTML_BLOCK_TAG_PATTERN.test(trimmed)) return trimmed;
  return marked.parse(trimmed, { async: false, gfm: true });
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
      if (node.children?.length) walk(node.children);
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

function appendText(buffer: InlineBuffer, raw: string): void {
  const normalized = raw.replace(WHITESPACE_RUN_PATTERN, ' ');
  if (!normalized) return;

  if (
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
      if (tag === 'br') out += '\n';
      else if (node.children?.length) out += extractPlainText(node.children);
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
  return `${fence}${language ? language.trim() : ''}\n${cleaned}\n${fence}`;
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
            cells.push(
              extractPlainText(cellNode.children ?? [])
                .replace(NEWLINE_PATTERN, ' ')
                .replace(WHITESPACE_RUN_PATTERN, ' ')
                .trim()
                // Backslashes first, so one in the text cannot unescape a pipe.
                .replace(BACKSLASH_PATTERN, '\\\\')
                .replace(PIPE_PATTERN, '\\|'),
            );
          }
        }
        if (cells.length > 0) rows.push(cells);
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
    while (padded.length < colCount) padded.push('');
    return `| ${padded.join(' | ')} |`;
  };

  const separator = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  return [padRow(rows[0]), separator, ...rows.slice(1).map(padRow)].join('\n');
}

class XArticleBuilder {
  readonly blocks: XArticleBlock[] = [];
  readonly entities: XArticleEntity[] = [];

  constructor(private readonly inlineMediaIds?: ReadonlyMap<string, string>) {}

  private addEntity(value: XArticleEntity['value']): number {
    const key = this.entities.length;
    this.entities.push({ key: String(key), value });
    return key;
  }

  private emitAtomicEntity(value: XArticleEntity['value']): void {
    const key = this.addEntity(value);
    this.blocks.push({
      entity_ranges: [{ key, length: 1, offset: 0 }],
      text: ' ',
      type: 'atomic',
    });
  }

  private emitImage(rawSrc: string | undefined, caption?: string): void {
    const url = normalizeWebUrl(rawSrc);
    const mediaId = url ? this.inlineMediaIds?.get(url) : undefined;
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

  private flushInlineBuffer(
    type: XArticleBlockType,
    buffer: InlineBuffer,
  ): void {
    const leadingMatch = buffer.text.match(LEADING_WHITESPACE_PATTERN);
    const leadTrim = leadingMatch ? leadingMatch[0].length : 0;
    const text = buffer.text
      .replace(LEADING_WHITESPACE_PATTERN, '')
      .replace(TRAILING_WHITESPACE_PATTERN, '');
    if (!text) return;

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
        entityRanges.push({ key, length: end - start, offset: start });
      }
    }

    this.blocks.push({
      ...(entityRanges.length > 0 ? { entity_ranges: entityRanges } : {}),
      ...(inlineStyleRanges.length > 0
        ? { inline_style_ranges: inlineStyleRanges }
        : {}),
      text,
      type,
    });
  }

  private collectInlineNodes(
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
      const nextStyles = inlineStyle
        ? new Set([...activeStyles, inlineStyle])
        : activeStyles;
      this.collectInlineNodes(
        node.children ?? [],
        blockType,
        buffer,
        nextStyles,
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

      if (HEADING_ONE_TAGS.has(tag) || HEADING_TWO_TAGS.has(tag)) {
        flushStray();
        const headingType: XArticleBlockType = HEADING_ONE_TAGS.has(tag)
          ? 'header-one'
          : 'header-two';
        const buffer = createInlineBuffer();
        this.collectInlineNodes(node.children ?? [], headingType, buffer);
        this.flushInlineBuffer(headingType, buffer);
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
        this.emitAtomicEntity({
          data: {},
          mutability: 'immutable',
          type: 'divider',
        });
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
          this.emitAtomicEntity({
            data: { markdown },
            mutability: 'mutable',
            type: 'markdown',
          });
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
      if (tag === 'li') this.processListItem(child, itemType);
      else if (tag === 'ul') this.processList(child, 'unordered-list-item');
      else if (tag === 'ol') this.processList(child, 'ordered-list-item');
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
      this.processList(
        nested,
        nested.name.toLowerCase() === 'ul'
          ? 'unordered-list-item'
          : 'ordered-list-item',
      );
    }
  }

  private processCodeBlock(preNode: DomElementNode): void {
    const codeChild = (preNode.children ?? []).find(
      (child): child is DomElementNode =>
        isElementNode(child) && child.name.toLowerCase() === 'code',
    );
    const className = codeChild?.attribs.class ?? preNode.attribs.class ?? '';
    const language = className.match(CODE_LANGUAGE_CLASS_PATTERN)?.[1];
    const rawCode = extractPlainText(
      codeChild ? (codeChild.children ?? []) : (preNode.children ?? []),
    );
    if (!rawCode.trim()) return;
    this.emitAtomicEntity({
      data: { markdown: formatCodeFenceMarkdown(rawCode, language) },
      mutability: 'mutable',
      type: 'markdown',
    });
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
