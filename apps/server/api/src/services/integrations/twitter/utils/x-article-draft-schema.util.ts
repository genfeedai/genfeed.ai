import { z } from 'zod';

/**
 * Strict X API v2 `ArticleCreateDraftRequest` schema and validator (#12653).
 *
 * Mirrors X's live OpenAPI schemas (`additionalProperties: false` on every
 * object) and enforces range bounds plus the 10,000 weighted-char ceiling for
 * `markdown` entities before hitting X.
 */

const X_ARTICLE_BLOCK_TYPES = [
  'unstyled',
  'header-one',
  'header-two',
  'unordered-list-item',
  'ordered-list-item',
  'blockquote',
  'atomic',
] as const;

export type XArticleBlockType = (typeof X_ARTICLE_BLOCK_TYPES)[number];

const X_ARTICLE_INLINE_STYLES = ['bold', 'italic', 'strikethrough'] as const;

export type XArticleInlineStyle = (typeof X_ARTICLE_INLINE_STYLES)[number];

const X_ARTICLE_ENTITY_TYPES = [
  'post',
  'link',
  'image',
  'emoji',
  'markdown',
  'divider',
  'latex',
] as const;

type XArticleEntityType = (typeof X_ARTICLE_ENTITY_TYPES)[number];

const X_ARTICLE_ENTITY_MUTABILITIES = [
  'immutable',
  'mutable',
  'segmented',
] as const;

type XArticleEntityMutability = (typeof X_ARTICLE_ENTITY_MUTABILITIES)[number];

const X_ARTICLE_MARKDOWN_MAX_WEIGHTED_CHARS = 10_000;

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

interface XArticleMediaItem {
  media_category: string;
  media_id: string;
}

interface XArticleEntityData {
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

interface XArticleContentState {
  blocks: XArticleBlock[];
  entities: XArticleEntity[];
}

interface XArticleCoverMedia {
  media_category: 'tweet_image';
  media_id: string;
}

export interface ArticleCreateDraftRequest {
  content_state: XArticleContentState;
  cover_media?: XArticleCoverMedia;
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

const xArticleEntitySchema = z
  .object({
    key: z.string().min(1),
    value: z
      .object({
        data: xArticleEntityDataSchema,
        mutability: z.enum(X_ARTICLE_ENTITY_MUTABILITIES),
        type: z.enum(X_ARTICLE_ENTITY_TYPES),
      })
      .strict(),
  })
  .strict();

const articleCreateDraftRequestSchema = z
  .object({
    content_state: z
      .object({
        blocks: z.array(xArticleBlockSchema).min(1),
        entities: z.array(xArticleEntitySchema),
      })
      .strict(),
    cover_media: z
      .object({
        media_category: z.string().min(1),
        media_id: z.string().min(1),
      })
      .strict()
      .optional(),
    title: z.string().trim().min(1),
  })
  .strict();

function measureWeightedChars(text: string): number {
  let weight = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    weight += codePoint <= 0x10ff ? 1 : 2;
  }
  return weight;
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
      totalMarkdownWeight += measureWeightedChars(
        entity.value.data.markdown ?? '',
      );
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
