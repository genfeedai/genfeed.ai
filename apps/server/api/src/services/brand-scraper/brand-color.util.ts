const WHITESPACE_PATTERN = /\s+/g;
const CSS_COLOR_VALUE =
  '(#(?:[0-9a-fA-F]{3}){1,2}\\b|rgba?\\(\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*,\\s*\\d{1,3}(?:\\s*,\\s*[\\d.]+)?\\s*\\))';
// A design token the site declares as its own colour: `--primary: #020617`.
// `-foreground` and `-hover` style variants never match, only the bare names.
const BRAND_TOKEN_DECLARATION_PATTERN = new RegExp(
  `--((?:color-)?(?:primary|brand|accent|secondary)(?:-color)?)\\s*:\\s*${CSS_COLOR_VALUE}`,
  'gi',
);
const ACCENT_TOKEN_PATTERN = /^(?:color-)?(?:accent|secondary)(?:-color)?$/;
const PRIMARY_TOKEN_PATTERN = /^(?:color-)?(?:primary|brand)(?:-color)?$/;
// A rule that only applies in a dark theme: a dark colour scheme media query
// or a `.dark` / `[data-theme=dark]` style selector.
const DARK_SELECTOR_PATTERN = /dark|night/i;
const MAX_SCANNED_CSS_LENGTH = 2_000_000;
const ROOT_SELECTOR_PATTERN = /(?:^|[\s,])(?::root|html)(?:$|[\s,])/i;
const SHORT_HEX_PATTERN = /^#[0-9a-f]{3}$/;
const MIN_BRAND_COLOR_SATURATION = 0.25;
const MIN_BRAND_COLOR_LIGHTNESS = 0.12;
const MAX_BRAND_COLOR_LIGHTNESS = 0.88;
const RGB_CHANNELS_PATTERN = /\d{1,3}/g;

/** Lower case, no spaces, `#f80` written as `#ff8800`: one spelling per colour. */
export function normalizeCssColor(color: string): string {
  return expandShortHex(color.toLowerCase().replace(WHITESPACE_PATTERN, ''));
}

/**
 * The rules of a stylesheet in one pass: for each block, the selectors of the
 * blocks around it (outermost first) and the declarations written directly in
 * it. Linear in the size of the CSS, which can run to hundreds of kilobytes.
 */
function readRules(
  css: string,
): Array<{ chain: string[]; declarations: string }> {
  const rules: Array<{ chain: string[]; declarations: string }> = [];
  const open: string[] = [];
  let mark = 0;
  for (let index = 0; index < css.length; index++) {
    const char = css[index];
    if (char === '{') {
      open.push(css.slice(mark, index));
      mark = index + 1;
    } else if (char === '}') {
      const declarations = css.slice(mark, index);
      if (open.length > 0)
        rules.push({ chain: open.map((part) => part.trim()), declarations });
      open.pop();
      mark = index + 1;
    }
  }
  return rules;
}

/**
 * Brand colours from the site's own CSS custom properties (`--primary`,
 * `--brand`, `--accent`, `--secondary`). A `:root` declaration beats one in
 * another rule, whatever their order, and a dark theme override is ignored.
 * Within one scope the first declaration of a name wins.
 */
function extractDeclaredBrandColors(css: string): {
  accents: string[];
  primary?: string;
  secondary?: string;
} {
  const rules = readRules(css.slice(0, MAX_SCANNED_CSS_LENGTH))
    .filter(
      ({ chain }) => !chain.some((part) => DARK_SELECTOR_PATTERN.test(part)),
    )
    .sort(
      (a, b) =>
        Number(ROOT_SELECTOR_PATTERN.test(b.chain.at(-1) ?? '')) -
        Number(ROOT_SELECTOR_PATTERN.test(a.chain.at(-1) ?? '')),
    );
  const tokens = new Map<string, string>();
  for (const { declarations } of rules) {
    for (const match of declarations.matchAll(
      BRAND_TOKEN_DECLARATION_PATTERN,
    )) {
      const name = match[1].toLowerCase();
      if (!tokens.has(name)) tokens.set(name, normalizeCssColor(match[2]));
    }
  }
  // A bare `--accent` is what the site's components use; `--color-accent`
  // is usually the framework theme default it overrides, so it ranks last.
  const named = (pattern: RegExp): string[] =>
    [...tokens]
      .filter(([name]) => pattern.test(name))
      .sort(
        ([a], [b]) =>
          Number(a.startsWith('color-')) - Number(b.startsWith('color-')),
      )
      .map(([, c]) => c);
  const primary = named(PRIMARY_TOKEN_PATTERN)[0];
  const others = named(ACCENT_TOKEN_PATTERN).filter(
    (color) => color !== primary,
  );
  // An accent is the colour that stands out: prefer a saturated one over
  // the grey a design system often assigns to `--secondary`.
  const secondary = others.find((color) => isBrandColor(color)) ?? others[0];
  return {
    accents: others.filter((color) => color !== secondary),
    primary,
    secondary,
  };
}

function expandShortHex(color: string): string {
  return SHORT_HEX_PATTERN.test(color)
    ? `#${[...color.slice(1)].map((c) => c + c).join('')}`
    : color;
}

/** Not a grey, not near-white and not near-black: a colour someone chose. */
function isBrandColor(color: string): boolean {
  const channels = readRgbChannels(color);
  if (!channels) return false;
  const [r, g, b] = channels.map((channel) => channel / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  if (lightness < MIN_BRAND_COLOR_LIGHTNESS) return false;
  if (lightness > MAX_BRAND_COLOR_LIGHTNESS) return false;
  const delta = max - min;
  if (delta === 0) return false;
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  return saturation >= MIN_BRAND_COLOR_SATURATION;
}

function readRgbChannels(color: string): [number, number, number] | undefined {
  if (color.startsWith('#')) {
    const hex = expandShortHex(color);
    if (hex.length !== 7) return undefined;
    return [
      Number.parseInt(hex.slice(1, 3), 16),
      Number.parseInt(hex.slice(3, 5), 16),
      Number.parseInt(hex.slice(5, 7), 16),
    ];
  }
  const channels = color.match(RGB_CHANNELS_PATTERN)?.map(Number);
  return channels && channels.length >= 3
    ? [channels[0], channels[1], channels[2]]
    : undefined;
}

/**
 * Primary, secondary and accent colours of a site. The colours it names as
 * its own beat the ones it merely uses a lot: a Tailwind site repeats its
 * slate and blue defaults far more often than its brand colour.
 * `byFrequency` is every colour found, most used first.
 */
export function pickBrandColors(
  css: string,
  byFrequency: string[],
): { accent: string[]; primary?: string; secondary?: string } {
  const declared = extractDeclaredBrandColors(css);
  const primary =
    declared.primary ??
    byFrequency.find((color) => isBrandColor(color)) ??
    byFrequency[0];
  const secondary =
    declared.secondary ??
    byFrequency.find((color) => color !== primary && isBrandColor(color)) ??
    byFrequency.find((color) => color !== primary);
  const accent = [
    ...declared.accents,
    ...byFrequency.filter((color) => isBrandColor(color)),
    ...byFrequency,
  ].filter(
    (color, index, all) =>
      color !== primary && color !== secondary && all.indexOf(color) === index,
  );
  return { accent: accent.slice(0, 4), primary, secondary };
}
