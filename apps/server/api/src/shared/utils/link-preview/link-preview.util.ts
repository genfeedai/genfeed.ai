import { loadMarkup } from '@api/shared/utils/load-markup/load-markup.util';
import type { LinkPreview } from '@genfeedai/contracts/interfaces';
import {
  readRecord,
  readTrimmedStringOrNull,
} from '@genfeedai/utils/data/extract.util';
import { getYouTubeVideoId } from '@helpers/utm/youtube-url.helper';
import { safeFetch } from '@libs/security/destination-guard';
import { traced } from '@libs/tracing/traced';

/** How much of the page is read; Open Graph tags sit in the document head. */
const PREVIEW_MAX_BYTES = 512 * 1024;
const PREVIEW_TIMEOUT_MS = 10_000;
/** Names this reader, so a short link does not count it as a visitor. */
const PREVIEW_USER_AGENT = 'GenfeedBot/1.0 (link preview)';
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
      {
        headers: { 'user-agent': PREVIEW_USER_AGENT },
        signal: controller.signal,
      },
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
 * A YouTube watch page often answers a server with a consent page, so the
 * video's card comes from oEmbed and the thumbnail host instead.
 */
async function resolveYouTubePreview(
  videoId: string,
  pageUrl: string,
): Promise<LinkPreview | null> {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const fullSizeImage = `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`;
  const init = () => ({ signal: AbortSignal.timeout(PREVIEW_TIMEOUT_MS) });
  try {
    const response = await safeFetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
      init(),
      { allowedSchemes: ['https:'] },
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return null;
    }
    const video = readRecord(await response.json());
    const title = readTrimmedStringOrNull(video.title);
    if (!title) {
      return null;
    }
    const author = readTrimmedStringOrNull(video.author_name);
    // Older and low-resolution videos have no full-size thumbnail.
    const hasFullSizeImage = await safeFetch(
      fullSizeImage,
      { ...init(), method: 'HEAD' },
      { allowedSchemes: ['https:'] },
    ).then(
      (image) => image.ok,
      () => false,
    );
    return {
      description: author ? `${author} on YouTube` : null,
      imageUrl: hasFullSizeImage
        ? fullSizeImage
        : readTrimmedStringOrNull(video.thumbnail_url),
      title,
      url: pageUrl,
    };
  } catch {
    return null;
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
    const videoId = getYouTubeVideoId(pageUrl);
    const video = videoId
      ? await resolveYouTubePreview(videoId, pageUrl)
      : null;
    if (video) {
      return video;
    }

    let html: string | null;
    try {
      html = await readHead(pageUrl);
    } catch {
      return null;
    }
    if (!html) {
      return null;
    }

    const $ = loadMarkup(html);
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
