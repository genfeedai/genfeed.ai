/**
 * Semantic colour roles — the only palette product code is allowed to name.
 *
 * Every value here is a step from `@ui/core/scales` (or a status hue verified
 * against the theme canvas). Pick a role by what the element *is*, never by how
 * the swatch looks; the two themes are role-parallel, so one class works in both.
 *
 * Verified contrast (WCAG 2.1 relative luminance) — dark canvas `#0A0A0A`,
 * light canvas `#FAFAFA`:
 *
 * | role                     | dark    | light   |
 * | ------------------------ | ------- | ------- |
 * | foreground               | 16.91:1 | 17.18:1 |
 * | mutedForeground          |  7.66:1 |  7.49:1 |
 * | card vs background       |  1.12:1 |  1.06:1 |
 * | border vs background     |  1.57:1 |  1.35:1 |
 * | destructive (as text)    |  6.74:1 |  4.83:1 |
 * | success (as text)        |  7.80:1 |  5.48:1 |
 * | warning (as text)        |  9.22:1 |  5.02:1 |
 * | info (as text)           |  7.92:1 |  5.62:1 |
 * | agent (as text)          |  9.25:1 |  5.68:1 |
 */
export const semanticColorRoles = [
  'accentHover',
  'agent',
  'background',
  'tertiary',
  'menu',
  'foreground',
  'card',
  'cardForeground',
  'popover',
  'popoverForeground',
  'primary',
  'primaryForeground',
  'muted',
  'mutedForeground',
  'accent',
  'accentForeground',
  'destructive',
  'destructiveForeground',
  'border',
  'borderStrong',
  'input',
  'ring',
  'success',
  'successForeground',
  'warning',
  'warningForeground',
  'info',
  'infoForeground',
] as const;

export type SemanticColorRole = (typeof semanticColorRoles)[number];
export type ColorTokenName = SemanticColorRole;

export interface SemanticColorValue {
  hsl: string;
  hex: string;
}

export type SemanticThemeColors = Record<SemanticColorRole, SemanticColorValue>;

export const semanticColorTokens = {
  dark: {
    // gray-200 — the hover/selected fill every interactive surface lands on.
    accent: { hex: '#1F1F1F', hsl: '0 0% 12%' },
    accentForeground: { hex: '#EDEDED', hsl: '0 0% 93%' },
    // One notch off a full-strength foreground fill: the hover of the inverted
    // primary button, the only place the product dims gray-1000.
    accentHover: { hex: '#CCCCCC', hsl: '0 0% 80%' },
    // The only product hue outside the status set (AI agent activity).
    agent: { hex: '#38BDF8', hsl: '198 93% 60%' },
    // background-100 — the canvas: pure black (Codex/Vercel). Elevation above
    // it comes from near-black planes plus hairline borders, and type stays
    // capped at #EDEDED so it does not bloom on #000.
    background: { hex: '#000000', hsl: '0 0% 0%' },
    // Nested fill inside a card (inputs, chips), half a step below gray-200 so
    // a filled input stays quieter than its hover.
    tertiary: { hex: '#1A1A1A', hsl: '0 0% 10%' },
    // The page menu band: a near-black step off the black canvas (not gray).
    menu: { hex: '#050505', hsl: '0 0% 2%' },
    border: { hex: '#262626', hsl: '0 0% 15%' },
    borderStrong: { hex: '#3D3D3D', hsl: '0 0% 24%' },
    // The card and table plane: a quiet step above the black canvas and the
    // 2% menu, with its border doing the separating. Vincent found the 7%
    // card too grey next to the menu (2026-12-10) and approved 4.5%.
    card: { hex: '#0B0B0B', hsl: '0 0% 4.5%' },
    cardForeground: { hex: '#EDEDED', hsl: '0 0% 93%' },
    // #DC2626 only reaches 4.10:1 on this canvas — fails AA as text.
    destructive: { hex: '#FF6166', hsl: '358 100% 69%' },
    destructiveForeground: { hex: '#0A0A0A', hsl: '0 0% 4%' },
    // gray-1000 — capped short of #FFF to keep 13-16px type from blooming.
    foreground: { hex: '#EDEDED', hsl: '0 0% 93%' },
    info: { hex: '#52A8FF', hsl: '210 100% 66%' },
    infoForeground: { hex: '#0A0A0A', hsl: '0 0% 4%' },
    input: { hex: '#333333', hsl: '0 0% 20%' },
    muted: { hex: '#0A0A0A', hsl: '0 0% 4%' },
    // gray-900 — 7.66:1, comfortably past AAA for body copy.
    mutedForeground: { hex: '#A1A1A1', hsl: '0 0% 63%' },
    // One step above the near-black planes (gray-200 territory stays for
    // hover), so menus read as lifted off the app chrome they open over, plus
    // the shadow-dropdown hairline.
    popover: { hex: '#1A1A1A', hsl: '0 0% 10%' },
    popoverForeground: { hex: '#EDEDED', hsl: '0 0% 93%' },
    primary: { hex: '#EDEDED', hsl: '0 0% 93%' },
    primaryForeground: { hex: '#0A0A0A', hsl: '0 0% 4%' },
    ring: { hex: '#EDEDED', hsl: '0 0% 93%' },
    success: { hex: '#10B981', hsl: '160 84% 39%' },
    successForeground: { hex: '#0A0A0A', hsl: '0 0% 4%' },
    warning: { hex: '#F59E0B', hsl: '38 92% 50%' },
    warningForeground: { hex: '#0A0A0A', hsl: '0 0% 4%' },
  },
  light: {
    accent: { hex: '#EDEDED', hsl: '0 0% 93%' },
    accentForeground: { hex: '#171717', hsl: '0 0% 9%' },
    accentHover: { hex: '#383838', hsl: '0 0% 22%' },
    // #0284C7 is 3.92:1 on #FAFAFA and fails AA as text.
    agent: { hex: '#0369A1', hsl: '201 96% 32%' },
    // True neutral. Every hue angle here is 0 by design — a warm canvas tints
    // every screenshot, thumbnail, and brand colour the product renders on it.
    background: { hex: '#FAFAFA', hsl: '0 0% 98%' },
    tertiary: { hex: '#EDEDED', hsl: '0 0% 93%' },
    menu: { hex: '#F2F2F2', hsl: '0 0% 95%' },
    border: { hex: '#E6E6E6', hsl: '0 0% 90%' },
    borderStrong: { hex: '#D1D1D1', hsl: '0 0% 82%' },
    card: { hex: '#FFFFFF', hsl: '0 0% 100%' },
    cardForeground: { hex: '#171717', hsl: '0 0% 9%' },
    destructive: { hex: '#DC2626', hsl: '0 72% 51%' },
    destructiveForeground: { hex: '#FFFFFF', hsl: '0 0% 100%' },
    foreground: { hex: '#171717', hsl: '0 0% 9%' },
    info: { hex: '#0060DF', hsl: '214 100% 44%' },
    infoForeground: { hex: '#FFFFFF', hsl: '0 0% 100%' },
    input: { hex: '#D9D9D9', hsl: '0 0% 85%' },
    muted: { hex: '#F5F5F5', hsl: '0 0% 96%' },
    // gray-900 — 7.49:1. The old #707070 sat at 4.74:1, barely legal.
    mutedForeground: { hex: '#525252', hsl: '0 0% 32%' },
    popover: { hex: '#FFFFFF', hsl: '0 0% 100%' },
    popoverForeground: { hex: '#171717', hsl: '0 0% 9%' },
    primary: { hex: '#171717', hsl: '0 0% 9%' },
    primaryForeground: { hex: '#FAFAFA', hsl: '0 0% 98%' },
    ring: { hex: '#171717', hsl: '0 0% 9%' },
    // Status hues darken in light mode so they stay legible as text on #FAFAFA.
    success: { hex: '#047857', hsl: '163 94% 24%' },
    successForeground: { hex: '#FFFFFF', hsl: '0 0% 100%' },
    warning: { hex: '#B45309', hsl: '26 90% 37%' },
    warningForeground: { hex: '#FFFFFF', hsl: '0 0% 100%' },
  },
} as const satisfies Record<'dark' | 'light', SemanticThemeColors>;
