import type { LinkPreview } from '@genfeedai/contracts/interfaces';
import { safeFetch } from '@libs/security/destination-guard';
import { traced } from '@libs/tracing/traced';
import * as cheerio from 'cheerio';

/** How much of the page is read; Open Graph tags sit in the document head. */
const PREVIEW_MAX_BYTES = 512 * 1024;
const PREVIEW_TIMEOUT_MS = 10_000;
const URL_PATTERN = /https?:\/\/[^\s<>"']+/i;
const TRAILING_PUNCTUATION_PATTERN = /[.,;:!?)\]}]+$/;
const HTTP_PROTOCOL_PATTERN = /^https?:$/;

/** The first http(s) link in a caption, without the punctuation after it. */
export function extractFirstLink(caption: string): string | null {
  const match = URL_PATTERN.exec(caption);
  if (!match) {
    return null;
  }
  const candidate = match[0].replace(TRAILING_PUNCTUATION_PATTERN, '');
  try {
    return new URL(candidate).toString();
  } catch {
    return null;
  }
}

async function readHead(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PREVIEW_TIMEOUT_MS);
  try {
    const response = await safeFetch(
      url,
      { signal: controller.signal },
      { allowedSchemes: ['http:', 'https:'] },
    );
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok || !response.body || !contentType.includes('html')) {
      void response.body?.cancel().catch(() => undefined);
      return null;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let html = '';
    let bytes = 0;
    try {
      while (bytes < PREVIEW_MAX_BYTES && !html.includes('</head>')) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        bytes += value.byteLength;
        html += decoder.decode(value, { stream: true });
      }
    } finally {
      void reader.cancel().catch(() => undefined);
    }
    return html;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Reads the title, description and image a link shares through Open Graph.
 * The post preview shows it, and LinkedIn's Posts API needs it because it does
 * not scrape links. Resolves null when the page cannot be read or has no title:
 * the caller then shows or posts the text alone.
 */
export const resolveLinkPreview = traced(
  'resolveLinkPreview',
  async (pageUrl: string): Promise<LinkPreview | null> => {
    let html: string | null;
    try {
      html = await readHead(pageUrl);
    } catch {
      return null;
    }
    if (!html) {
      return null;
    }

    const $ = cheerio.load(html);
    const meta = (...selectors: string[]): string | null => {
      for (const selector of selectors) {
        const value = $(selector).attr('content')?.trim();
        if (value) {
          return value;
        }
      }
      return null;
    };

    const title =
      meta('meta[property="og:title"]', 'meta[name="twitter:title"]') ??
      ($('title').first().text().trim() || null);
    if (!title) {
      return null;
    }

    const description = meta(
      'meta[property="og:description"]',
      'meta[name="twitter:description"]',
      'meta[name="description"]',
    );

    const rawImage = meta(
      'meta[property="og:image"]',
      'meta[property="og:image:url"]',
      'meta[name="twitter:image"]',
    );
    let imageUrl: string | null = null;
    if (rawImage) {
      try {
        const resolved = new URL(rawImage, pageUrl);
        imageUrl = HTTP_PROTOCOL_PATTERN.test(resolved.protocol)
          ? resolved.toString()
          : null;
      } catch {
        imageUrl = null;
      }
    }

    return { description, imageUrl, title, url: pageUrl };
  },
);
