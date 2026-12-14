/**
 * Trend digest builder — pure render/format helpers shared by:
 *  - the per-user trend summary workflow
 *  - the workflow-backed `trendDigest` node (injected into the engine via the API adapter)
 *
 * Pure functions only: no I/O, no `process.env`, no service access. All inputs
 * (trends + branding/threshold options) are passed in by the caller so this file
 * can live in a public package that the engine and workers both consume.
 */

import {
  buildSystemEmailHtml,
  buildSystemEmailParagraph,
  escapeSystemEmailHtml,
  sanitizeSystemEmailUrl,
} from '../email/system-email.helper';
import { buildEmailStatRow } from '../email/system-email-blocks.helper';

const TRAILING_ZERO_DECIMAL_PATTERN = /\.0$/;
const TRAILING_SLASH_PATTERN = /\/$/;
const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//i;
const WHITESPACE_RUN_PATTERN = /\s+/g;
const CHAT_MARKER_PATTERN = /[_*[`]/g;
const BRACKET_PATTERN = /[[\]]/g;

export type TrendDigestItemType = 'video' | 'hashtag' | 'sound' | 'topic';

/** A post the reader can make from a trend. */
export interface TrendDigestPostIdea {
  /** Content format, e.g. "Video · 30s" or "Thread · 5 posts". */
  format: string;
  hook: string;
  caption: string;
}

/** A real post behind a trend, shown as a card in the email. */
export interface TrendDigestSourcePost {
  authorHandle?: string;
  likes?: number;
  platform: string;
  text?: string;
  url: string;
  views?: number;
}

export interface TrendDigestItem {
  platform: string;
  topic: string;
  viralScore: number;
  type: TrendDigestItemType;
  url?: string;
  usageCount?: number;
  /** Why the trend fits the brand. Present when the digest is brand-scoped. */
  angle?: string;
  /** Brand niche terms the trend matched. */
  matchedTerms?: string[];
  postIdea?: TrendDigestPostIdea;
  /** Video still. Only http(s) URLs are rendered. */
  thumbnailUrl?: string;
  /** Posts from X, LinkedIn and other platforms that carry the trend. */
  posts?: TrendDigestSourcePost[];
}

export interface TrendDigestOptions {
  /** Absolute URL the email footer links back to. Empty string omits the link. */
  appUrl?: string;
  /** Heading text. Defaults to "Your Trend Summary". */
  headerTitle?: string;
  /** Brand the topics were chosen for. Shown in the intro. */
  brandLabel?: string;
}

const DEFAULT_HEADER_TITLE = 'Your Trend Summary';

/** Human-readable compact number (1.2K / 3.4M). */
export function formatTrendCount(num: number): string {
  if (num >= 1_000_000) {
    return `${(num / 1_000_000).toFixed(1).replace(TRAILING_ZERO_DECIMAL_PATTERN, '')}M`;
  }
  if (num >= 1_000) {
    return `${(num / 1_000).toFixed(1).replace(TRAILING_ZERO_DECIMAL_PATTERN, '')}K`;
  }
  return num.toString();
}

/** Escapes a string for safe interpolation into the digest HTML. */
export function escapeTrendHtml(text: string): string {
  return escapeSystemEmailHtml(text);
}

const PLATFORM_LABELS: Record<string, string> = {
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  tiktok: 'TikTok',
  twitter: 'X',
  youtube: 'YouTube',
};

/** The name readers know the platform by; unknown platforms pass through. */
function platformLabel(platform: string): string {
  return PLATFORM_LABELS[platform.toLowerCase()] ?? platform;
}

/** Logo tiles live in the web app's public folder (apps/web/public/assets/email/platforms). */
const PLATFORM_LOGO_FILES: Record<string, string> = {
  instagram: 'instagram',
  linkedin: 'linkedin',
  pinterest: 'pinterest',
  reddit: 'reddit',
  tiktok: 'tiktok',
  twitter: 'x',
  youtube: 'youtube',
};

/** Each platform's own colour, used as the top edge of its cards. */
const PLATFORM_ACCENTS: Record<string, string> = {
  instagram: '#DD2A7B',
  linkedin: '#0A66C2',
  pinterest: '#E60023',
  reddit: '#FF4500',
  tiktok: '#25F4EE',
  twitter: '#EDEDED',
  youtube: '#FF0000',
};

function platformAccent(platform: string): string {
  return PLATFORM_ACCENTS[platform.toLowerCase()] ?? COLORS.border;
}

/**
 * The platform's logo tile, then its name. Mail clients take only hosted
 * raster images, so the tile is a PNG served from the app; without an app URL
 * the name stands alone.
 */
function platformBadgeHtml(
  platform: string,
  appUrl: string,
  size: number,
): string {
  const file = PLATFORM_LOGO_FILES[platform.toLowerCase()];
  const base = safeUrl(appUrl);
  const logo =
    file && base
      ? `<img src="${escapeTrendHtml(`${base.replace(TRAILING_SLASH_PATTERN, '')}/assets/email/platforms/${file}.png`)}" alt="" width="${size}" height="${size}" style="border:0;border-radius:${Math.round(size / 4)}px;display:inline-block;height:${size}px;margin-right:8px;vertical-align:middle;width:${size}px;">`
      : '';
  return `${logo}<span style="vertical-align:middle;">${escapeTrendHtml(platformLabel(platform))}</span>`;
}

/** Drafts shown under "Ready to post today". */
const DIGEST_DRAFT_LIMIT = 3;

const COLORS = {
  border: '#333333',
  card: '#0A0A0A',
  chip: '#1C1C1C',
  mute: '#949494',
  pop: '#10B981',
  soft: '#0F1F19',
  sub: '#A1A1A1',
  text: '#EDEDED',
} as const;

/** Row links are web sources only — narrower than the system-email allowlist. */
function sanitizeTrendSourceUrl(value: string): string | null {
  const safe = sanitizeSystemEmailUrl(value);
  if (!safe) {
    return null;
  }
  return HTTP_PROTOCOL_PREFIX_PATTERN.test(safe) ? safe : null;
}

function safeUrl(value: string | undefined): string | null {
  return value ? sanitizeTrendSourceUrl(value) : null;
}

function eyebrowHtml(text: string, color: string = COLORS.mute): string {
  return `<div style="color:${color};font-size:11px;letter-spacing:0.08em;line-height:16px;text-transform:uppercase;">${escapeTrendHtml(text)}</div>`;
}

function linked(
  url: string | null,
  inner: string,
  color: string = COLORS.text,
): string {
  return url
    ? `<a href="${escapeTrendHtml(url)}" style="color:${color};text-decoration:none;">${inner}</a>`
    : inner;
}

const USAGE_UNITS: Record<TrendDigestItemType, string> = {
  hashtag: 'posts',
  sound: 'uses',
  topic: 'mentions',
  video: 'views',
};

function usageLabel(trend: TrendDigestItem): string | null {
  return trend.usageCount
    ? `${formatTrendCount(trend.usageCount)} ${USAGE_UNITS[trend.type]}`
    : null;
}

function metaHtml(trend: TrendDigestItem, appUrl: string): string {
  const parts = [platformBadgeHtml(trend.platform, appUrl, 20)];
  const usage = usageLabel(trend);
  if (usage) {
    parts.push(usage);
  }
  return `<div style="color:${COLORS.mute};font-size:12px;line-height:18px;">${parts.join(' &middot; ')}</div>`;
}

function chipsHtml(terms: string[] | undefined): string {
  if (!terms?.length) {
    return '';
  }
  return `<div style="line-height:24px;">${terms
    .slice(0, 4)
    .map(
      (term) =>
        `<span style="background:${COLORS.soft};border-radius:4px;color:${COLORS.pop};display:inline-block;font-size:12px;line-height:20px;margin:0 6px 0 0;padding:0 7px;">${escapeTrendHtml(term)}</span>`,
    )
    .join('')}</div>`;
}

/** The video still, linked to the source. Anything but an http(s) image is dropped. */
function thumbnailHtml(trend: TrendDigestItem, width: number): string {
  const src = safeUrl(trend.thumbnailUrl);
  if (!src) {
    return '';
  }
  const height = Math.round((width * 9) / 16);
  const img = `<img src="${escapeTrendHtml(src)}" alt="${escapeTrendHtml(trend.topic)}" width="${width}" height="${height}" style="background:${COLORS.chip};border:0;border-radius:6px;display:block;height:auto;max-width:100%;width:${width}px;">`;
  return linked(safeUrl(trend.url), img);
}

/** A post from X, LinkedIn or another platform, drawn as a card. Mail clients cannot run embed scripts. */
function postCardHtml(post: TrendDigestSourcePost, appUrl: string): string {
  const url = safeUrl(post.url);
  const stats = [
    post.views ? `${formatTrendCount(post.views)} views` : null,
    post.likes ? `${formatTrendCount(post.likes)} likes` : null,
  ].filter((part): part is string => part !== null);
  const text = post.text?.trim();
  return `
    <div style="border:1px solid ${COLORS.border};border-radius:8px;border-top:3px solid ${platformAccent(post.platform)};padding:12px;">
      <div style="color:${COLORS.text};font-size:13px;font-weight:600;line-height:28px;">${platformBadgeHtml(post.platform, appUrl, 28)}${post.authorHandle ? `<span style="color:${COLORS.mute};font-weight:400;"> &middot; ${escapeTrendHtml(post.authorHandle)}</span>` : ''}</div>
      ${text ? `<div style="color:${COLORS.text};font-size:14px;line-height:21px;margin-top:4px;">${escapeTrendHtml(text.length > 280 ? `${text.slice(0, 277)}...` : text)}</div>` : ''}
      <div style="color:${COLORS.mute};font-size:12px;line-height:18px;margin-top:6px;">${[...stats.map(escapeTrendHtml), linked(url, 'View post', COLORS.sub)].join(' &middot; ')}</div>
    </div>`;
}

function ideaHtml(trend: TrendDigestItem, background: string): string {
  const idea = trend.postIdea;
  if (!idea) {
    return '';
  }
  return `
    <div style="background:${background};border-radius:6px;padding:12px 14px;">
      ${eyebrowHtml(`Post idea · ${idea.format}`, COLORS.pop)}
      <div style="color:${COLORS.text};font-size:14px;font-weight:600;line-height:21px;margin-top:2px;">${escapeTrendHtml(idea.hook)}</div>
      <div style="color:${COLORS.sub};font-size:14px;line-height:21px;">${escapeTrendHtml(idea.caption)}</div>
    </div>`;
}

function stack(blocks: string[], gap: number): string {
  return blocks
    .filter((block) => block.trim().length > 0)
    .map(
      (block, index) =>
        `<div style="margin-top:${index === 0 ? 0 : gap}px;">${block}</div>`,
    )
    .join('');
}

function leadHtml(trend: TrendDigestItem, appUrl: string): string {
  const action = safeUrl(appUrl)
    ? `<a href="${escapeTrendHtml(appUrl)}" style="background:${COLORS.text};border-radius:6px;color:#0A0A0A;display:inline-block;font-size:14px;font-weight:600;line-height:20px;padding:10px 16px;text-decoration:none;">Create this post</a>`
    : '';
  return `
    <div style="background:${COLORS.soft};border-radius:8px;padding:16px;">
      ${stack(
        [
          eyebrowHtml('Lead story', COLORS.pop),
          thumbnailHtml(trend, 462),
          `<div style="color:${COLORS.text};font-size:20px;font-weight:600;line-height:26px;">${linked(safeUrl(trend.url), escapeTrendHtml(trend.topic))}</div>`,
          metaHtml(trend, appUrl),
          chipsHtml(trend.matchedTerms),
          trend.angle
            ? `<div style="color:${COLORS.sub};font-size:14px;line-height:21px;">${escapeTrendHtml(trend.angle)}</div>`
            : '',
          ideaHtml(trend, COLORS.card),
          action,
        ],
        12,
      )}
    </div>`;
}

function draftHtml(trend: TrendDigestItem, appUrl: string): string {
  const idea = trend.postIdea;
  if (!idea) {
    return '';
  }
  return `
    <div style="border:1px solid ${COLORS.border};border-radius:8px;border-top:3px solid ${platformAccent(trend.platform)};padding:14px;">
      <div style="color:${COLORS.mute};font-size:12px;line-height:20px;">${platformBadgeHtml(trend.platform, appUrl, 20)} &middot; ${escapeTrendHtml(idea.format)}</div>
      <div style="color:${COLORS.text};font-size:14px;line-height:21px;margin-top:6px;white-space:pre-line;">${escapeTrendHtml(`${idea.hook}\n\n${idea.caption}`)}</div>
      <div style="color:${COLORS.mute};font-size:12px;line-height:18px;margin-top:8px;">From: ${escapeTrendHtml(trend.topic)}</div>
    </div>`;
}

function moreRowHtml(
  trend: TrendDigestItem,
  hasDraft: boolean,
  appUrl: string,
): string {
  const url = safeUrl(trend.url);
  const thumb = thumbnailHtml(trend, 112);
  const post = trend.posts?.[0];
  const text = stack(
    [
      `<div style="color:${COLORS.text};font-size:15px;font-weight:600;line-height:21px;">${linked(url, escapeTrendHtml(trend.topic))}</div>`,
      metaHtml(trend, appUrl),
      chipsHtml(trend.matchedTerms),
      post ? postCardHtml(post, appUrl) : '',
      trend.angle
        ? `<div style="color:${COLORS.sub};font-size:13px;line-height:19px;">${escapeTrendHtml(trend.angle)}</div>`
        : '',
      trend.postIdea && !hasDraft
        ? `<div style="color:${COLORS.sub};font-size:13px;line-height:19px;"><span style="color:${COLORS.text};font-weight:600;">${escapeTrendHtml(trend.postIdea.format)}</span> &middot; ${escapeTrendHtml(trend.postIdea.hook)}</div>`
        : '',
    ],
    6,
  );
  // Small still beside the text; a post card takes the full row width instead.
  const body =
    thumb && !post
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;"><tr><td width="112" valign="top" style="padding-right:12px;">${thumb}</td><td valign="top">${text}</td></tr></table>`
      : text;
  return `<div style="border-top:1px solid ${COLORS.border};padding:14px 0;">${body}</div>`;
}

/** The lead story's own idea plus the drafts queued after it. */
function readyPostCount(trends: TrendDigestItem[]): number {
  const [lead, ...rest] = trends;
  return (lead?.postIdea ? 1 : 0) + queuedDrafts(rest).length;
}

/** Topics after the lead whose idea is shown as a draft, not repeated in the rows. */
function queuedDrafts(rest: TrendDigestItem[]): TrendDigestItem[] {
  return rest.filter((trend) => trend.postIdea).slice(0, DIGEST_DRAFT_LIMIT);
}

function digestIntro(trends: TrendDigestItem[], brandLabel?: string): string {
  const readyPosts = readyPostCount(trends);
  const topicCount = `${trends.length} ${trends.length === 1 ? 'topic' : 'topics'}`;
  return brandLabel
    ? `${topicCount} moving in the ${brandLabel} niche${readyPosts > 0 ? `, ${readyPosts} ${readyPosts === 1 ? 'post' : 'posts'} ready for today` : ''}.`
    : `${topicCount} trending today.`;
}

export type TrendDigestCadence = 'daily' | 'hourly' | 'weekly';

const CADENCE_PERIOD_LABELS: Record<TrendDigestCadence, string> = {
  daily: 'today',
  hourly: 'this hour',
  weekly: 'this week',
};

/** Email subject: lead with the posts the reader can make, not the count of trends. */
export function buildTrendDigestSubject(
  trends: TrendDigestItem[],
  cadence: TrendDigestCadence = 'daily',
): string {
  const drafts = readyPostCount(trends);
  const topics = `${trends.length} ${trends.length === 1 ? 'topic' : 'topics'}`;
  if (drafts > 0) {
    return `${drafts} ${drafts === 1 ? 'post' : 'posts'} ready for ${CADENCE_PERIOD_LABELS[cadence]}, from ${topics} in your niche`;
  }
  return `Your ${cadence} trends — ${topics}`;
}

/** Branded HTML email body: a lead story, drafts ready to post, then more topics. */
export function buildTrendDigestHtml(
  trends: TrendDigestItem[],
  options: TrendDigestOptions,
): string {
  const headerTitle = options.headerTitle ?? DEFAULT_HEADER_TITLE;
  const appUrl = options.appUrl ?? '';
  const [lead, ...rest] = trends;
  const drafts = queuedDrafts(rest);
  const readyPosts = readyPostCount(trends);
  const intro = digestIntro(trends, options.brandLabel);

  const platforms = new Set(trends.map((trend) => trend.platform.toLowerCase()))
    .size;
  const sections: string[] = [
    buildSystemEmailParagraph(intro),
    buildEmailStatRow([
      {
        label: trends.length === 1 ? 'Topic' : 'Topics',
        value: String(trends.length),
      },
      {
        label: readyPosts === 1 ? 'Post ready' : 'Posts ready',
        tone: readyPosts > 0 ? 'success' : 'neutral',
        value: String(readyPosts),
      },
      {
        label: platforms === 1 ? 'Platform' : 'Platforms',
        value: String(platforms),
      },
    ]),
  ];

  if (lead) {
    sections.push(leadHtml(lead, appUrl));
  }
  if (drafts.length > 0) {
    sections.push(
      `<div style="margin-top:24px;">${stack(
        [
          eyebrowHtml('Ready to post today'),
          ...drafts.map((draft) => draftHtml(draft, appUrl)),
        ],
        10,
      )}</div>`,
    );
  }
  if (rest.length > 0) {
    sections.push(
      `<div style="margin-top:24px;">${eyebrowHtml('Also moving in your niche')}<div style="margin-top:8px;">${rest.map((trend) => moreRowHtml(trend, drafts.includes(trend), appUrl)).join('')}</div></div>`,
    );
  }

  // The lead card's "Create this post" is the one primary action. The shell's
  // footer already links back to the app, so no second button goes under it.
  return buildSystemEmailHtml({
    appUrl,
    bodyHtml: sections.join(''),
    preheader: lead ? (lead.angle ?? lead.topic) : intro,
    title: headerTitle,
  });
}

/** Telegram refuses a longer text message. */
const CHAT_MESSAGE_LIMIT = 4096;
const CHAT_TOPIC_LIMIT = 140;
const CHAT_COPY_LIMIT = 400;

/** One line of scraped or generated text, cut to a length that keeps the message readable. */
function chatLine(text: string, limit: number): string {
  const line = text.replace(WHITESPACE_RUN_PATTERN, ' ').trim();
  // Cut by character, so an emoji is never split in half.
  const characters = [...line];
  return characters.length > limit
    ? `${characters.slice(0, limit - 3).join('')}...`
    : line;
}

/** Telegram's legacy Markdown: an unescaped marker makes it refuse the message. */
function chatText(text: string, limit: number = CHAT_COPY_LIMIT): string {
  return chatLine(text, limit).replace(CHAT_MARKER_PATTERN, '\\$&');
}

/** Escapes do not work inside bold or a link, so the closing marker is removed. */
function chatBold(text: string): string {
  return `*${chatLine(text, CHAT_TOPIC_LIMIT).replaceAll('*', '')}*`;
}

function chatLink(text: string, url: string): string {
  const label = chatLine(text, CHAT_TOPIC_LIMIT).replace(BRACKET_PATTERN, '');
  return `[${label}](${url.replaceAll('(', '%28').replaceAll(')', '%29')})`;
}

/** The trend's own link, else the first post that carries it. */
function chatTopic(trend: TrendDigestItem): string {
  const url = safeUrl(trend.url) ?? safeUrl(trend.posts?.[0]?.url);
  return url
    ? chatLink(trend.topic, url)
    : chatText(trend.topic, CHAT_TOPIC_LIMIT);
}

function chatMeta(trend: TrendDigestItem): string {
  return [chatText(platformLabel(trend.platform)), usageLabel(trend)]
    .filter((part): part is string => Boolean(part))
    .join(' · ');
}

function chatLead(trend: TrendDigestItem, appUrl: string): string {
  const url = safeUrl(appUrl);
  return [
    '*Lead story*',
    chatTopic(trend),
    chatMeta(trend),
    trend.angle ? chatText(trend.angle) : null,
    trend.postIdea ? `\n${chatIdea(trend.postIdea)}` : null,
    trend.postIdea && url ? chatLink('Create this post', url) : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

function chatIdea(idea: TrendDigestPostIdea): string {
  return [
    `Post idea · ${chatText(idea.format)}`,
    chatBold(idea.hook),
    chatText(idea.caption),
  ].join('\n');
}

function chatDraft(trend: TrendDigestItem): string {
  return [
    trend.postIdea ? chatIdea(trend.postIdea) : null,
    `From: ${chatTopic(trend)} (${chatMeta(trend)})`,
    trend.angle ? chatText(trend.angle) : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

function chatRow(trend: TrendDigestItem): string {
  return [
    `• ${chatTopic(trend)} (${chatMeta(trend)})`,
    trend.angle ? chatText(trend.angle) : null,
    trend.postIdea
      ? `${chatText(trend.postIdea.format)}: ${chatText(trend.postIdea.hook)}`
      : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

/** A heading travels with its first entry, so a cut never leaves it alone. */
function chatSection(title: string, entries: string[]): string[] {
  return entries.map((entry, index) =>
    index === 0 ? `*${title}*\n${entry}` : entry,
  );
}

/**
 * The same digest as the email, as Telegram Markdown. Entries that do not fit
 * one message are left out from the end.
 */
export function buildTrendDigestMessage(
  trends: TrendDigestItem[],
  options: TrendDigestOptions,
): string {
  const [lead, ...rest] = trends;
  const drafts = queuedDrafts(rest);
  const blocks = [
    ...(lead ? [chatLead(lead, options.appUrl ?? '')] : []),
    ...chatSection('Ready to post today', drafts.map(chatDraft)),
    ...chatSection(
      'Also moving in your niche',
      rest.filter((trend) => !drafts.includes(trend)).map(chatRow),
    ),
  ];

  let message = `${chatBold(options.headerTitle ?? DEFAULT_HEADER_TITLE)}\n${chatText(digestIntro(trends, options.brandLabel))}`;
  for (const block of blocks) {
    const next = `${message}\n\n${block}`;
    if (next.length > CHAT_MESSAGE_LIMIT) {
      break;
    }
    message = next;
  }
  return message;
}
