import { marked } from 'marked';
import { escapeNonHtmlTags } from '../security/html-markup.helper';

const HTML_BLOCK_TAG_PATTERN =
  /<(?:p|h[1-6]|ul|ol|li|blockquote|pre|table|div|hr|figure|img|section|article|br)\b/i;

/**
 * An article body is stored as Markdown (written by an agent) or as HTML
 * (saved by the rich text editor). The editor, the preview and the X Article
 * publisher all read it through here, so what is shown is what is published.
 * HTML comes back untouched and unsanitized.
 */
export function articleBodyToHtml(body?: string | null): string {
  const content = body ?? '';
  if (!content.trim()) {
    return '';
  }
  if (HTML_BLOCK_TAG_PATTERN.test(content)) {
    return content;
  }
  return escapeNonHtmlTags(
    marked.parse(content.trim(), { async: false, gfm: true }),
  );
}
