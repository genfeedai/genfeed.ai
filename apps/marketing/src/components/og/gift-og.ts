import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { giftArtwork } from './gift-art';
export interface GiftPreview {
  title: string;
  subtitle: string;
  locale: string;
}

const scripts: Readonly<Record<string, string>> = {
  ar: 'Arabic',
  he: 'Hebrew',
  hi: 'Devanagari',
  ta: 'Tamil',
};

// Pango shapes joined scripts and resolves bidirectional runs. Trace the local
// font files for the serverless route, which has no system font guarantee.
async function lettering(card: GiftPreview, headline: boolean) {
  const script = scripts[card.locale];
  const family = script
    ? `Noto Sans ${script}`
    : headline
      ? 'Zodiak'
      : 'Satoshi Bold';
  const fontfile = script
    ? await realpath(
        join(process.cwd(), 'src/components/og/fonts', `NotoSans${script}.ttf`),
      )
    : await realpath(
        join(
          process.cwd(),
          '../../packages/fonts/files',
          headline ? 'Zodiak-Regular.otf' : 'Satoshi-Bold.otf',
        ),
      );
  const words = headline ? card.title : card.subtitle;
  const color = headline ? '#fff2dc' : '#ffda87';
  return sharp({
    text: {
      text: `<span foreground="${color}">${words.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</span>`,
      font: `${family} ${headline ? 92 : 39}`,
      fontfile,
      rgba: true,
      align: 'center',
      width: 530,
      wrap: 'word',
    },
  })
    .resize({
      width: 530,
      height: headline ? 188 : 78,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .png()
    .toBuffer({ resolveWithObject: true });
}

async function renderGiftOg(card: GiftPreview, slug: string, photos: boolean) {
  const rtl = card.locale === 'he' || card.locale === 'ar';
  const [title, subtitle] = await Promise.all([
    lettering(card, true),
    lettering(card, false),
  ]);
  const center = rtl ? 865 : 335;
  const top = Math.round(
    (630 - title.info.height - subtitle.info.height - 38) / 2,
  );
  return sharp(giftArtwork(slug, photos, rtl))
    .composite([
      {
        input: title.data,
        left: center - Math.round(title.info.width / 2),
        top,
      },
      {
        input: subtitle.data,
        left: center - Math.round(subtitle.info.width / 2),
        top: top + title.info.height + 38,
      },
    ])
    .png()
    .toBuffer();
}

const segment = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// The storefront resolves only published pages. Never use a request parameter
// for display text, an image source or a font path.
export function createGiftOgHandler(
  resolvePublicGift: (path: string) => GiftPreview | null,
) {
  return async function getGiftPreview(
    _request: Request,
    { params }: { params: Promise<{ path: string[] }> },
  ) {
    const { path } = await params;
    if (
      path.length < 1 ||
      path.length > 3 ||
      !path.every((part) => segment.test(part))
    )
      return new Response('Not found', { status: 404 });
    const card = resolvePublicGift(`/${path.join('/')}`);
    if (!card) return new Response('Not found', { status: 404 });
    const slug = path[0] === card.locale ? path[1] : path[0];
    if (!slug) return new Response('Not found', { status: 404 });
    const png = await renderGiftOg(card, slug, path.at(-1) === 'photos');
    return new Response(new Uint8Array(png), {
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=3600, s-maxage=86400',
      },
    });
  };
}
