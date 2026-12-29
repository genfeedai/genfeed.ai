import { sanitizeHtml } from '@genfeedai/helpers';
import { marked } from 'marked';

const IMG_TAG_PATTERN = /<img\b[^<>]*>/gi;
const SRC_ATTR_PATTERN = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const SRCSET_ATTR_PATTERN = /\s*\bsrcset\s*=\s*(?:"[^"]*"|'[^']*')/gi;

function isAbsoluteHostedImageUrl(raw: string): boolean {
  const candidate = raw.replaceAll('&amp;', '&').trim();
  if (!candidate) return false;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Drop any `<img>` whose `src` is missing, relative, protocol-relative or
 * non-http(s) so email clients and external archives never render broken or
 * inline-data images (#9725). Also removes `srcset` so relative candidates
 * cannot slip past `src`.
 */
export function keepAbsoluteHostedImages(html: string): string {
  return html.replace(IMG_TAG_PATTERN, (tag) => {
    const match = SRC_ATTR_PATTERN.exec(tag);
    const src = match?.[1] ?? match?.[2] ?? '';
    if (!isAbsoluteHostedImageUrl(src)) {
      return '';
    }
    return tag.replace(SRCSET_ATTR_PATTERN, '');
  });
}

/**
 * Newsletter bodies are authored as Markdown. Every surface that ships an
 * issue as HTML (email sends, the public archive and connected deliveries)
 * renders it through this one sanitized conversion so readers see the same
 * issue with absolute hosted image URLs only.
 * YouTube long-form articles use it before `Article.content` is stored,
 * because that column is HTML only.
 */
export function renderNewsletterHtml(markdown: string): string {
  return keepAbsoluteHostedImages(
    sanitizeHtml(marked.parse(markdown, { async: false })),
  );
}
