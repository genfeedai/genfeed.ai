import type {
  NewsletterEmailBrand,
  NewsletterEmailContent,
  NewsletterEmailFooter,
  NewsletterEmailTemplate,
  NewsletterRecipientLinks,
} from '@api/collections/newsletter-sends/interfaces/newsletter-email.interface';
import { keepAbsoluteHostedImages } from '@api/collections/newsletters/utils/newsletter-html.util';
import { replaceHtmlBlocks } from '@genfeedai/contracts/constants';
import {
  escapeSystemEmailHtml,
  sanitizeSystemEmailUrl,
} from '@helpers/email/system-email.helper';

const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const HREF_PATTERN = /href="([^"]*)"/g;
const LINK_PLACEHOLDER_PATTERN = /\{\{link:(\d+)\}\}/g;
const MARKDOWN_FENCE_PATTERN = /^[ \t]*(?:```|~~~)[^\n]*$/gm;
const MARKDOWN_IMAGE_PATTERN = /!\[[^\]]*\]\([^)\s]+[^)]*\)/g;
const MARKDOWN_LINK_PATTERN = /\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g;
const MARKDOWN_HEADING_PATTERN = /^#{1,6}\s+/gm;
const MARKDOWN_QUOTE_PATTERN = /^>\s?/gm;
const MARKDOWN_RULE_PATTERN = /^(?:-{3,}|\*{3,}|_{3,})\s*$/gm;
const MARKDOWN_BOLD_STAR_PATTERN = /\*\*([^*\n]+)\*\*/g;
const MARKDOWN_ITALIC_STAR_PATTERN = /\*([^*\n]+)\*/g;
const MARKDOWN_STRIKE_PATTERN = /~~([^~\n]+)~~/g;
const MARKDOWN_CODE_PATTERN = /`([^`\n]+)`/g;
const MARKDOWN_BOLD_UNDERSCORE_PATTERN = /(^|[^\w])__([^_\n]+?)__(?=$|[^\w])/g;
const MARKDOWN_ITALIC_UNDERSCORE_PATTERN = /(^|[^\w])_([^_\n]+?)_(?=$|[^\w])/g;
const SCRIPT_OR_STYLE_OPENING_PATTERN = /<(script|style)\b/gi;
const INLINE_HTML_TAG_PATTERN = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/gi;
const MULTIPLE_SPACES_PATTERN = /[ \t]{2,}/g;
const TRAILING_LINE_SPACE_PATTERN = /[ \t]+$/gm;
const EXCESS_BLANK_LINES_PATTERN = /\n{3,}/g;
const PARAGRAPH_SPLIT_PATTERN = /\n\s*\n/;
const FONT_KEY_NORMALIZE_PATTERN = /[^A-Z0-9]+/g;
const FONT_KEY_EDGE_UNDERSCORE_PATTERN = /^_|_$/g;
const WHITE_HEX_PATTERN = /^#(?:fff|ffffff)$/i;
const STYLE_ATTR_PATTERN = /\bstyle\s*=/i;
const PRESERVED_LINK_TOKEN_PATTERN = /@@GFLINK:(\d+)@@/g;
const BODY_P_TAG_PATTERN = /<p\b[^<>]*>/gi;
const BODY_HEADING_TAG_PATTERN = /<h([1-3])\b[^<>]*>/gi;
const BODY_ANCHOR_TAG_PATTERN = /<a\b[^<>]*>/gi;
const BODY_IMG_TAG_PATTERN = /<img\b[^<>]*>/gi;
const BODY_BLOCKQUOTE_TAG_PATTERN = /<blockquote\b[^<>]*>/gi;
const BODY_PRE_TAG_PATTERN = /<pre\b[^<>]*>/gi;
const BODY_HR_TAG_PATTERN = /<hr\b[^<>]*>/gi;

const UNSUBSCRIBE_PLACEHOLDER = '{{unsubscribeUrl}}';

/** Default web-safe stack when a brand has no configured or recognized font. */
const EMAIL_FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

const EMAIL_FONT_STACKS: Readonly<
  Record<string, { body: string; heading: string }>
> = {
  ANTON: {
    body: EMAIL_FONT_STACK,
    heading:
      "Impact, 'Arial Narrow', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  ARCHIVO_BLACK: {
    body: EMAIL_FONT_STACK,
    heading: "'Arial Black', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  BANGERS: {
    body: EMAIL_FONT_STACK,
    heading: "'Trebuchet MS', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  BEBAS_NEUE: {
    body: EMAIL_FONT_STACK,
    heading: "'Arial Narrow', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  COURIER: {
    body: "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, Courier, monospace",
    heading:
      "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, Courier, monospace",
  },
  DM_SANS: {
    body: "'DM Sans', 'Helvetica Neue', Helvetica, Arial, sans-serif",
    heading: "'DM Sans', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  DM_SANS_BOLD: {
    body: "'DM Sans', 'Helvetica Neue', Helvetica, Arial, sans-serif",
    heading: "'DM Sans', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  FRAUNCES: {
    body: EMAIL_FONT_STACK,
    heading: "'Fraunces', Georgia, 'Times New Roman', Times, serif",
  },
  GEORGIA: {
    body: "Georgia, 'Times New Roman', Times, serif",
    heading: "Georgia, 'Times New Roman', Times, serif",
  },
  INTER: {
    body: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
    heading:
      "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
  },
  INTER_BOLD: {
    body: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
    heading:
      "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
  },
  MONTSERRAT: {
    body: "'Montserrat', 'Helvetica Neue', Helvetica, Arial, sans-serif",
    heading: "'Montserrat', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  MONTSERRAT_BLACK: {
    body: "'Montserrat', 'Helvetica Neue', Helvetica, Arial, sans-serif",
    heading: "'Montserrat', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  MONTSERRAT_BOLD: {
    body: "'Montserrat', 'Helvetica Neue', Helvetica, Arial, sans-serif",
    heading: "'Montserrat', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  MONTSERRAT_REGULAR: {
    body: "'Montserrat', 'Helvetica Neue', Helvetica, Arial, sans-serif",
    heading: "'Montserrat', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  POPPINS: {
    body: "'Poppins', 'Helvetica Neue', Helvetica, Arial, sans-serif",
    heading: "'Poppins', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  POPPINS_BOLD: {
    body: "'Poppins', 'Helvetica Neue', Helvetica, Arial, sans-serif",
    heading: "'Poppins', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  SERIF: {
    body: "Georgia, 'Times New Roman', Times, serif",
    heading: "Georgia, 'Times New Roman', Times, serif",
  },
  SPACE_GROTESK: {
    body: "'Space Grotesk', 'Trebuchet MS', Helvetica, Arial, sans-serif",
    heading: "'Space Grotesk', 'Trebuchet MS', Helvetica, Arial, sans-serif",
  },
  SPACE_GROTESK_BOLD: {
    body: "'Space Grotesk', 'Trebuchet MS', Helvetica, Arial, sans-serif",
    heading: "'Space Grotesk', 'Trebuchet MS', Helvetica, Arial, sans-serif",
  },
};

const DEFAULT_PRIMARY = '#111111';
const DEFAULT_CANVAS = '#F4F4F5';
const CARD_BACKGROUND = '#FFFFFF';
const TEXT_PRIMARY = '#18181B';
const TEXT_MUTED = '#71717A';
const BORDER = '#E4E4E7';
const DARK_CANVAS = '#09090B';
const DARK_CARD = '#18181B';
const DARK_TEXT_PRIMARY = '#F4F4F5';
const DARK_TEXT_MUTED = '#A1A1AA';
const DARK_BORDER = '#27272A';
const DARK_LINK = '#93C5FD';

function safeColor(value: string | null | undefined, fallback: string): string {
  return value && HEX_COLOR_PATTERN.test(value.trim())
    ? value.trim()
    : fallback;
}

/** Map a brand's `fontFamily` to an allowlisted, web-safe email font stack. */
function resolveEmailFontStacks(fontFamily?: string | null): {
  body: string;
  heading: string;
} {
  if (!fontFamily) {
    return { body: EMAIL_FONT_STACK, heading: EMAIL_FONT_STACK };
  }
  const normalized = fontFamily
    .trim()
    .toUpperCase()
    .replace(FONT_KEY_NORMALIZE_PATTERN, '_')
    .replace(FONT_KEY_EDGE_UNDERSCORE_PATTERN, '');
  return (
    EMAIL_FONT_STACKS[normalized] ?? {
      body: EMAIL_FONT_STACK,
      heading: EMAIL_FONT_STACK,
    }
  );
}

/** Black or white text, whichever reads on the given background. */
function readableTextOn(hex: string): string {
  const full =
    hex.length === 4
      ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
      : hex;
  const red = Number.parseInt(full.slice(1, 3), 16);
  const green = Number.parseInt(full.slice(3, 5), 16);
  const blue = Number.parseInt(full.slice(5, 7), 16);
  const luminance = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
  return luminance > 0.6 ? '#111111' : '#FFFFFF';
}

function safeUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const url = sanitizeSystemEmailUrl(value);
  return url && !url.startsWith('mailto:') ? url : null;
}

/**
 * Replace every outbound http(s) link in the body with a `{{link:N}}`
 * placeholder so each recipient gets a first-party tracked redirect. The
 * collected destinations are stored on the send; the redirect only ever
 * resolves one of them, never a caller-supplied URL.
 */
export function extractTrackedLinks(bodyHtml: string): {
  html: string;
  links: string[];
} {
  const links: string[] = [];
  const html = bodyHtml.replace(HREF_PATTERN, (match, raw: string) => {
    const url = safeUrl(raw.replaceAll('&amp;', '&'));
    if (!url) return match;
    let index = links.indexOf(url);
    if (index === -1) {
      links.push(url);
      index = links.length - 1;
    }
    return `href="{{link:${index}}}"`;
  });
  return { html, links };
}

function stripInlineEmphasis(text: string): string {
  return text
    .replace(MARKDOWN_BOLD_STAR_PATTERN, '$1')
    .replace(MARKDOWN_ITALIC_STAR_PATTERN, '$1')
    .replace(MARKDOWN_STRIKE_PATTERN, '$1')
    .replace(MARKDOWN_CODE_PATTERN, '$1')
    .replace(MARKDOWN_BOLD_UNDERSCORE_PATTERN, '$1$2')
    .replace(MARKDOWN_ITALIC_UNDERSCORE_PATTERN, '$1$2');
}

/** Plain-text alternative from the issue's Markdown source. */
export function markdownToPlainText(markdown: string): string {
  const preservedLinks: string[] = [];
  const withPlaceholders = replaceHtmlBlocks(
    markdown,
    SCRIPT_OR_STYLE_OPENING_PATTERN,
    (name) => new RegExp(`</${name}>`, 'gi'),
    '',
  )
    .replace(MARKDOWN_FENCE_PATTERN, '')
    .replace(MARKDOWN_IMAGE_PATTERN, '')
    .replace(MARKDOWN_LINK_PATTERN, (_match, label: string, url: string) => {
      const cleanedLabel = stripInlineEmphasis(label)
        .replace(INLINE_HTML_TAG_PATTERN, '')
        .trim();
      const index = preservedLinks.length;
      preservedLinks.push(`${cleanedLabel || url} (${url})`);
      return `@@GFLINK:${index}@@`;
    });

  const stripped = stripInlineEmphasis(
    withPlaceholders
      .replace(MARKDOWN_HEADING_PATTERN, '')
      .replace(MARKDOWN_QUOTE_PATTERN, '')
      .replace(MARKDOWN_RULE_PATTERN, ''),
  )
    .replace(INLINE_HTML_TAG_PATTERN, '')
    .replace(MULTIPLE_SPACES_PATTERN, ' ')
    .replace(TRAILING_LINE_SPACE_PATTERN, '')
    .replace(EXCESS_BLANK_LINES_PATTERN, '\n\n')
    .trim();

  return stripped.replace(
    PRESERVED_LINK_TOKEN_PATTERN,
    (_match, index: string) => preservedLinks[Number(index)] ?? '',
  );
}

/**
 * The free preview of a gated issue (#9718): its first paragraphs, up to
 * roughly `maxCharacters`, always cut on a paragraph boundary.
 */
export function previewMarkdown(markdown: string, maxCharacters = 600): string {
  const paragraphs = markdown.trim().split(PARAGRAPH_SPLIT_PATTERN);
  const kept: string[] = [];
  let length = 0;
  for (const paragraph of paragraphs) {
    if (kept.length > 0 && length + paragraph.length > maxCharacters) break;
    kept.push(paragraph);
    length += paragraph.length;
  }
  return kept.join('\n\n');
}

function addInlineStyle(tag: string, style: string): string {
  if (STYLE_ATTR_PATTERN.test(tag)) return tag;
  return tag.endsWith('/>')
    ? `${tag.slice(0, -2)} style="${style}" />`
    : `${tag.slice(0, -1)} style="${style}">`;
}

/**
 * Inline essential typography, image and link styles onto sanitized Markdown
 * HTML so mail clients that drop `<style>` blocks still render cleanly.
 */
function inlineEmailBodyStyles(
  bodyHtml: string,
  options: {
    blockquoteBorder: string;
    headingFont: string;
    linkColor: string;
  },
): string {
  return bodyHtml
    .replace(BODY_P_TAG_PATTERN, (tag) =>
      addInlineStyle(tag, 'margin:0 0 16px;'),
    )
    .replace(BODY_HEADING_TAG_PATTERN, (tag, level: string) => {
      const size = level === '1' ? '24px' : level === '2' ? '20px' : '17px';
      return addInlineStyle(
        tag,
        `margin:24px 0 12px;font-family:${options.headingFont};font-size:${size};line-height:1.25;color:${TEXT_PRIMARY};`,
      );
    })
    .replace(BODY_ANCHOR_TAG_PATTERN, (tag) =>
      addInlineStyle(
        tag,
        `color:${options.linkColor};text-decoration:underline;`,
      ),
    )
    .replace(BODY_IMG_TAG_PATTERN, (tag) =>
      addInlineStyle(
        tag,
        'display:block;max-width:100%;height:auto;border:0;border-radius:8px;margin:16px 0;',
      ),
    )
    .replace(BODY_BLOCKQUOTE_TAG_PATTERN, (tag) =>
      addInlineStyle(
        tag,
        `margin:0 0 16px;padding:4px 0 4px 16px;border-left:3px solid ${options.blockquoteBorder};color:${TEXT_MUTED};`,
      ),
    )
    .replace(BODY_PRE_TAG_PATTERN, (tag) =>
      addInlineStyle(
        tag,
        `margin:0 0 16px;padding:12px;border-radius:6px;background:${DEFAULT_CANVAS};white-space:pre-wrap;overflow-x:auto;`,
      ),
    )
    .replace(BODY_HR_TAG_PATTERN, (tag) =>
      addInlineStyle(
        tag,
        `margin:24px 0;border:0;border-top:1px solid ${BORDER};`,
      ),
    );
}

function footerIdentityLines(
  brandLabel: string,
  senderName?: string | null,
): { brand: string; sender: string | null } {
  const brand = brandLabel.trim() || 'Newsletter';
  const sender = senderName?.trim() || null;
  if (sender && sender.toLowerCase() !== brand.toLowerCase()) {
    return { brand, sender };
  }
  return { brand: sender || brand, sender: null };
}

function footerHtml(
  brandLabel: string,
  footer: NewsletterEmailFooter,
  webUrl: string | null,
  isWebVersion: boolean,
): string {
  const muted = `color:${TEXT_MUTED};font-size:12px;line-height:18px;`;
  const lines: string[] = [];
  const identity = footerIdentityLines(brandLabel, footer.senderName);
  lines.push(
    identity.sender
      ? `<p class="gf-muted" style="margin:0 0 6px;${muted}"><strong class="gf-text" style="color:${TEXT_PRIMARY};font-weight:600;">${escapeSystemEmailHtml(identity.brand)}</strong> &middot; ${escapeSystemEmailHtml(identity.sender)}</p>`
      : `<p class="gf-muted" style="margin:0 0 6px;${muted}">${escapeSystemEmailHtml(identity.brand)}</p>`,
  );
  const address = footer.postalAddress?.trim();
  if (address) {
    lines.push(
      `<p class="gf-muted" style="margin:0 0 6px;${muted}">${escapeSystemEmailHtml(address)}</p>`,
    );
  }
  const note = footer.footerText?.trim();
  if (note) {
    lines.push(
      `<p class="gf-muted" style="margin:0 0 6px;${muted}">${escapeSystemEmailHtml(note)}</p>`,
    );
  }
  if (!isWebVersion) {
    const links = [
      `<a class="gf-muted" href="${UNSUBSCRIBE_PLACEHOLDER}" style="color:${TEXT_MUTED};text-decoration:underline;">Unsubscribe</a>`,
    ];
    if (webUrl) {
      links.push(
        `<a class="gf-muted" href="${escapeSystemEmailHtml(webUrl)}" style="color:${TEXT_MUTED};text-decoration:underline;">View in browser</a>`,
      );
    }
    lines.push(
      `<p class="gf-muted" style="margin:12px 0 0;${muted}">${links.join(' &middot; ')}</p>`,
    );
  }
  const attribution = safeUrl(footer.attributionUrl);
  if (footer.isAttributionEnabled && attribution) {
    lines.push(
      `<p class="gf-muted" style="margin:12px 0 0;${muted}"><a class="gf-muted" href="${escapeSystemEmailHtml(attribution)}" style="color:${TEXT_MUTED};text-decoration:none;">Sent with Genfeed</a></p>`,
    );
  }
  return lines.join('');
}

function footerText(
  brandLabel: string,
  footer: NewsletterEmailFooter,
  webUrl: string | null,
  isWebVersion: boolean,
): string {
  const identity = footerIdentityLines(brandLabel, footer.senderName);
  const attribution = safeUrl(footer.attributionUrl);
  const lines = [
    identity.sender ? `${identity.brand} — ${identity.sender}` : identity.brand,
    footer.postalAddress?.trim(),
    footer.footerText?.trim(),
    !isWebVersion && webUrl ? `View in browser: ${webUrl}` : undefined,
    !isWebVersion ? `Unsubscribe: ${UNSUBSCRIBE_PLACEHOLDER}` : undefined,
    footer.isAttributionEnabled && attribution
      ? `Sent with Genfeed: ${attribution}`
      : footer.isAttributionEnabled
        ? 'Sent with Genfeed'
        : undefined,
  ];
  return lines.filter(Boolean).join('\n');
}

function darkModeRules(selectorPrefix: string): string {
  return [
    `${selectorPrefix} body,${selectorPrefix} .gf-canvas{background:${DARK_CANVAS} !important;}`,
    `${selectorPrefix} .gf-card{background:${DARK_CARD} !important;border-color:${DARK_BORDER} !important;}`,
    `${selectorPrefix} .gf-header,${selectorPrefix} .gf-footer{border-color:${DARK_BORDER} !important;}`,
    `${selectorPrefix} .gf-text,${selectorPrefix} .gf-title,${selectorPrefix} .gf-body,${selectorPrefix} .gf-body h1,${selectorPrefix} .gf-body h2,${selectorPrefix} .gf-body h3{color:${DARK_TEXT_PRIMARY} !important;}`,
    `${selectorPrefix} .gf-muted,${selectorPrefix} .gf-body blockquote{color:${DARK_TEXT_MUTED} !important;}`,
    `${selectorPrefix} .gf-body a{color:${DARK_LINK} !important;}`,
    `${selectorPrefix} .gf-body pre{background:${DARK_BORDER} !important;color:${DARK_TEXT_PRIMARY} !important;}`,
    `${selectorPrefix} .gf-body hr{border-top-color:${DARK_BORDER} !important;}`,
  ].join('\n');
}

/**
 * One table-based, inline-styled layout for every newsletter email (#9725):
 * brand header with logo, optional banner, title, body, call to action and a
 * compliant footer. Brand values fall back to safe defaults when missing.
 */
export function renderNewsletterEmail(
  brand: NewsletterEmailBrand,
  content: NewsletterEmailContent,
  footer: NewsletterEmailFooter,
): NewsletterEmailTemplate {
  const primary = safeColor(brand.primaryColor, DEFAULT_PRIMARY);
  const onPrimary = readableTextOn(primary);
  const canvas = safeColor(brand.backgroundColor, DEFAULT_CANVAS);
  const rawSecondary = safeColor(brand.secondaryColor, '');
  const accentColor =
    rawSecondary && !WHITE_HEX_PATTERN.test(rawSecondary)
      ? rawSecondary
      : primary;
  const blockquoteBorder =
    rawSecondary && !WHITE_HEX_PATTERN.test(rawSecondary)
      ? rawSecondary
      : BORDER;
  const fonts = resolveEmailFontStacks(brand.fontFamily);
  const linkColor = onPrimary === '#FFFFFF' ? primary : TEXT_PRIMARY;
  const brandName = escapeSystemEmailHtml(brand.label.trim() || 'Newsletter');
  const title = escapeSystemEmailHtml(content.title);
  const logoUrl = safeUrl(brand.logoUrl);
  const bannerUrl = safeUrl(brand.bannerUrl);
  const webUrl = safeUrl(content.webUrl);
  const ctaUrl = content.cta ? safeUrl(content.cta.url) : null;
  const hostedBodyHtml = keepAbsoluteHostedImages(content.bodyHtml);
  const tracked = extractTrackedLinks(hostedBodyHtml);
  const styledBodyHtml = inlineEmailBodyStyles(tracked.html, {
    blockquoteBorder,
    headingFont: fonts.heading,
    linkColor,
  });
  const summary = content.summary?.trim();
  const isWebVersion = content.isWebVersion === true;

  const accentBar = `<tr><td style="height:4px;line-height:4px;font-size:0;background:${accentColor};">&nbsp;</td></tr>`;
  const logo = logoUrl
    ? `<img src="${escapeSystemEmailHtml(logoUrl)}" alt="${brandName}" width="40" height="40" style="display:block;width:40px;height:40px;border-radius:8px;object-fit:cover;border:0;">`
    : '';
  const header = `<tr><td class="gf-header" style="padding:20px 32px;border-bottom:1px solid ${BORDER};">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
${logo ? `<td style="padding-right:12px;vertical-align:middle;">${logo}</td>` : ''}
<td class="gf-text" style="vertical-align:middle;font-family:${fonts.heading};font-size:16px;font-weight:700;color:${TEXT_PRIMARY};">${brandName}</td>
</tr></table></td></tr>`;
  const banner = bannerUrl
    ? `<tr><td style="padding:0;"><img src="${escapeSystemEmailHtml(bannerUrl)}" alt="" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;"></td></tr>`
    : '';
  const cta =
    content.cta && ctaUrl
      ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 8px;"><tr><td style="border-radius:8px;background:${primary};"><a href="${escapeSystemEmailHtml(ctaUrl)}" style="display:inline-block;padding:12px 22px;font-family:${fonts.body};font-size:15px;font-weight:600;color:${onPrimary};text-decoration:none;border-radius:8px;">${escapeSystemEmailHtml(content.cta.label)}</a></td></tr></table>`
      : '';

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${title}</title>
<style>
.gf-body p{margin:0 0 16px;}
.gf-body h1,.gf-body h2,.gf-body h3{font-family:${fonts.heading};color:${TEXT_PRIMARY};line-height:1.25;margin:28px 0 12px;}
.gf-body a{color:${linkColor};}
.gf-body img{max-width:100%;height:auto;}
.gf-body blockquote{margin:0 0 16px;padding:4px 0 4px 16px;border-left:3px solid ${blockquoteBorder};color:${TEXT_MUTED};}
.gf-body pre{white-space:pre-wrap;background:${DEFAULT_CANVAS};padding:12px;border-radius:6px;}
@media (max-width:620px){.gf-pad{padding-left:20px !important;padding-right:20px !important;}}
html[data-gf-theme="light"]{color-scheme:light;}
html[data-gf-theme="dark"]{color-scheme:dark;}
@media (prefers-color-scheme: dark){
${darkModeRules('html:not([data-gf-theme="light"])')}
}
${darkModeRules('html[data-gf-theme="dark"]')}
</style>
</head>
<body class="gf-canvas" style="margin:0;padding:0;background:${canvas};">
${summary ? `<div style="display:none;max-height:0;overflow:hidden;">${escapeSystemEmailHtml(summary)}</div>` : ''}
<table class="gf-canvas" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${canvas};">
<tr><td align="center" style="padding:24px 12px;">
<table class="gf-card" role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:${CARD_BACKGROUND};border:1px solid ${BORDER};border-radius:12px;overflow:hidden;font-family:${fonts.body};">
${accentBar}
${header}
${banner}
<tr><td class="gf-pad" style="padding:32px;">
<h1 class="gf-title" style="margin:0 0 20px;font-family:${fonts.heading};font-size:26px;line-height:1.25;color:${TEXT_PRIMARY};">${title}</h1>
<div class="gf-body" style="font-family:${fonts.body};font-size:16px;line-height:1.65;color:${TEXT_PRIMARY};">${styledBodyHtml}</div>
${cta}
</td></tr>
<tr><td class="gf-pad gf-footer" style="padding:20px 32px 28px;border-top:1px solid ${BORDER};text-align:center;">${footerHtml(brand.label, footer, webUrl, isWebVersion)}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  const textParts = [content.title, '', content.bodyText];
  if (content.cta && ctaUrl) {
    textParts.push('', `${content.cta.label}: ${ctaUrl}`);
  }
  textParts.push(
    '',
    '---',
    footerText(brand.label, footer, webUrl, isWebVersion),
  );

  return { html, links: tracked.links, text: textParts.join('\n') };
}

/** Fill one recipient's unsubscribe and tracked-link placeholders. */
export function personalizeNewsletterEmail(
  template: Pick<NewsletterEmailTemplate, 'html' | 'text'>,
  links: NewsletterRecipientLinks,
): { html: string; text: string } {
  const unsubscribe = escapeSystemEmailHtml(links.unsubscribeUrl);
  return {
    html: template.html
      .replaceAll(UNSUBSCRIBE_PLACEHOLDER, unsubscribe)
      .replace(LINK_PLACEHOLDER_PATTERN, (_match, index: string) =>
        escapeSystemEmailHtml(links.linkUrl(Number(index))),
      ),
    text: template.text.replaceAll(
      UNSUBSCRIBE_PLACEHOLDER,
      links.unsubscribeUrl,
    ),
  };
}
