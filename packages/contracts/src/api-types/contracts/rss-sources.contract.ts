import { z } from 'zod';
import { RssApprovalMode, RssImportPolicy } from '../..';
import { findHtmlBlocks } from '../../constants/html-markup.constant';

const LT_ENTITIES_PATTERN = /&lt;/g;
const GT_ENTITIES_PATTERN = /&gt;/g;
const QUOT_ENTITIES_PATTERN = /&quot;/g;
const APOS_ENTITIES_PATTERN = /&apos;/g;
const AMP_ENTITIES_PATTERN = /&amp;/g;
const ATOM_ENTRY_TAG_PATTERN = /<entry[\s>]/i;

export const rssTargetChannelSchema = z.object({
  credentialId: z.string().min(1),
  platform: z.string().min(1),
  signatureId: z.string().min(1).optional(),
});

/**
 * No defaults here: the update schema is built from this one, and a default
 * there would overwrite a stored setting the edit does not name.
 */
export const persistRssSourceInputSchema = z.object({
  approvalMode: z.nativeEnum(RssApprovalMode).optional(),
  brandId: z.string().min(1).optional(),
  feedUrl: z.string().url(),
  importPolicy: z.nativeEnum(RssImportPolicy).optional(),
  isEnabled: z.boolean().optional(),
  label: z.string().min(1).max(120),
  targetChannels: z.array(rssTargetChannelSchema).min(1),
  timezone: z.string().min(1).optional(),
});

export const updateRssSourceInputSchema = persistRssSourceInputSchema.partial();

export type PersistRssSourceInput = z.infer<typeof persistRssSourceInputSchema>;
export type UpdateRssSourceInput = z.infer<typeof updateRssSourceInputSchema>;
export type RssTargetChannel = z.infer<typeof rssTargetChannelSchema>;

export interface ParsedRssFeedItem {
  guid: string;
  imageUrl: string | null;
  publishedAt: string | null;
  summary: string | null;
  title: string;
  url: string;
}

function decodeCdataSections(value: string): string {
  const prefix = '<![CDATA[';
  const suffix = ']]>';
  let result = '';
  let cursor = 0;

  while (cursor < value.length) {
    const start = value.indexOf(prefix, cursor);
    if (start === -1) {
      result += value.slice(cursor);
      break;
    }
    result += value.slice(cursor, start);
    const contentStart = start + prefix.length;
    const end = value.indexOf(suffix, contentStart);
    if (end === -1) {
      result += value.slice(start);
      break;
    }
    result += value.slice(contentStart, end);
    cursor = end + suffix.length;
  }

  return result;
}

function decodeXmlEntities(value: string): string {
  return decodeCdataSections(value)
    .replace(LT_ENTITIES_PATTERN, '<')
    .replace(GT_ENTITIES_PATTERN, '>')
    .replace(QUOT_ENTITIES_PATTERN, '"')
    .replace(APOS_ENTITIES_PATTERN, "'")
    .replace(AMP_ENTITIES_PATTERN, '&')
    .trim();
}

/** The body of every `<tag …>…</tag>`, in document order. */
function collectBlocks(xml: string, tag: string): string[] {
  return findHtmlBlocks(
    xml,
    new RegExp(`<${tag}(?=[\\s>])`, 'gi'),
    () => new RegExp(`</${tag}>`, 'gi'),
  ).map((block) => block.inner);
}

function firstTag(xml: string, tag: string): string | null {
  const [body] = collectBlocks(xml, tag);
  return body ? decodeXmlEntities(body) : null;
}

function firstAttribute(
  xml: string,
  tag: string,
  attribute: string,
): string | null {
  const value = new RegExp(`\\s${attribute}=["']([^"']+)["']`, 'i');
  for (const [openingTag] of xml.matchAll(new RegExp(`<${tag}[^<>]*>`, 'gi'))) {
    const match = value.exec(openingTag);
    if (match?.[1]) {
      return decodeXmlEntities(match[1]);
    }
  }
  return null;
}

function toIsoDate(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function parseRss20Items(xml: string): ParsedRssFeedItem[] {
  return collectBlocks(xml, 'item').flatMap((block) => {
    const url = firstTag(block, 'link') ?? firstTag(block, 'guid');
    const title = firstTag(block, 'title');
    if (!url || !title) {
      return [];
    }
    const guid = firstTag(block, 'guid') ?? url;
    const enclosureImage = firstAttribute(block, 'enclosure', 'url');
    const mediaImage = firstAttribute(block, 'media:content', 'url');
    return [
      {
        guid,
        imageUrl: mediaImage ?? enclosureImage,
        publishedAt: toIsoDate(
          firstTag(block, 'pubDate') ?? firstTag(block, 'dc:date'),
        ),
        summary: firstTag(block, 'description'),
        title,
        url,
      },
    ];
  });
}

function parseAtomItems(xml: string): ParsedRssFeedItem[] {
  return collectBlocks(xml, 'entry').flatMap((block) => {
    const url = firstAttribute(block, 'link', 'href') ?? firstTag(block, 'id');
    const title = firstTag(block, 'title');
    if (!url || !title) {
      return [];
    }
    const guid = firstTag(block, 'id') ?? url;
    return [
      {
        guid,
        imageUrl: firstAttribute(block, 'media:thumbnail', 'url'),
        publishedAt: toIsoDate(
          firstTag(block, 'updated') ?? firstTag(block, 'published'),
        ),
        summary: firstTag(block, 'summary') ?? firstTag(block, 'content'),
        title,
        url,
      },
    ];
  });
}

export function parseRssFeed(xml: string): ParsedRssFeedItem[] {
  if (!xml.trim()) {
    return [];
  }
  if (ATOM_ENTRY_TAG_PATTERN.test(xml)) {
    return parseAtomItems(xml);
  }
  return parseRss20Items(xml);
}

export function rssItemDedupeKey(
  sourceId: string,
  item: ParsedRssFeedItem,
): string {
  return `${sourceId}:${item.guid}`;
}
