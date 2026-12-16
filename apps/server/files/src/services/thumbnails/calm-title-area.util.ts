import { safeSharp } from '@libs/media/safe-sharp.util';

/** Width the area is measured at, so film grain does not count as detail. */
const SAMPLE_WIDTH = 96;
/**
 * Mean step between neighbouring pixels (0-255) an empty area stays under.
 * Clear sky measures 1, a rough plaster wall 6, paving 10 and up.
 */
const MAX_MEAN_STEP = 7;
/** Share of hard edges an empty area stays under: a face, a roof, a pole. */
const MAX_EDGE_SHARE = 0.015;
const HARD_EDGE_STEP = 24;
/** WCAG AA for text of any size. */
const MIN_CONTRAST = 4.5;
const LIGHT_TEXT = '#FFFFFF';
const DARK_TEXT = '#111111';

export type Rgb = [number, number, number];

export interface CalmTitleArea {
  background: Rgb;
  edge: 'bottom' | 'top';
  left: number;
  top: number;
}

interface TitleBox {
  height: number;
  inset: number;
  width: number;
}

interface TitleColors {
  accentColor: string | undefined;
  color: string;
}

interface AreaDetail {
  background: Rgb;
  isCalm: boolean;
}

async function measureDetail(
  image: Buffer,
  area: { height: number; left: number; top: number; width: number },
): Promise<AreaDetail> {
  const { data, info } = await safeSharp(
    await safeSharp(image).extract(area).png().toBuffer(),
  )
    .flatten({ background: LIGHT_TEXT })
    .toColourspace('srgb')
    .resize({ width: SAMPLE_WIDTH })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { channels, height, width } = info;
  const sums: Rgb = [0, 0, 0];
  let steps = 0;
  let hardEdges = 0;
  let comparisons = 0;

  // The largest channel step, so two colours of one brightness still differ.
  const compare = (from: number, to: number): void => {
    let step = 0;
    for (let channel = 0; channel < 3; channel += 1)
      step = Math.max(
        step,
        Math.abs((data[from + channel] ?? 0) - (data[to + channel] ?? 0)),
      );
    steps += step;
    comparisons += 1;
    if (step > HARD_EDGE_STEP) hardEdges += 1;
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * channels;
      for (const channel of [0, 1, 2] as const)
        sums[channel] += data[offset + channel] ?? 0;
      if (x + 1 < width) compare(offset, offset + channels);
      if (y + 1 < height) compare(offset, offset + width * channels);
    }
  }

  const pixels = Math.max(1, width * height);
  const total = Math.max(1, comparisons);
  return {
    background: [sums[0] / pixels, sums[1] / pixels, sums[2] / pixels],
    isCalm:
      steps / total <= MAX_MEAN_STEP && hardEdges / total <= MAX_EDGE_SHARE,
  };
}

/**
 * Where a centred title can sit on the picture itself: the top edge when the
 * area there is empty, else the bottom edge, else nowhere. Only the edges are
 * tried, because a smooth area in the middle is usually the subject.
 */
export async function findCalmTitleArea(
  image: Buffer,
  box: TitleBox,
): Promise<CalmTitleArea | undefined> {
  const { height = 0, width = 0 } = await safeSharp(image).metadata();
  const left = Math.max(0, Math.round((width - box.width) / 2));
  const padding = Math.round(box.inset / 2);
  for (const edge of ['top', 'bottom'] as const) {
    const top = edge === 'top' ? box.inset : height - box.inset - box.height;
    if (top < 0 || top + box.height > height) continue;
    const areaLeft = Math.max(0, left - padding);
    const areaTop = Math.max(0, top - padding);
    const { background, isCalm } = await measureDetail(image, {
      height: Math.min(height, top + box.height + padding) - areaTop,
      left: areaLeft,
      top: areaTop,
      width: Math.min(width, left + box.width + padding) - areaLeft,
    });
    if (isCalm) return { background, edge, left, top };
  }
  return undefined;
}

function luminance(color: Rgb): number {
  const [red, green, blue] = color.map((value) => {
    const scaled = value / 255;
    return scaled <= 0.03928
      ? scaled / 12.92
      : ((scaled + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(hex: string, background: Rgb): number {
  const text = luminance([
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ]);
  const behind = luminance(background);
  return (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05);
}

/**
 * The brand's colours where they read on the picture. Its type colour is
 * chosen for a dark scrim, so on a pale sky the title turns dark instead.
 */
export function readableTitleColors(
  background: Rgb,
  { accentColor, color }: TitleColors,
): TitleColors {
  const isReadable = (value: string): boolean =>
    contrast(value, background) >= MIN_CONTRAST;
  return {
    accentColor:
      accentColor && isReadable(accentColor) ? accentColor : undefined,
    color: isReadable(color)
      ? color
      : contrast(LIGHT_TEXT, background) >= contrast(DARK_TEXT, background)
        ? LIGHT_TEXT
        : DARK_TEXT,
  };
}
