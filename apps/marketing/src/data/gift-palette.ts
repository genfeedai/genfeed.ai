import type { GIFT_ROUTES } from './gift-paths';

export type GiftSlug = (typeof GIFT_ROUTES)[number] | 'gifts';

export interface GiftPalette {
  /** Dark ground of the page and the link preview. */
  ink: string;
  /** Glow behind the illustration. */
  halo: string;
  /** Light tone for buttons, icons and highlights on the dark ground. */
  accent: string;
}

/** The colours of each event, shared by its pages and its link previews. */
export const GIFT_PALETTES: Record<GiftSlug, GiftPalette> = {
  gifts: { ink: '#401937', halo: '#792952', accent: '#ffda87' },
  'valentines-day': { ink: '#560d29', halo: '#9d2648', accent: '#ff9fab' },
  anniversary: { ink: '#291946', halo: '#573166', accent: '#ddb8f2' },
  wedding: { ink: '#12354c', halo: '#225871', accent: '#a9dcef' },
  birthday: { ink: '#412055', halo: '#713577', accent: '#ffc46b' },
  'new-baby': { ink: '#2b315c', halo: '#495491', accent: '#bcc8ff' },
  'pet-memorial': { ink: '#243446', halo: '#40556c', accent: '#cfdae4' },
  retirement: { ink: '#133944', halo: '#286269', accent: '#87dbc0' },
  'mothers-day': { ink: '#552030', halo: '#8d3249', accent: '#ffb3ba' },
  'fathers-day': { ink: '#122744', halo: '#264872', accent: '#9cc8f5' },
  easter: { ink: '#263c37', halo: '#3a6859', accent: '#c4e5a0' },
  hanukkah: { ink: '#10224e', halo: '#204385', accent: '#b0c8ff' },
  diwali: { ink: '#3a103c', halo: '#78194e', accent: '#ffb45e' },
  'eid-al-fitr': { ink: '#063537', halo: '#16645b', accent: '#92e0c3' },
  'eid-al-adha': { ink: '#1b284c', halo: '#384879', accent: '#f0cf8a' },
  'thanksgiving-ca': { ink: '#571e23', halo: '#8e3031', accent: '#ffad74' },
  thanksgiving: { ink: '#422122', halo: '#733934', accent: '#ffbd80' },
};

/** Hue, saturation and lightness of a `#rrggbb` colour, as the design tokens write them. */
function toHsl(hex: string) {
  const [r, g, b] = [1, 3, 5].map(
    (start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255,
  );
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const range = max - min;
  const lightness = (max + min) / 2;
  if (!range) return { hue: 0, saturation: 0, lightness };
  const sector =
    max === r
      ? ((g - b) / range + 6) % 6
      : max === g
        ? (b - r) / range + 2
        : (r - g) / range + 4;
  return {
    hue: Math.round(sector * 60),
    saturation: range / (1 - Math.abs(2 * lightness - 1)),
    lightness,
  };
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

/**
 * Design tokens in the event's colours. Set them as the style of an element:
 * every shared component inside it takes the event's theme.
 */
export function giftTheme(slug: GiftSlug): Record<`--${string}`, string> {
  const { ink, halo, accent } = GIFT_PALETTES[slug];
  const ground = toHsl(ink);
  const tone = toHsl(accent);
  const saturation = percent(Math.min(ground.saturation, 0.5));
  const shade = (lightness: number) =>
    `${ground.hue} ${saturation} ${lightness}%`;
  const primary = (lightness: number) =>
    `${tone.hue} ${percent(tone.saturation)} ${percent(lightness)}`;
  const foreground = '36 60% 95%';
  return {
    '--gift-halo': halo,
    '--background': shade(8),
    '--foreground': foreground,
    '--card': shade(13),
    '--card-foreground': foreground,
    '--muted': shade(16),
    '--muted-foreground': `${ground.hue} 18% 76%`,
    '--popover': shade(13),
    '--popover-foreground': foreground,
    '--tertiary': shade(17),
    '--accent': shade(20),
    '--accent-foreground': foreground,
    '--border': shade(25),
    '--border-strong': shade(38),
    '--input': shade(32),
    '--primary': primary(tone.lightness),
    '--primary-foreground': shade(8),
    // The main button's hover tone; its label stays dark.
    '--accent-hover': primary(tone.lightness - 0.08),
    '--ring': primary(tone.lightness),
    '--gray-100': shade(14),
    '--gray-200': shade(17),
    '--gray-300': shade(20),
    '--gray-400': shade(25),
    '--gray-500': shade(38),
    '--gray-600': `${ground.hue} 14% 52%`,
    '--gray-700': `${ground.hue} 16% 62%`,
    '--gray-800': `${ground.hue} 18% 70%`,
    '--gray-900': `${ground.hue} 18% 78%`,
    '--gray-1000': foreground,
  };
}
