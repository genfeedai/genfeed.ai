import type { LinkCard } from '@api/collections/tracked-links/services/link-card.service';
import { escapeHtml } from '@helpers/security/escape-html.helper';

/**
 * Readers that build a post's link card, our own preview reader included. Each
 * names itself in its user agent; the in-app browsers of the same networks do
 * not match.
 */
const CARD_CRAWLER_PATTERN =
  /twitterbot|linkedinbot|facebookexternalhit|facebot|meta-externalagent|slackbot|discordbot|telegrambot|whatsapp\/|pinterestbot|pinterest\.com\/bot|redditbot|skypeuripreview|mastodon\/|cardyb|iframely|embedly|genfeedbot/i;

export function isCardCrawler(userAgent: string | undefined): boolean {
  return userAgent !== undefined && CARD_CRAWLER_PATTERN.test(userAgent);
}

/**
 * The page a card crawler gets in place of the redirect. Its URL is the short
 * link itself, so the network keeps the tracked address behind the card.
 */
export function renderLinkCardPage(
  card: LinkCard,
  link: { originalUrl: string; shortUrl: string },
): string {
  const tags: Array<[attribute: string, name: string, value: string | null]> = [
    ['property', 'og:type', 'website'],
    ['property', 'og:url', link.shortUrl],
    ['property', 'og:title', card.title],
    ['property', 'og:description', card.description],
    ['property', 'og:image', card.imageUrl],
    ['name', 'twitter:card', card.imageUrl ? 'summary_large_image' : 'summary'],
    ['name', 'twitter:title', card.title],
    ['name', 'twitter:description', card.description],
    ['name', 'twitter:image', card.imageUrl],
  ];
  const meta = tags
    .filter(([, , value]) => value)
    .map(
      ([attribute, name, value]) =>
        `<meta ${attribute}="${name}" content="${escapeHtml(value ?? '')}">`,
    )
    .join('\n');
  const title = escapeHtml(card.title);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
${meta}
</head>
<body><a href="${escapeHtml(link.originalUrl)}">${title}</a></body>
</html>`;
}
