import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { MARKETING_OG_SIZE } from '@data/marketing-og.data';
import sharp from 'sharp';
import { giftArtwork } from './gift-art';

export interface GiftPreview {
  /** The event, such as "Birthday": the small line over a picture. */
  title: string;
  /** What the page offers, or who it is for: the headline over a picture. */
  subtitle: string;
  locale: string;
  /** The page's own hero picture, a file of the public CDN's `assets` tree. */
  image?: string;
}

interface Lettering {
  words: string;
  locale: string;
  family: 'DM Sans Bold' | 'Fraunces';
  color: string;
  size: number;
  width: number;
  align: 'center' | 'left';
}

const { width: WIDTH, height: HEIGHT } = MARKETING_OG_SIZE;
const CDN = 'https://cdn.genfeed.ai';
const MARGIN = 57;
/** Sizes to try in order, with the height that one line, then two, may take. */
const HEADLINE_FITS = [
  { size: 80, height: 110 },
  { size: 72, height: 99 },
  { size: 66, height: 91 },
  { size: 80, height: 200 },
  { size: 72, height: 200 },
  { size: 64, height: 200 },
];

const scripts: Readonly<Record<string, string>> = {
  ar: 'Arabic',
  he: 'Hebrew',
  hi: 'Devanagari',
  ta: 'Tamil',
};
const latinFonts = {
  'DM Sans Bold': 'DMSans-Bold.ttf',
  Fraunces: 'Fraunces-Regular.ttf',
};
const isRtl = (locale: string) => locale === 'he' || locale === 'ar';

// Pango shapes joined scripts and resolves bidirectional runs. Trace the local
// font files for the serverless route, which has no system font guarantee.
async function lettering({
  words,
  locale,
  family,
  color,
  size,
  width,
  align,
}: Lettering) {
  const script = scripts[locale];
  const fontfile = await realpath(
    script
      ? join(process.cwd(), 'src/components/og/fonts', `NotoSans${script}.ttf`)
      : join(process.cwd(), '../../packages/fonts/files', latinFonts[family]),
  );
  return sharp({
    text: {
      text: `<span foreground="${color}">${words.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</span>`,
      font: `${script ? `Noto Sans ${script}` : family} ${size}`,
      fontfile,
      rgba: true,
      align,
      width,
      wrap: 'word',
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
}

/** The page's picture, or null when it has none or the CDN doesn't answer. */
async function loadPicture(image: string | undefined) {
  if (!image) return null;
  try {
    const response = await fetch(new URL(image, CDN), {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    // Above the middle: the faces, not the floor under the words.
    const { data, info } = await sharp(
      Buffer.from(await response.arrayBuffer()),
    )
      .resize({ width: WIDTH, height: HEIGHT, fit: 'outside' })
      .toBuffer({ resolveWithObject: true });
    return await sharp(data)
      .extract({
        left: Math.floor((info.width - WIDTH) / 2),
        top: Math.floor((info.height - HEIGHT) / 5),
        width: WIDTH,
        height: HEIGHT,
      })
      .toBuffer();
  } catch {
    return null;
  }
}

const shade = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><defs><linearGradient id="shade" x1="0" y1="1" x2="0" y2="0"><stop stop-opacity=".86"/><stop offset=".26" stop-opacity=".66"/><stop offset=".5" stop-opacity=".22"/><stop offset=".66" stop-opacity="0"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#shade)"/></svg>`,
);

/** The headline on one line when it can stay large, else on two. */
async function headline(card: GiftPreview) {
  const width = WIDTH - 2 * MARGIN;
  const draw = (size: number) =>
    lettering({
      words: card.subtitle,
      locale: card.locale,
      family: 'Fraunces',
      color: '#ffffff',
      size,
      width,
      align: 'left',
    });
  for (const { size, height } of HEADLINE_FITS) {
    const drawn = await draw(size);
    if (drawn.info.height <= height && drawn.info.width <= width) return drawn;
  }
  const { data } = await draw(56);
  return sharp(data)
    .resize({ width, height: 200, fit: 'inside', withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });
}

async function renderPictureCard(card: GiftPreview, picture: Buffer) {
  const [title, event] = await Promise.all([
    headline(card),
    lettering({
      words: card.title,
      locale: card.locale,
      family: 'DM Sans Bold',
      color: '#ffffff',
      size: 30,
      width: WIDTH - 2 * MARGIN,
      align: 'left',
    }),
  ]);
  const left = (width: number) =>
    isRtl(card.locale) ? WIDTH - MARGIN - width : MARGIN;
  const top = HEIGHT - MARGIN - title.info.height;
  return sharp(picture)
    .composite([
      { input: shade },
      { input: title.data, left: left(title.info.width), top },
      {
        input: event.data,
        left: left(event.info.width),
        top: top - 22 - event.info.height,
      },
    ])
    .jpeg({ quality: 86 })
    .toBuffer();
}

async function renderDrawnCard(
  card: GiftPreview,
  slug: string,
  subject?: string,
) {
  const rtl = isRtl(card.locale);
  const line = async (
    text: Pick<Lettering, 'words' | 'family' | 'color' | 'size'>,
    height: number,
  ) => {
    const { data } = await lettering({
      ...text,
      locale: card.locale,
      width: 530,
      align: 'center',
    });
    return sharp(data)
      .resize({ width: 530, height, fit: 'inside', withoutEnlargement: true })
      .toBuffer({ resolveWithObject: true });
  };
  const [title, subtitle] = await Promise.all([
    line(
      { words: card.title, family: 'Fraunces', color: '#fff2dc', size: 92 },
      188,
    ),
    line(
      {
        words: card.subtitle,
        family: 'DM Sans Bold',
        color: '#ffda87',
        size: 39,
      },
      78,
    ),
  ]);
  const center = rtl ? 865 : 335;
  const top = Math.round(
    (HEIGHT - title.info.height - subtitle.info.height - 38) / 2,
  );
  return sharp(giftArtwork(slug, subject, rtl))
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
    .jpeg({ quality: 90 })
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
    const [slug, subject] = path[0] === card.locale ? path.slice(1) : path;
    if (!slug) return new Response('Not found', { status: 404 });
    const picture = await loadPicture(card.image);
    const jpeg = picture
      ? await renderPictureCard(card, picture)
      : await renderDrawnCard(card, slug, subject);
    // A card drawn because its picture didn't load must not stay for a day.
    const isStandIn = !!card.image && !picture;
    return new Response(new Uint8Array(jpeg), {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': isStandIn
          ? 'public, max-age=60, s-maxage=60'
          : 'public, max-age=3600, s-maxage=86400',
      },
    });
  };
}
