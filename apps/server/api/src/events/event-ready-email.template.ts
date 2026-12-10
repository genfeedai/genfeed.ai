import type { EventReadyEmailCopy } from '@api/events/event-email.copy';
import {
  escapeSystemEmailHtml,
  sanitizeSystemEmailUrl,
} from '@helpers/email/system-email.helper';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';

export interface EventReadyEmailPhoto {
  alt: string;
  url: string;
}

export interface EventReadyEmailInput {
  copy: EventReadyEmailCopy;
  /** True when a photo did not come out: the email says a free retry is waiting. */
  hasFailedPhotos?: boolean;
  /** At most three; fewer when fewer photos came out. */
  photos: readonly EventReadyEmailPhoto[];
  url: string;
}

/** The most photos the email shows inline. */
export const EVENT_READY_EMAIL_MAX_PHOTOS = 3;

// Email clients read no CSS variables or classes: every value is inlined.
const COLORS = {
  border: '#3a1a1f',
  canvas: '#0b0507',
  card: '#140a0d',
  gold: '#e9b949',
  green: '#1f8a4c',
  red: '#c8102e',
  text: '#f3eceb',
  textMuted: '#9c8f8f',
  textSecondary: '#cdbfbe',
} as const;

const BULB_COLORS = [COLORS.red, COLORS.gold, COLORS.green, '#3b82f6'] as const;
const BULB_COUNT = 14;

const LOGO_URL = cdnAsset('/assets/branding/logo.jpg');
const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

/** A string of Christmas lights: one small coloured cell per bulb. */
function garland(): string {
  const cells = Array.from({ length: BULB_COUNT }, (_, index) => {
    const color = BULB_COLORS[index % BULB_COLORS.length];
    const drop = index % 2 === 0 ? 0 : 6;
    return `<td align="center" style="padding:${drop}px 0 0;"><div style="background:${color};border-radius:0 0 8px 8px;font-size:0;height:14px;line-height:0;margin:0 auto;width:10px;">&nbsp;</div></td>`;
  }).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;"><tr>${cells}</tr></table>`;
}

function photoCell(
  photo: EventReadyEmailPhoto,
  href: string,
  widthPct: number,
) {
  return `<td width="${widthPct}%" valign="top" style="padding:0 4px;"><a href="${escapeSystemEmailHtml(href)}" style="text-decoration:none;"><img src="${escapeSystemEmailHtml(photo.url)}" alt="${escapeSystemEmailHtml(photo.alt)}" width="100%" style="border:0;border-radius:10px;display:block;height:auto;max-width:100%;outline:none;width:100%;"></a></td>`;
}

/** One photo stands alone and larger; two or three share the row evenly. */
function photoRow(photos: readonly EventReadyEmailPhoto[], href: string) {
  const shown = photos.slice(0, EVENT_READY_EMAIL_MAX_PHOTOS);
  if (shown.length === 0) {
    return '';
  }
  if (shown.length === 1) {
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 24px;"><tr><td align="center"><table role="presentation" width="62%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;"><tr>${photoCell(shown[0] as EventReadyEmailPhoto, href, 100)}</tr></table></td></tr></table>`;
  }
  const width = Math.floor(100 / shown.length);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 24px;table-layout:fixed;"><tr>${shown.map((photo) => photoCell(photo, href, width)).join('')}</tr></table>`;
}

/** The "photos are ready" email: festive, with the first photos shown inline. */
export function buildEventReadyEmailHtml(input: EventReadyEmailInput): string {
  const { copy } = input;
  const url = sanitizeSystemEmailUrl(input.url) ?? '';
  const title = escapeSystemEmailHtml(copy.title);

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>${title}</title>
</head>
<body style="background:${COLORS.canvas};margin:0;padding:0;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">${escapeSystemEmailHtml(copy.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLORS.canvas};border-collapse:collapse;">
<tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLORS.card};border:1px solid ${COLORS.border};border-collapse:separate;border-radius:16px;max-width:560px;overflow:hidden;">
<tr><td style="background:${COLORS.red};background-image:linear-gradient(135deg,#6e0b1a,#c8102e 60%,#e9b949);padding:18px 24px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;"><tr>
<td style="font-family:${FONT};"><img src="${LOGO_URL}" width="28" height="28" alt="" style="border:0;border-radius:6px;display:inline-block;vertical-align:middle;"><span style="color:#ffffff;display:inline-block;font-size:14px;font-weight:600;padding-left:8px;vertical-align:middle;">Genfeed.ai</span></td>
</tr></table>
<div style="height:14px;"></div>
${garland()}
</td></tr>
<tr><td style="font-family:${FONT};padding:28px 24px 8px;">
<p style="color:${COLORS.gold};font-size:12px;font-weight:700;letter-spacing:0.16em;line-height:16px;margin:0 0 10px;text-transform:uppercase;">${escapeSystemEmailHtml(copy.kicker)}</p>
<h1 style="color:${COLORS.text};font-size:26px;font-weight:700;line-height:32px;margin:0 0 12px;">${title}</h1>
<p style="color:${COLORS.textSecondary};font-size:15px;line-height:24px;margin:0 0 22px;">${escapeSystemEmailHtml(copy.body)}</p>${input.hasFailedPhotos ? `\n<p style="color:${COLORS.gold};font-size:14px;line-height:22px;margin:-8px 0 22px;">${escapeSystemEmailHtml(copy.retryNote)}</p>` : ''}
</td></tr>
<tr><td style="padding:0 20px;">${photoRow(input.photos, url)}</td></tr>
<tr><td align="center" style="font-family:${FONT};padding:0 24px 30px;">
<a href="${escapeSystemEmailHtml(url)}" style="background:${COLORS.red};border-radius:8px;color:#ffffff;display:inline-block;font-size:15px;font-weight:700;line-height:20px;padding:14px 28px;text-decoration:none;">${escapeSystemEmailHtml(copy.action)}</a>
</td></tr>
<tr><td style="border-top:1px solid ${COLORS.border};font-family:${FONT};padding:16px 24px 20px;text-align:center;">
<p style="color:${COLORS.textMuted};font-size:12px;line-height:18px;margin:0;">${escapeSystemEmailHtml(copy.footerNote)}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
