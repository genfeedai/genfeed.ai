import { safeFetch } from '@libs/security/destination-guard';
import * as cheerio from 'cheerio';

/** How much of the page is read; Open Graph tags sit in the document head. */
const PREVIEW_MAX_BYTES = 512 * 1024;
const PREVIEW_TIMEOUT_MS = 10_000;
const URL_PATTERN = /https?:\/\/[^\s<>"']+/i;
const TRAILING_PUNCTUATION_PATTERN = /[.,;:!?)\]}]+$/;
const YOUTUBE_PATH_ID_PATTERN = /^\/(?:shorts|embed|live)\/([\w-]+)/;
const YOUTUBE_ID_PATTERN = /^[\w-]{6,20}$/;
const HTTP_PROTOCOL_PATTERN = /^https?:$/;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
]);

export interface LinkedInLinkPreview {
  description: string | null;
  /** Absolute URL of the page's Open Graph image, when it has one. */
  imageUrl: string | null;
  title: string;
  url: string;
}

/** The first http(s) link in a caption, without the punctuation after it. */
export function extractLinkedInArticleUrl(caption: string): string | null {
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

function youtubeVideoId(pageUrl: URL): string | null {
  if (!YOUTUBE_HOSTS.has(pageUrl.hostname)) {
    return null;
  }
  const id =
    pageUrl.hostname === 'youtu.be'
      ? pageUrl.pathname.slice(1)
      : (pageUrl.searchParams.get('v') ??
        YOUTUBE_PATH_ID_PATTERN.exec(pageUrl.pathname)?.[1] ??
        null);
  return id && YOUTUBE_ID_PATTERN.test(id) ? id : null;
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
 * LinkedIn's Posts API does not scrape links, so the card has to be built from
 * this. Resolves null when the page cannot be read or has no title: the caller
 * then posts the text alone.
 */
export async function resolveLinkedInLinkPreview(
  pageUrl: string,
): Promise<LinkedInLinkPreview | null> {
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

  const parsed = new URL(pageUrl);
  const videoId = youtubeVideoId(parsed);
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
  if (!imageUrl && videoId) {
    imageUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  }

  return { description, imageUrl, title, url: pageUrl };
}
