import type { EventEmailLocale } from '@api/events/event-email.copy';
import { eventEmailTheme } from '@api/events/event-email.theme';
import {
  escapeSystemEmailHtml as escapeHtml,
  sanitizeSystemEmailUrl,
} from '@helpers/email/system-email.helper';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';

export interface EventEmailImage {
  alt: string;
  url: string;
}

interface EventEmail {
  slug: string;
  locale: EventEmailLocale;
  title: string;
  body: string;
  action: string;
  url: string;
  footerNote: string;
  images: readonly EventEmailImage[];
  guarantee?: string;
  unsubscribe?: string;
}

const font = 'Arial,Helvetica,sans-serif';
const table =
  'role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"';

function artwork(images: readonly EventEmailImage[], href: string) {
  if (!images.length) return '';
  const gallery = images.length > 1;
  const cells = images
    .map(
      ({
        alt,
        url,
      }) => `<td valign="middle" style="padding:${gallery ? '0 3px' : '0'}">
 <a href="${href}" style="display:block;background-color:#382637;text-decoration:none;color:#ffffff;border-radius:9px">
 <img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" width="${gallery ? Math.floor(268 / images.length) - 6 : 268}" style="display:block;width:100%;height:auto;border:0;border-radius:9px;color:#ffffff;font:700 16px/24px ${font};text-align:center">
 </a></td>`,
    )
    .join('');
  return `<td class="stack" width="268" align="center" valign="middle"><table role="presentation" cellpadding="0" cellspacing="0" border="0" class="${gallery ? 'gallery' : 'art'}" width="268" style="max-width:100%;table-layout:fixed"><tr>${cells}</tr></table></td>`;
}

export function buildEventEmailHtml(input: EventEmail) {
  const { locale, images, guarantee, unsubscribe } = input;
  const { background, accent, motif, label } = eventEmailTheme(
    input.slug,
    locale,
  );
  const href = escapeHtml(sanitizeSystemEmailUrl(input.url) ?? '');
  const title = escapeHtml(input.title);
  const linkStyle = `color:${accent};text-decoration:underline`;
  const support = 'support@genfeed.ai';
  const note = guarantee
    ? escapeHtml(guarantee).replace(
        support,
        `<a href="mailto:${support}" style="${linkStyle}">${support}</a>`,
      )
    : '';
  return `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark"><title>${title}</title>
<style>
table{border-spacing:0;mso-table-lspace:0pt;mso-table-rspace:0pt}
@media only screen and (max-width:620px){
.outside{padding:0!important}.sheet{border-radius:0!important}.pad{padding-left:20px!important;padding-right:20px!important}
.stack{display:block!important;width:100%!important}.inset{padding:15px 0 0!important}.center{text-align:center!important}
.watch{margin:0 auto!important}.art{width:194px!important}.gallery{width:100%!important}.topbar{padding-top:16px!important;padding-bottom:16px!important}
.desc{padding:7px 0 15px!important}.hero{padding-bottom:19px!important}h1{font-size:32px!important;line-height:36px!important;letter-spacing:-1px!important}
}</style></head>
<body bgcolor="#100e14" style="margin:0;padding:0;background-color:#100e14">
<table ${table} bgcolor="#100e14"><tr><td class="outside" align="center" style="padding:24px 12px">
<!--[if mso]><table role="presentation" width="608" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table ${table} class="sheet" bgcolor="${background}" style="max-width:608px;background-color:${background};border-radius:10px">
<tr><td class="pad topbar" style="padding:22px 26px"><table ${table}><tr>
<td width="126" style="font:700 16px/24px ${font};letter-spacing:-.6px;color:#fff9ec"><img src="${cdnAsset('/assets/branding/logo.jpg')}" alt="" width="22" height="22" style="border:0;border-radius:5px;vertical-align:middle;margin-right:6px">Genfeed.ai</td>
<td align="right" style="font:700 11px/18px ${font};letter-spacing:1.55px;color:${accent};text-transform:uppercase"><span style="font-size:17px">${motif}</span> &nbsp;${escapeHtml(label)}</td>
</tr></table></td></tr>
<tr><td class="pad hero" style="padding:0 26px 26px"><table ${table} style="table-layout:fixed"><tr>
${artwork(images, href)}
<td class="stack inset" valign="middle" style="padding-left:${images.length ? 31 : 0}px"><table ${table}>
<tr><td class="center"><h1 style="font:700 ${input.title.length > 28 ? '34px/38px' : '44px/46px'} ${font};letter-spacing:-1.6px;color:#fffaf4;margin:0;overflow-wrap:anywhere;word-break:break-word">${title}</h1></td></tr>
<tr><td class="center desc" style="font:16px/22px ${font};color:#f3e5e3;padding:17px 0 23px">${escapeHtml(input.body)}</td></tr>
<tr><td><table role="presentation" border="0" cellspacing="0" cellpadding="0" class="watch" width="210" style="max-width:100%"><tr>
<td align="center" bgcolor="${accent}" style="background-color:${accent};border-radius:7px;mso-padding-alt:15px 12px">
<a href="${href}" style="background-color:${accent};border-radius:7px;color:${background};font:700 16px/20px ${font};padding:15px 10px;display:block;text-decoration:none">${escapeHtml(input.action)}</a>
</td></tr></table></td></tr></table></td></tr></table></td></tr>
<tr><td class="pad" style="padding:0 26px 24px"><table ${table}><tr><td class="center" style="font:14px/21px ${font};border-top:1px solid #675866;color:#fff9ee;padding-top:18px">
${escapeHtml(input.footerNote)}
${note ? `<p style="margin:5px 0 0;color:#e1d3d9">${note}</p>` : ''}
${unsubscribe ? `<p style="margin:5px 0 0"><a style="${linkStyle}" href="${href}#unsubscribe">${escapeHtml(unsubscribe)}</a></p>` : ''}
</td></tr></table></td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}
