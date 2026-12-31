---
version: alpha
name: Genfeed.ai
description: >
  Design system for Genfeed.ai — an AI-powered content creation OS.
  One ten-step neutral ladder drives both themes: step N does the same job in
  Dark and Light, so a component is authored once and never branches on theme.
  Chrome is grayscale by design — the generated media is the only colour.

colors:
  # ── Neutral ladder ────────────────────────────────────────────────────────
  # Ten steps, each with one job. Values below are the Dark reference; Light
  # mirrors the same jobs with inverted values (packages/ui/src/core/scales.ts).
  # Contrast against the theme's own canvas, dark / light:
  #   100 1.09/1.04 · 200 1.20/1.12 · 300 1.38/1.23 · 400 1.57/1.35
  #   500 2.23/1.71 · 600 3.45/2.42 · 700 5.01/3.10 · 800 6.53/4.54
  #   900 7.66/7.49 · 1000 16.91/17.18
  gray-100: "#0A0A0A"   # subtle fill · phone navigation drawer
  gray-200: "#1F1F1F"   # nested fill · hover on a raised surface
  gray-300: "#2A2A2A"   # active / selected fill
  gray-400: "#333333"   # border step for hand-built edges
  gray-500: "#4A4A4A"   # border strong · hover border
  gray-600: "#666666"   # disabled foreground
  gray-700: "#808080"   # muted icon (>= 3:1)
  gray-800: "#949494"   # placeholder and muted text (>= 4.5:1)
  gray-900: "#A1A1A1"   # secondary text (>= 7:1)
  gray-1000: "#EDEDED"  # primary text

  # ── Surfaces (semantic aliases onto the ladder) ───────────────────────────
  # Four planes, one step apart: canvas -> card -> nested fill -> hover. Each
  # name is the Tailwind colour it ships as (bg-background, bg-card, ...).
  # Cards and the page menu share one near-black fill over a black canvas.
  # Hairlines define their edges.
  background: "#000000"
  card: "#060606"
  tertiary: "#1A1A1A"
  menu: "#060606"
  elevated: "#1A1A1A"
  hover: "#2A2A2A"

  # ── Structure ─────────────────────────────────────────────────────────────
  # The shipped hairlines (web-tokens.css), half a step quieter than the
  # gray-400 / gray-500 ladder steps used for hover and hand-built edges.
  border: "#262626"
  border-strong: "#3D3D3D"

  # ── Text — three tiers, all AA or better on their own canvas ──────────────
  # The third tier is the ladder step itself: text-gray-800.
  foreground: "#EDEDED"
  muted-foreground: "#A1A1A1"

  # ── Primary action — inverts with the theme ───────────────────────────────
  primary: "#EDEDED"
  primary-foreground: "#0A0A0A"
  accent: "#1F1F1F"
  accent-foreground: "#EDEDED"
  accent-hover: "#CCCCCC"

  # ── Semantic status ───────────────────────────────────────────────────────
  # Every status hue is checked as text on its own canvas. Dark values are
  # lifted and light values are darkened so both sides clear AA.
  success: "#10B981"
  warning: "#F59E0B"
  destructive: "#FF6166"
  info: "#52A8FF"

  # ── Domain-specific ───────────────────────────────────────────────────────
  agent: "#38BDF8"

  # ── Platform brand identifiers ────────────────────────────────────────────
  beehiiv: "#FCD34D"
  bluesky: "#0085FF"
  devto: "#0A0A0A"
  discord: "#5865F2"
  facebook: "#1877F2"
  fanvue: "#6C63FF"
  ghost: "#15171A"
  hacker_news: "#FF6600"
  instagram: "#E1306C"
  linkedin: "#0A66C2"
  mastodon: "#6364FF"
  medium: "#00AB6C"
  notion: "#000000"
  pinterest: "#E60023"
  product_hunt: "#DA552F"
  reddit: "#FF4500"
  shopify: "#96BF48"
  slack: "#4A154B"
  snapchat: "#FFFC00"
  telegram: "#26A5E4"
  threads: "#000000"
  tiktok: "#FE2C55"
  twitch: "#9146FF"
  twitter: "#1DA1F2"
  whatsapp: "#25D366"
  wordpress: "#21759B"
  youtube: "#FF0000"

typography:
  # Every size ships with its own leading. Leading is a token, not a per-
  # component guess — inconsistent leading makes a dense dark UI feel
  # unreadable long before contrast does.
  caption:
    fontFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: 11px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: "0.18em"
  label:
    fontFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: "-0.011em"
  body-md:
    fontFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: "-0.011em"
  body-lg:
    fontFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: 15px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: "-0.011em"
  lede:
    fontFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: "-0.011em"
  heading-sm:
    fontFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: 18px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: "-0.02em"
  heading-md:
    fontFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: "-0.02em"
  heading-lg:
    fontFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: 24px
    fontWeight: 600
    lineHeight: 32px
    letterSpacing: "-0.02em"
  headline-display:
    fontFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: 30px
    fontWeight: 600
    lineHeight: 40px
    letterSpacing: "-0.02em"
  editorial:
    fontFamily: 'Fraunces, Georgia, "Times New Roman", serif'
    fontSize: 36px
    fontWeight: 400
    lineHeight: 40px
    letterSpacing: "-0.02em"
  app-mono:
    fontFamily: '"SF Mono", SFMono-Regular, Consolas, Menlo, monospace'
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px

rounded:
  none: 0px
  xs: 2px
  sm: 4px
  md: 6px
  lg: 8px
  xl: 10px
  2xl: 12px
  3xl: 16px
  full: 9999px
  card: 8px

spacing:
  base: 4px

components:
  # Labeled controls snap to 32 / 36 / 40px. A named 28px micro scale is
  # reserved for icon-only controls in genuinely dense chrome such as table
  # row actions and compact rails; it is never used for a labeled button.
  button-micro:
    backgroundColor: transparent
    textColor: "{colors.muted-foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: 28px
  button-default:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: 32px
  button-default-hover:
    backgroundColor: "{colors.accent-hover}"
    textColor: "{colors.primary-foreground}"
  button-secondary:
    backgroundColor: "{colors.tertiary}"
    textColor: "{colors.foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: 32px
  button-ghost:
    backgroundColor: transparent
    textColor: "{colors.muted-foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: 32px
  button-ghost-hover:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.foreground}"
  button-destructive:
    # Tinted, not solid: the hue at /10 over the surface with a /20 border.
    backgroundColor: "{colors.card}"
    textColor: "{colors.destructive}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: 32px
  button-medium:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.md}"
    height: 36px
  button-large:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.md}"
    height: 40px
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    typography: "{typography.body-md}"
    rounded: "{rounded.card}"
  card-nested:
    backgroundColor: "{colors.tertiary}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
  stat-card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.card}"
  dialog:
    backgroundColor: "{colors.elevated}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.xl}"
  popover:
    backgroundColor: "{colors.elevated}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
  dropdown-menu:
    backgroundColor: "{colors.elevated}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
  dropdown-item:
    backgroundColor: transparent
    textColor: "{colors.muted-foreground}"
    rounded: "{rounded.sm}"
    height: 32px
  dropdown-item-active:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.foreground}"
  row-hover-on-card:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-foreground}"
    rounded: "{rounded.sm}"
  tooltip:
    backgroundColor: "{colors.elevated}"
    textColor: "{colors.foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
  input:
    backgroundColor: "{colors.tertiary}"
    textColor: "{colors.foreground}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: 32px
  input-placeholder:
    backgroundColor: "{colors.tertiary}"
    textColor: "{colors.gray-800}"
  select:
    backgroundColor: "{colors.tertiary}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    height: 32px
  sidebar:
    backgroundColor: "{colors.menu}"
    textColor: "{colors.muted-foreground}"
  page-menu:
    backgroundColor: "{colors.menu}"
    textColor: "{colors.muted-foreground}"
  table-head:
    backgroundColor: "{colors.card}"
    textColor: "{colors.gray-800}"
    typography: "{typography.caption}"
  table-row-hover:
    backgroundColor: "{colors.gray-300}"
    textColor: "{colors.foreground}"
  divider:
    backgroundColor: "{colors.border}"
    height: 1px
  divider-strong:
    backgroundColor: "{colors.border-strong}"
    height: 1px
  scrollbar-thumb:
    backgroundColor: "{colors.gray-400}"
    rounded: "{rounded.full}"
  skeleton:
    backgroundColor: "{colors.gray-200}"
    rounded: "{rounded.md}"
  disabled-control:
    # No paired background on purpose: gray-600 is 3.15:1 on the card plane and
    # is exempt from AA precisely because it must read as unavailable.
    textColor: "{colors.gray-600}"
    rounded: "{rounded.md}"
  disabled-control-surface:
    backgroundColor: "{colors.gray-100}"
    rounded: "{rounded.md}"
  icon-muted:
    backgroundColor: "{colors.card}"
    textColor: "{colors.gray-700}"
    size: 16px
  badge-default:
    backgroundColor: "{colors.tertiary}"
    textColor: "{colors.muted-foreground}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
  badge-success:
    backgroundColor: "{colors.card}"
    textColor: "{colors.success}"
    rounded: "{rounded.full}"
  badge-warning:
    backgroundColor: "{colors.card}"
    textColor: "{colors.warning}"
    rounded: "{rounded.full}"
  badge-info:
    backgroundColor: "{colors.card}"
    textColor: "{colors.info}"
    rounded: "{rounded.full}"
  badge-destructive:
    backgroundColor: "{colors.destructive}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.full}"
  badge-agent:
    backgroundColor: "{colors.card}"
    textColor: "{colors.agent}"
    rounded: "{rounded.full}"
  workspace-composer:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.xl}"
  workspace-overlay:
    backgroundColor: "{colors.elevated}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.2xl}"
  canvas-page:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
  canvas-plane:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
  fill-selected:
    backgroundColor: "{colors.gray-300}"
    textColor: "{colors.gray-1000}"
  border-hover:
    backgroundColor: "{colors.gray-500}"
    height: 1px
  text-secondary-sample:
    backgroundColor: "{colors.background}"
    textColor: "{colors.gray-900}"
  text-muted-sample:
    backgroundColor: "{colors.background}"
    textColor: "{colors.gray-800}"
  fill-hover:
    backgroundColor: "{colors.gray-200}"
    textColor: "{colors.gray-1000}"
  surface-raised:
    backgroundColor: "{colors.gray-100}"
    textColor: "{colors.gray-1000}"
  platform-beehiiv:
    backgroundColor: "{colors.beehiiv}"
  platform-bluesky:
    backgroundColor: "{colors.bluesky}"
  platform-devto:
    backgroundColor: "{colors.devto}"
  platform-discord:
    backgroundColor: "{colors.discord}"
  platform-facebook:
    backgroundColor: "{colors.facebook}"
  platform-fanvue:
    backgroundColor: "{colors.fanvue}"
  platform-ghost:
    backgroundColor: "{colors.ghost}"
  platform-hacker_news:
    backgroundColor: "{colors.hacker_news}"
  platform-instagram:
    backgroundColor: "{colors.instagram}"
  platform-linkedin:
    backgroundColor: "{colors.linkedin}"
  platform-mastodon:
    backgroundColor: "{colors.mastodon}"
  platform-medium:
    backgroundColor: "{colors.medium}"
  platform-notion:
    backgroundColor: "{colors.notion}"
  platform-pinterest:
    backgroundColor: "{colors.pinterest}"
  platform-product_hunt:
    backgroundColor: "{colors.product_hunt}"
  platform-reddit:
    backgroundColor: "{colors.reddit}"
  platform-shopify:
    backgroundColor: "{colors.shopify}"
  platform-slack:
    backgroundColor: "{colors.slack}"
  platform-snapchat:
    backgroundColor: "{colors.snapchat}"
  platform-telegram:
    backgroundColor: "{colors.telegram}"
  platform-threads:
    backgroundColor: "{colors.threads}"
  platform-tiktok:
    backgroundColor: "{colors.tiktok}"
  platform-twitch:
    backgroundColor: "{colors.twitch}"
  platform-twitter:
    backgroundColor: "{colors.twitter}"
  platform-whatsapp:
    backgroundColor: "{colors.whatsapp}"
  platform-wordpress:
    backgroundColor: "{colors.wordpress}"
  platform-youtube:
    backgroundColor: "{colors.youtube}"
---

## Overview

Genfeed.ai is a theme-aware, dark-first, information-dense product surface. Users
choose System, Light, or Dark; System is the default and stays stored as System so
later OS changes keep applying.

One idea holds the whole system together: **a single ten-step neutral ladder, where
step N does the same job in both themes.** Cards use `card` in both themes.
A border is the `border` token in both. Because the *roles* are
parallel, a component is authored once and never branches on theme — and the light
theme is not a second design to maintain, it is the same design with the ladder
turned over.

The dark canvas is pure black (`#000000`). Cards and the page menu share
`#060606` with hairline borders defining their edges. Primary text stays at
`#EDEDED` to keep glyph edges from blooming on black at 14px.

The YAML block above records the **Dark reference**. Light values live in the same
token source, at the same step names.

## Colors

### Theme contract

`packages/ui/src/core/scales.ts` holds the ladder; `packages/ui/src/core/colors.ts`
maps semantic roles onto it. Those two files generate
`packages/ui/web-tokens.css`, which every web surface imports, and project into
`packages/ui/src/semantic/mobile.ts`, `packages/ui/src/semantic/web.ts`, and
`packages/ui/src/static/surface.ts` for native, extension, and standalone-HTML
targets. Nothing else may define a colour.

Only resolved `light | dark` values are written to rendered theme attributes. The
public marketing website (`apps/marketing`) is locked to Dark and does not follow the
OS or expose an Appearance control.

### The ladder

Ten steps, each with one job. Pick a step by the job, never by how the swatch looks.

| step | job                                     | dark      | light     |
|------|-----------------------------------------|-----------|-----------|
| 100  | subtle fill · raised surface            | `#0A0A0A` | `#F5F5F5` |
| 200  | nested fill · hover on a raised surface | `#1F1F1F` | `#EDEDED` |
| 300  | active / selected fill                  | `#2A2A2A` | `#E3E3E3` |
| 400  | border                                  | `#333333` | `#D9D9D9` |
| 500  | border strong · hover border            | `#4A4A4A` | `#C2C2C2` |
| 600  | disabled foreground                     | `#666666` | `#A3A3A3` |
| 700  | muted icon                              | `#808080` | `#8F8F8F` |
| 800  | placeholder and muted text              | `#949494` | `#737373` |
| 900  | secondary text                          | `#A1A1A1` | `#525252` |
| 1000 | primary text                            | `#EDEDED` | `#171717` |

**Steps 100–500 are surfaces and edges. Steps 800–1000 carry words. Nothing below
800 is allowed to carry words**, and 600/700 exist only for disabled states and
icons.

Every step has a translucent twin — `gray-alpha-100` … `gray-alpha-1000` — that
composites to the solid value on the theme's own canvas. Use the alpha step over
media, gradients, and any surface whose colour is not known at author time; use the
solid step everywhere else. They are interchangeable by design.

### Backgrounds

Four planes, one step apart, and no fifth:

1. `bg-background` — the page canvas, and the topbar. The page menu uses
   `bg-menu` — see Shell Layout.
2. `bg-card` / `bg-elevated` — the raised content plane: cards and panels on
   `bg-card` (`#060606` in Dark, white in Light). Overlays
   (dropdowns, dialogs, tooltips) sit on `bg-elevated` (`popover`): `#1A1A1A`
   in Dark so they lift off the card plane, white in Light.
3. `bg-tertiary` / `accent` — one step above the card: fills nested *inside* a
   card, inputs, chips, and the hover state of a row that sits on a card. The
   prompt bar uses `bg-composer`, an opaque fill in both themes: `#181818` in
   Dark, `accent` in Light. Nothing behind the bar shows through it. Suggestion chips keep the solid `accent` fill.
   `accent` is `gray-200` in both themes; `tertiary` is `gray-200` in Light and
   `#1A1A1A` in Dark, half a step below `gray-200` so a filled input stays
   quieter than its hover.
4. `bg-hover` — the hover step (`gray-300`). It is a step above `bg-tertiary`
   specifically so hover stays visible on all three planes beneath it.

The page menu has its own token. `bg-menu` is `#060606` in
Dark and `#F2F2F2` in Light. Only the dark menu shares its fill with cards.

The general rule behind those names: **hover is `+1` step, selected is `+2`.**
Reach for the relative move before reaching for a named token.

A selected row or tile takes the `gray-300` fill and a `gray-700` edge
(`SELECTED_SURFACE_CLASS`), never a `primary` border: that is a white box in Dark.
Chosen accounts and platforms show at full strength and the rest are dimmed. A
selection ring on a picture sits flush, with no offset gap; only focus rings and
colour swatches keep the offset.

### Text

Three tiers, all AA or better against their own canvas:
`text-foreground` (`gray-1000`, 16.9:1 dark / 17.2:1 light),
`text-muted-foreground` (`gray-900`, 7.7:1 / 7.5:1), and `text-gray-800`
(6.5:1 / 4.5:1) for placeholders and the quietest labels.

### Accent

`primary` / `primary-foreground` is the single inverted CTA pair: near-white on
near-black in Dark, near-black on near-white in Light. `accent` is **not** the CTA —
it is the interactive fill (`gray-200`) that hover and selection land on. Always
pair a surface token with its matching foreground token; never hardcode either half.

### Semantic status

Four status colours, each verified as text on its own canvas. Dark values are
lifted and Light values darkened so both sides clear AA:

| role      | dark      | contrast | light     | contrast |
|-----------|-----------|----------|-----------|----------|
| `success` | `#10B981` | 7.80:1   | `#047857` | 5.48:1   |
| `warning` | `#F59E0B` | 9.22:1   | `#A54C09` | 5.77:1   |
| `destructive` | `#FF6166` | 6.74:1 | `#DC2626` | 4.83:1 |
| `info`    | `#52A8FF` | 7.92:1   | `#0060DF` | 5.62:1   |

Dark `destructive` is lifted from `#DC2626` on purpose: that red only reaches 4.1:1 on
`#0A0A0A` and fails AA as text.

Status **fills** are the hue at low alpha over the current surface —
`hsl(var(--success) / 0.12)` with a `/ 0.24` border — never a second opaque token.
There is no `success-subtle`, and there must not be one.

### Domain colors

- **Agent** `#38BDF8` dark / `#0369A1` light — AI agent activity states.

It is checked as text: 9.25:1 on the dark card plane. The previous light
agent blue (`#0284C7`) was 3.9:1 and failed AA.

### Categorical colors

Eight theme-aware hues tell records of different *kinds* apart: content types,
tag categories, asset scopes, workflow node groups. They live in
`packages/ui/src/core/categorical.ts` and ship as `text-categorical-<hue>` /
`bg-categorical-<hue>/10` / `border-categorical-<hue>/20`. Each value is checked
as text on its own canvas (AA in both themes), so one class works in Light and
Dark with no `dark:` pair.

| hue | light | dark |
|-----|-------|------|
| `amber` | `#B45309` | `#FCD34D` |
| `blue` | `#1D4ED8` | `#93C5FD` |
| `cyan` | `#0E7490` | `#67E8F9` |
| `emerald` | `#047857` | `#6EE7B7` |
| `orange` | `#C2410C` | `#FDBA74` |
| `pink` | `#BE185D` | `#F9A8D4` |
| `red` | `#B91C1C` | `#FCA5A5` |
| `violet` | `#6D28D9` | `#C4B5FD` |

Categorical hues identify; they never carry state (that is the status set) and
never paint chrome. Tailwind's built-in hue and neutral ramps (`text-pink-500`,
`bg-zinc-900`) are not used anywhere: `bun run check:design-system` fails on them
(`palette-color`).

### Platform colors

Platform brand colours are identifiers only. Do not use them for layout chrome or
primary actions. They appear on platform icons, connection badges, and analytics
breakdowns.

Marks whose identity is monochrome render in the foreground colour: X, Threads,
and TikTok. TikTok's `#FE2C55` is an accent of its mark, not the mark, and next
to the other platforms it reads as an error. Its token stays for analytics series
only.

## Typography

### Scale

Every size ships with its own leading. Leading is a token, not a per-component
guess; inconsistent leading is what makes a dense dark UI feel unreadable long
before contrast does.

| token              | size | leading | weight | use                                  |
|--------------------|------|---------|--------|--------------------------------------|
| `caption`          | 11px | 14px    | 500    | badges, chips, uppercase micro-labels (0.18em tracking) |
| `label`            | 12px | 16px    | 500    | table cells, button labels, metadata  |
| `body-md`          | 14px | 20px    | 400    | body copy and controls — the default  |
| `body-lg`          | 15px | 24px    | 400    | comfortable reading columns           |
| `lede`             | 16px | 24px    | 400    | intro paragraphs                      |
| `heading-sm`       | 18px | 28px    | 600    | card titles                           |
| `heading-md`       | 20px | 28px    | 600    | subsection headings                   |
| `heading-lg`       | 24px | 32px    | 600    | section headings                      |
| `headline-display` | 30px | 40px    | 600    | page titles                           |
| `editorial`        | 36px | 40px    | 400    | Fraunces serif, editorial covers and long-form article bodies |
| `section`          | 30 / 36 / 48px | 1.08 | 600 | marketing section H2, `-0.02em` (`Heading size="section"`) |
| `display`          | 36 / 60 / 72px | 1.02 | 600 | marketing hero H1, `-0.02em` (`Heading size="display"`) |

`display` and `section` step up at `sm` and `lg`, carry `text-balance`, and render
as `h1` and `h2` by default. They belong to marketing pages; product screens stop
at `headline-display`.

Marketing copy around those headlines uses `Text` roles instead of hand-picked
classes. A role sets its own size, colour and weight; an explicit `color`, `size`
or `weight` prop still overrides it.

| role      | classes                                                    | use |
|-----------|------------------------------------------------------------|-----|
| `eyebrow` | 11px, 500, uppercase, `tracking-label`, `text-muted-foreground` | every small uppercase label; marketing passes `color="gray-800"` |
| `lede`    | 16px → 18px at `md`, 28px leading, `text-muted-foreground`, `text-pretty`; renders a `p` | the paragraph under a marketing headline |
| `meta`    | 12px / 16px, `text-gray-800`                               | captions, dates and fine print in marketing cells |

A line of short facts (`Image  1080×1350  2d ago`) is `MetaLine`
(`@ui/typography/meta-line`): pass `items`, and it drops empty ones, spaces the
rest with a gap instead of a dot and owns the muted `text-xs` style. Add
`isTruncated` for one truncated line and `isInline` to take the surrounding
type. A joined string for a `title`, `aria-label`, toast or export stays a
string.

**11px is a hard floor.** Anything that wants to be smaller wants to be uppercase
instead. Use `text-2xs` (11px/14px); `text-[10px]` is not a size, it is a bug.

Body is 14px, not 13px. The 13px default was the single most common readability
complaint, and one point of size buys more legibility here than any contrast change.

### Tracking

`-0.011em` on body and controls, `-0.02em` on anything 18px and up, `0.18em` on
uppercase micro-labels. `-0.02em` is the floor for negative tracking at every
size; display type does not get tighter. `tracking-tight` is that value and
`tracking-normal` is `-0.011em`. Use those two tokens: the design-system check
fails on any arbitrary `tracking-[-…em]` and on `tracking-tighter`.

`tracking-label` (`0.18em`, the `--tracking-label` token) is the only positive
tracking value. Use it on uppercase micro-labels and nowhere else; lowercase text
is never tracked out. `tracking-wide`, `tracking-wider`, `tracking-widest` and
`tracking-[0.Nem]` fail the design-system check (`off-token-tracking`).

### Weights

Three weights: 400 for reading text, 500 for labels and controls, 600 for headings
and emphasis. Nothing heavier ships. `font-bold`, `font-extrabold` and `font-black`
fail the design-system check (`heavy-weight`); use `font-semibold`.

### Fonts

DM Sans is the product sans and Fraunces the editorial serif, both loaded as
`--font-dm-sans` / `--font-fraunces` with a system stack behind them. Both
are SIL Open Font License files from Google Fonts. DM Sans is pinned at its 14pt
optical size; Fraunces changes shape with size, so large headlines get finer strokes.
Finished pictures and captions can use the same pair: `FRAUNCES`, `DM_SANS` and
`DM_SANS_BOLD` are brand fonts in the renderer.

Fraunces is for editorial covers and the body text of long-form articles (`.gen-article-prose`): no prices, headings, or product chrome. Italic
is not a heading style either — no half-italic accent word in a headline, and no
italic blockquotes. Emphasis comes from weight and colour.

## Layout

### Spacing

4px base. Every gap, pad, and inset is a multiple of it.

### Control sizes

Three heights, and nothing between them: `control-sm` 32px, `control-md` 36px,
`control-lg` 40px. Icons ride along at `icon-sm` 14px, `icon-md` 16px, `icon-lg`
20px, so a label and its glyph stay optically the same weight. In classes that is
`size-3.5`, `size-4` and `size-5`; `check:design-system` flags `size-3` and
`size-6` on Lucide icons. A bare `h-[34px]` on
a toolbar row is always a mistake.

### Border radius

Canonical source is `packages/ui/src/core/radius.ts`, mirrored 1:1 as `--radius-*`
in `packages/ui/web-tokens.css`:

- `none` (0px) — flat surfaces
- `xs` (2px) — smallest chip corners and hairline insets
- `sm` (4px) — menu and dropdown items
- `md` (6px) — buttons, inputs, tooltips, selects, dropdown panels
- `lg` (8px) — toasts and overlay panels
- `xl` (10px) — dialogs, command palette, composer
- `2xl` (12px) — large modals and workspace overlays
- `3xl` (16px) — oversized media and promo surfaces
- `full` (9999px) — badges, pills, avatars, circular controls
- `card` (8px) — cards and media tiles

**Concentric rule:** a child's radius is never larger than its parent's. Something
inset by a single padding step takes the step *below* its parent, or the inner
corner bulges.

Conversation workspace geometry uses two scoped aliases —
`--radius-workspace-composer` (`xl`, 10px) and `--radius-workspace-overlay`
(`2xl`, 12px) — applied only inside `[data-workspace-shell="true"]`. The shell's
own columns are square.

## Elevation & Depth

### Shadows

Depth is two things stacked, never one: a **hairline edge** that defines the shape,
and a **two-layer shadow** — a tight direct layer that grounds the element plus a
wide ambient layer that separates it from the plane below. A single blurry
`box-shadow` reads as a smudge, especially on a near-black canvas.

Elevation is themed. Dark runs darker shadows and leans harder on the hairline,
because a shadow cast on `#0A0A0A` has nowhere to go; Light runs the same geometry
at a fraction of the opacity. Values live in `packages/ui/src/core/elevation.ts`.

| utility                | composition                                       | use                        |
|------------------------|---------------------------------------------------|----------------------------|
| `shadow-border`        | inset hairline, `border`                          | cards, resting surfaces    |
| `shadow-border-strong` | inset hairline, `border-strong`                   | hover and focus-within     |
| `shadow-dropdown`      | inset hairline + `--shadow-md`                    | menus, popovers, selects   |
| `shadow-dialog`        | inset hairline + `--shadow-lg`                    | dialogs, docked panels     |
| `shadow-tooltip`       | `--shadow-tooltip` (ring + direct + ambient)      | tooltips                   |

A card may carry a CSS `border` *or* an inset hairline; both are legal and they
render identically. The rule is that a raised surface must have **an edge and a
plane shift** — a card that differs from the canvas by 1.09:1 and has no edge is
invisible, which is exactly what the previous `#080808`-on-`#030303` card was.

The docked composer uses the shared `PROMPT_BAR_SURFACE_CLASS` for its fill,
border and radius. The fill is opaque, so content never shows through the bar.
Collapsed Studio keeps its inset fill only in Light. The shell has no shadow or
blur and never changes size or animates on its own.

A scroll area between a header and a footer carries `scroll-fade-y`: its first
and last 32px fade out, so no row or line is sliced by either edge. The top fades
only once the area is scrolled, and the scrollbar stays opaque. An area with
sticky headings of its own uses `scroll-fade-bottom`. Under the page header
`ScrollFadeStrip` draws the same fade, inside the element that scrolls. Each
utility also sets the matching bottom padding, so the last item is fully readable
at the end of the scroll; do not add another bottom padding. The footer sits
below the scroll area, never over it, and paints no fade of its own.

Reserve plain `border` for structural dividers (the shell panel's outline, the
lines between sidebar, page and side panel, header separators) where there is no
elevation to express.

### Focus

One focus treatment product-wide: `--focus-ring` paints a 2px gap in the canvas
colour and then a 2px ring in `--ring`, so the ring survives on any surface —
including one whose background already matches the ring colour. The ring is
monochrome; focus is not a place to introduce hue.

**A text field never draws the ring.** Input, Textarea, Searchbar, Select and the
pickers show focus by lifting the border to `foreground/50`
(`fieldFocusClassName` in `@ui/primitives/field-control`); there is no gap, no
offset and no outline around the field. `check:design-system` flags
`field-focus-ring` on a field element that adds a ring back.

**Field size and chrome are props, not classes.** Input, Textarea and
SelectTrigger take `size`: `md` (the 32px default), `sm` (same height, compact
type), and on Input `lg` (40px) and `touch` (44px below `md`, for a phone-first
form). `variant="bare"` (Input, Textarea) drops the border and fill inside a
shell that draws them; `variant="ghost"` (SelectTrigger) hides them until hover.
Text stays 16px below `md` at every size.

In code the ring is `focusRingClassName` from `@ui/primitives/focus-ring`
(`focus-visible:ring-2 ring-ring ring-offset-2 ring-offset-background`).
Controls that sit flush in a clipped row, such as accordion triggers, tab panels
and switcher rows, use `focusRingInsetClassName` instead. Primitives already
apply it, so a call site never hand-rolls `focus:ring-*` or an outline offset.
`check:design-system` flags `off-contract-focus-ring`.

## Screen rules

- Build from the shared components in `packages/ui` and the blocks nearby screens already use. If one
  is missing, add it there, not inside a feature.
- One modal at a time. A further step replaces the modal's content and has a Back button.
- No cards or boxes inside boxes, and no two tables of the same records on one page.
- Compare the finished screen with a neighbouring one before opening the PR.

## Components

Standalone MCP previews bundle the existing shared React components and shared
Tailwind styles. They use the same `Card`, controls, typography, media players,
and dialog as the product, with DM Sans served from an allowed origin for sandboxed hosts. Consumer
styles describe layout; visual components remain owned by `packages/ui`.

### Button

Semantic hierarchy: `default` (the one primary action on a surface) · `secondary`
(ordinary neutral actions) · `ghost` (toolbar and icon-only chrome) · `destructive`
(dangerous actions only, tinted: the hue at `/10` with a `/20` border) · `link`
(inline navigation) · `overlay` (controls drawn on top of media, on a fixed dark
translucent fill) · `unstyled` (internal composite primitives only).

All styled variants use `rounded-md` (6px) and `control-sm` (32px) by default.
Sizes: `default`, `sm` and `xs` are all 32px and differ only in padding; `lg` is
36px; `xl` and `public` are 40px (`public` is the uppercase marketing CTA);
`icon` is a 32px square; `micro` is the 28px icon-only control from the
components scale.
`white`, `black`, `generate`, `soft`, `outline-white`, and `outline` are not button
variants; pick the semantic role instead. Ghost is the standard for toolbar and
topbar icon actions: transparent, no border, `hover:bg-hover`.

Prompt-bar triggers use the shared `Button` directly: `ButtonSize.ICON` for
icon-only controls and `ButtonSize.SM` for labelled controls. Neutral triggers
use `GHOST` without background, border or hover overrides. Do not build a styled
trigger by combining `UNSTYLED` with `buttonVariants`; icon-only mode must not
inherit a text button's asymmetric icon padding.

Button labels are a verb or a verb plus a noun, one or two words: `Publish`,
`Connect Agent`, `Create`. No `to`, `and`, `a`, `the` or `your`. Product buttons render
in Title Case through the primitive's `capitalize` class, so do not type small words
in a label. When the target is a platform, show its icon (`getPlatformIcon`, `size-4`)
next to the verb instead of writing its name, and keep the full phrase in `ariaLabel`
(`Publish to LinkedIn`). If dropping a small word changes the meaning, reword the label
(`Get Scale`, not `Upgrade to Scale`).

### Card

`bg-card` plane with an edge — `shadow-border` (`default`) or a `border-border`
CSS border (`bordered`). Hover lifts the edge to `shadow-border-strong` (or
`border-border-strong`) and nothing else — no hover fill, no second edge stacked on
the first. Stat cards tint with `bg-{color}/5`. Cards are `rounded-card` (8px, the content
panel's radius), and so are media tiles: a Library or Studio thumbnail is a card whose body is
the media. Every card surface renders through `@ui/card/Card`; a hand-written
`rounded-card bg-card shadow-border` string is a fork of it.

Card anatomy: an output-type icon, a title, one line of known facts (empty fields
are omitted, never shown as "Set…" placeholders), and **one visible primary
action**. Every other action — including every destructive one — lives in the
overflow menu. An overflow item that navigates is a real link (`href`), never a
command that pushes a route, so open-in-new-tab and copy-link keep working. Nothing inside a card gets its own filled box; use type and spacing,
not a nested `bg-tertiary`/`bg-muted` panel.

### GridFrame

`GridFrame` → `GridFrameRow` → `GridFrameCell` is the marketing grid: one
`border-border` plane split by 1px rules, with a 9px `+` crosshair on each outer
corner from `sm` up (decorative, `aria-hidden`). Rows take `columns` 1–4 and stack
to one column on phones; dividers are real 1px borders, never a `gap-px` over a
tinted background. Cells are flat `bg-background` planes with `padding`
`none | sm | md | lg`; an `isInteractive` cell gets `hover:bg-card` and nothing
else. Inside a GridFrame a cell is the surface: never nest a `Card` in one.

### WindowFrame

`WindowFrame` frames a product screenshot or live UI as a default card surface
with a 32px chrome bar: three `bg-gray-500` dots, a mono `text-2xs` label and an
optional `trailing` slot. `isMonument` rounds a hero-scale window to
`rounded-2xl`; `caption` renders a `figcaption` under it. The chrome is neutral.
Colour inside the window still enters only through the four doors (see Color Entry).

### Schematic

`Schematic` is a dot-grid canvas (`--border` dots on a 16px pitch) for drawing
how the product works. `SchematicNode` is a default card surface with `p-3`;
`isActive` lifts it to `shadow-border-strong`. `SchematicConnector` is a 1px wire
with a 2.5px dot at each end, horizontal or vertical, solid or `isDashed`, drawn in
`border-strong` and in `foreground` when `isActive`. The active path is shown with
contrast, not hue; colour still enters only through the four doors.

### Collections

A collection is any page or section that lists many records. Pick its shape by
what the viewer came to do, not by habit. The building blocks live in
`@ui/collection` and compose the existing `PageSection`, `ListRow`, `ViewToggle`,
`HorizontalCarousel`, and `Card` primitives.

**Content type decides the default view.**

| Collection | Default | Why |
|------------|---------|-----|
| Visual-first — media, generated outputs, workflow templates, trend media, video thumbnails | grid or masonry | the image is the identifier |
| Text-first — agents, workflows, posts, campaigns, projects, catalogs | list, with a grid toggle | cards force a zig-zag scan; a list reads top to bottom |

The viewer's choice persists per surface as a local preference
(`useCollectionViewPreference`). Loading skeletons mirror the active view.

**Intent sections, in this order.** A page with more than one reason to visit
splits into sections; a page with one reason renders only **All**.

1. **Needs you** — failed, paused, overdue, or awaiting-approval items, each with
   one inline resolving action.
2. **Yours / Recent** — items the viewer already knows, as compact one-line rows.
3. **Discover / Most used** — wide cards that preview the output, in a
   `HorizontalCarousel` that never auto-advances.
4. **Browse by type** — type tiles that filter **All**.
5. **All** — the complete collection, list by default.

Studio Clips and Editor use project thumbnails in **Recent**: show only the
three most recently updated projects in a single row of preview cards. Use
`CollectionCarouselSection` so narrower panels scroll horizontally instead of
adding a second row. **All projects** keeps its independent list/grid preference.

A section with zero items renders nothing — no heading, no empty card. The page's
own empty state appears only when every section is empty. A section whose request
fails shows its own error; the other sections stay interactive.

**One toolbar row, no filter sidebar.** Search, Type/Category dropdowns, sort, and
the view toggle share one row. Active filters appear beneath it as removable chips.

Workflow templates are the one exception. Their categories sit in a left column
of sidebar rows with counts, stacked above the templates on narrow pages, and
replace both **Browse by type** tiles and a category filter. Each template is a
masonry tile: its output at its own aspect ratio, with the title on the picture
and the actions on hover and focus. The description and facts open in details.

A short, fixed masonry, such as the agent start page, ends every column on one
line: pass `evenEndMinItems` to `Masonry`. Spare tiles fill the holes first, then
the last tile of each column is cropped slightly. A wall that loads more as you
scroll does not use it.

**Density follows the page column, not the viewport.** Pages render beside the
sidebar (see Shell Layout), which is roughly 300px narrower than the window while
it is open, and narrower again beside the side panel. Grid columns therefore
resolve from container queries on the collection itself:

| Panel width | Columns |
|-------------|---------|
| < 640px | 1 |
| ≥ 640px | 2 |
| ≥ 960px | 3 |
| ≥ 1280px | 4 |

Cards use `gap-4`, stat tiles `gap-3`, media masonry its own 8px gutter. No
collection uses `gap-6`, and no collection picks columns from `sm:`/`md:`/`lg:`
viewport breakpoints. `CollectionGrid` (`@ui/collection/CollectionGrid`) owns
this ladder: pass `maxColumns` (2–4), `density="tile"` for stat or type tiles,
and `as="ul"` when the children are list items. Don't rebuild it with `grid-cols-*`.

**Record detail pages** follow the same economy: one primary action in the header
with the rest in overflow, known facts on one line with an "All details"
disclosure for the remainder, a **Needs you** block above everything else, and one
activity timeline with a single filter instead of a tab per record type.

### Tables

`AppTable` (`@ui/display/table/Table`) is the one table. Its column header earns
its place only where it tells the viewer something.

- **One or two columns that read for themselves** (a post and its status, an
  account, a link and its host, a setting and its value): pass `hideHeader`. The
  header row stays in the page for screen readers and a select-all checkbox
  stays visible. Sorting then has no header to live on, so order is a **Sort**
  facet in the Filters menu, over the whole list rather than the loaded page.
  Status is a filter facet, never a sorted column.
- **Records with several columns, and numeric reports**: keep the header. It
  carries the meaning and the sort.
- **Long tables pin their header.** Every page has a sticky page header, which
  publishes its height as `--pinned-topbar-height`. A table with more than 10
  rows sticks its column header right under it while the rows scroll
  (`isHeaderPinned` forces the choice). Sticky needs a wrapper that does not
  scroll, so a table whose columns do not fit its width keeps its horizontal
  scroll and an unpinned header instead of clipping columns.

### Input

`bg-tertiary` fill (one step above the card it sits on), `border-border`, 32px tall,
`rounded-md`, `body-md` type. Placeholders use `text-gray-800`, never
lower. Focus lifts the border to `foreground/50` and draws no ring.

### Inline message

One line of status, help or error copy (a form error, "Saving…", a hint under a
control, a quota warning) is `InlineMessage` from `@ui/primitives/inline-message`.
`tone` is `error`, `warning`, `success`, `muted` or `default`; `size` is `sm`
(default) or `xs`. The live role follows the tone: `alert` for `error`, `status`
otherwise, and `role="none"` for static help already wired through
`aria-describedby`. `as="span"` keeps it inline inside a row of other text.
`className` is for layout only. A notice with a title or actions is `Alert`; a
whole empty or loading region is `EmptyState` or `Loading`. `Field` renders its
help, description and error through it. A `<p>` or `<span>` with
`role="alert|status"` or a `text-destructive|warning|success` tone fails the
`inline-messages` hand-built guard.

### Dropdown

`bg-elevated` panel with `shadow-dropdown`. Items are `rounded-sm` (4px), at least
32px tall, `body-md` type, inset `mx-1` from the panel edge, and hover to
`bg-hover` (`gray-300`, two steps above the elevated panel so it reads). Popovers use
the same overlay surface — never `bg-hover`, never the page canvas.

### Shell Layout

From `md` the window is up to three columns: the menu (the sidebar), the page and,
while it is open, the side panel. Each runs from the top of the window to the
bottom and reaches the window's edges. There is no box around them and no gutter:
the menu's `bg-menu` tone and a single 1px `border-border` line tell them apart.
Below `md` the page fills the screen under one top bar with a bottom line.

Each column starts with its own 48px header row (a 32px control plus 8px on each
side), all level, with no line below:

- **Menu:** the sidebar toggle, back and forward (desktop client only) and Search,
  8px from the edge or after the macOS traffic lights. They stay at the same x
  when the sidebar closes and then start the page's row. The brand and
  organization switcher has the next row; with the sidebar closed it follows
  Search.
- **Page:** the breadcrumb, then credits, apps and sync at the end. The breadcrumb is
  the way back from a detail page, so the page has no Back button of its own.
- **Side panel:** its tabs and a plus button, then full width and the panel
  toggle. Nothing else goes in this row: titles and actions belong to the tab's
  body. The toggle keeps the window's corner whether the panel is open or shut;
  shut, it carries the dot for unread notifications.

On phones the one top bar holds the menu button, the switcher, the page's
controls and the panel toggle. It has no breadcrumb, so a detail page links to its parent
above its title, or first in the pane's header row. The page's buttons fill the
title's row, and the tabs, Filters and the date range share the next one. The topbar element is a clear strip over the columns'
header rows, so a control under it needs `pointer-events-auto`. A side panel's
header uses `SHELL_PANEL_HEADER_CLASS`, which keeps room for the two buttons.

The sidebar sits on `bg-menu`, one step off the page. It is 280px wide, resizes
between 220px and 420px by drag or keyboard, and keeps its width per device.
Closed, it takes no width and its divider goes with it.

The side panel opens on the right behind a `border-l`, and the page keeps clear of
it. It resizes too, and full width gives it the whole page area. It is one per
window, on every page, Admin and the Agent included; a page never draws a right
column of its own. On phones it is a drawer with the same tabs.

- **Tabs** (`ClosableTabs`): only the tab in front shows its name and a close
  button. The others are icons, named by a tooltip and to screen readers. It is
  the one tab row in the app; views of the same thing on a page stay a
  `SegmentedControl`.
- **Details** comes first and is what the page has selected, under its name. A new
  selection replaces it. A page registers it with `ContextSidebarPanel`. A record
  with several views (a post: Post, Schedule, Checks, Performance) registers them
  with `SidebarViews`: each is a tab in place of Details, then a divider, and
  closing any of them closes the record. There is no second header row: nothing
  repeats the name, and actions sit in the body.
- **Output** takes the place of Details on an open Clipper, Motion or Turbo project
  (`ConversationOutputPage`). The page is the conversation, with its title and
  controls after the breadcrumb in the page's header row. Output opens with the
  project, half the window wide, and has no close button: the panel toggle hides
  and shows it. Below 1280px it starts hidden.
- **Chat, Assets, References, Post, Storyboard, Workflow Runs and Notifications**
  open from the list behind the plus button, one of each. They stay open between
  pages of the same organization and brand, and never show another brand's. A tab
  that is not in front loads nothing, except Chat, which keeps its draft and
  running work.
- An entry of the list that cannot be used stays in it, disabled, with the reason.

From `md` the page owns scrolling, so `sticky top-0` inside a page sticks right
below the page's header row. Every route starts at the top of the page scroll.
Every page starts with `PageHeader`, pinned from `md`: the title and actions, with
the main button last, then a second row for search and filters on pages that have
them. Below `md` the document scrolls under a fixed topbar, the header scrolls
with the page, and the sidebar opens as a drawer from the left.

**Focus on shell chrome is a quiet fill.** Sidebar rows, the topbar switcher and icon
buttons, the sidebar toggle and switcher menu rows mark keyboard focus with
`SHELL_CHROME_FOCUS_CLASS` (`focus-visible:bg-accent`, no ring, no offset, no
browser outline). After a menu closes with Escape, focus returns to its trigger,
and the 2px white ring stayed there until the next click (issue #11310). The ring
stays for buttons, links and other non-field controls in content.

### Sidebar

The app's one navigation column (see Shell Layout). Below its header row and the
brand and organization switcher, from the top:

1. Assistant, the app's home, with the Genfeed mark as its icon. It is always first and
   cannot be unpinned or moved. Then the pages the person keeps, in their order. Approvals,
   Library, Calendar and Analytics come first and are kept by default; the rest
   follow the registry. Approvals carries the number of pieces waiting for a yes or
   a no in the open brand, and the menu stays in place while it is open. Opening a
   page never changes these rows. A kept page shows an unpin button on hover.
2. More, a popover beside the menu (under it in the phone drawer) with the pages
   that are not kept, by name, each with a pin on hover. It is highlighted while one
   of them is open. Customize sidebar, at its end, replaces 1 and 2 in place with
   every page: a round checkbox, its name and a drag handle, until Done.
3. The body: the threads, under a header with Search, Filters and New thread as icons,
   then one scrolling list ordered by Needs you, Working, Ready
   for review, then the rest. Each row names its own status. Filters also holds
   Row size, either Large (default) or Compact, saved on this device.
   Snoozed and Resolved hold the bottom, closed, each a full-width
   row with its count and chevron, while the rest scrolls.
4. The foot: the account, with its avatar and name, then Settings. The account
   menu carries credits, the settings scopes, Connectors, the Mac app, Admin for
   superadmins, and Sign out.

The switcher is one control: the brand's picture and name with the organization
under it, or the organization with "All brands". Its menu lists the organizations,
then the brands. What a list can do sits as icons beside its title (New
organization; New brand and Manage brands), never as rows at the end, and what a
row can do shows on hover. In the top bar it is one line. Admin and the personal
settings pages have no switcher.

Space separates these parts, not lines. Search opens in place of the Threads
header and folds away once it is empty and loses focus, or on Escape. Signed out,
the pages under More show a lock and lead to sign in.

A page with its own menu replaces 1 to 3: Back on top, then the section's name,
its action and its items. Back returns to the main menu. Back and More use
`SIDEBAR_ROW_CLASS`, the same row as the pages.

A thread row (`ThreadListRow`, `pictureSize="lg"`) starts with a 56px picture: the
latest thing the thread made, its brand's logo when it made words only, or the
initials of its title. A spinner covers the picture while the thread works, and a
dot marks one that needs the person or failed. Beside it are the title and its
time, then the status as a small icon and a word in its color, then the preview, a
line each. An idle thread shows only its preview, if it has one. Other lists use
the 32px picture, with the status and the preview on one line. On hover or focus
a checkbox takes the picture's place and the menu takes the time's. Touch keeps
the picture, the time and the menu in view; Select in the menu brings the
checkboxes. A row without a picture keeps its status icon in front.

Kept pages and their order are stored per device. The pages scroll on a short screen, so the body
and the foot stay in reach. In Admin the pages are Back to app and the admin
categories, and the body is the open category's menu. The phone drawer holds the
same sidebar with Search on top, and closes once a link is followed.

Rows are `MenuItem` or `ThreadListRow`: transparent at rest, `bg-foreground/5` on
hover and when active, and `text-foreground` when active. Library and Workspace
show a dot for new items and Messages shows its unread count. More shows a dot
while a page that is not kept has something unread. Zero counts stay hidden, and a
locked page shows a lock in place of its icon.

Empty chat actions use shared Card controls in a compact grid, with the same icons
as their matching features.

The Agent composer keeps one row at every width: `+` on the left; the picker, mic
and Send on the right. The picker is the only setup control. It shows the logo of
what runs the conversation, the model, and the thinking level, and its panel holds
the rest. Never add another chip to the row.

**Shortcuts.** On the web, `G` followed by `1`–`9` within one second; in the
desktop client, `⌘1`–`⌘9`. Numbers follow the daily pages in registry order,
whether or not they are kept, so a number never moves when someone hides a page.
The other pages and Admin are not numbered. Typing into inputs, textareas,
editable content, or menus/dialogs suppresses these shortcuts. The G prefix accepts
physical `KeyG` or a key that types `g`. Digit shortcuts accept physical number-row
and numpad keys across keyboard layouts. Search shows localized “Go to <App>”
commands with the same shortcuts. Only the sidebar at the active viewport
breakpoint registers commands and listeners.

The shared `app-rail.registry.ts` owns page order, groups, visibility flags, active
roots and scoped destinations for links, commands and shortcuts. Navigation emits
`app_rail_navigated` with app identifiers, entry point, and `desktop`/`drawer`
surface, without URLs or tenant/user identifiers.

## Iconography

Trailing chevrons describe what a control will do, not merely that something can
open. The one-question test is: **after the user picks, does the trigger's own
displayed value change?**

| Affordance | Promise | Use |
|------------|---------|-----|
| `ChevronsUpDown` | Replaces the value displayed by the trigger | The brand and organization switcher; Select and combobox triggers; model pickers |
| `ChevronDown` | Reveals commands or content beneath an unchanged trigger | Action and overflow menus, accordions, disclosures, and apply-style filters |

Both use the existing 14 / 16 / 20px icon scale and a muted foreground role.
A value-swap glyph is stable while its popover is open; it does not rotate into a
directional disclosure icon.

A check's score is a `ScoreGauge`: a half circle filled and coloured by its rating,
with the number inside. Checks go one per line, the gauge first and the text beside
it. While there is no score, the gauge is empty and holds the text link that runs it.

Model identity uses a circular provider-logo avatar with a small category icon
badge. The catalog, model-picker rows, hover specs and selected promptbar
controls share the same mark. Provider artwork keeps its original geometry
and fills; category icons use the neutral foreground. Both expose readable
names, and unknown providers show an initial rather than an invented logo.

Status is never encoded by a generic colored dot alone. A status pill renders a
status-specific icon alongside its visible label; the semantic tint reinforces
that meaning but does not carry it. Icon, tint, and canonical status key come from
`packages/ui/src/tokens/status-colors.ts`. A post's status is a `Badge` with
`shape="text"`: the word itself in its colour, with no fill, border or icon. Status chrome does not pulse or glow. Pulse is for live work only (recording, a running
agent); saving, enabled and needs-input states hold still.

## Brand OS Surfaces

Brand OS surfaces are product-led acquisition surfaces, not a visual rebrand. The
public CTA and preview may use campaign-scale composition; the authenticated
review/apply flow stays dense and operational.

### Evidence Labels

Every Brand OS recommendation must be visibly tagged as extracted, inferred,
candidate, or missing. Source-backed colour and voice suggestions can appear in
public previews, but candidate palettes do not become Genfeed product tokens until
accepted into the real token source and reflected in this file.

### Scale Roles

- `product` — 32px control baseline for dense review fields and source rows
- `block` — standard public CTA and preview modules
- `hero` — primary public promise or conversion proof
- `monument` — one large proof artifact per page, used sparingly

Do not use campaign-scale roles inside authenticated settings pages unless the
screen is presenting a single launch artifact.

## Color Entry — Content Is the Accent

Genfeed chrome is a neutral studio: the gallery wall, not the art. The product's
output is inherently colourful, so the interface never competes with it. This is
the studio rationale (Adobe, Figma, Frame.io — neutral chrome so content colour
reads true), not a dev-tool aesthetic borrowed for its own sake.

Colour enters through exactly four doors:

1. **User content** — generated media is the primary colour source. Render it
   borderless and full-bleed wherever possible; chrome recedes behind it.
2. **Platform brand identifiers** — scoped to badges and icons only.
3. **Semantic status** — success/warning/destructive/info, for state, never decoration.
4. **Categorical palettes** — the `categorical-*` hues (see Categorical colors),
   for identifying kinds of record, never chrome.

Everything else — buttons, cards, borders, hovers, focus rings — is grayscale.
Ambient treatments may derive tint *from* focused content (a low-opacity dominant-
colour wash behind a media canvas); chrome never imposes its own hue onto content.

No glow textures: no `box-shadow` halos, spotlight tints, or pulsing glow
animations in chrome.

## Do's and Don'ts

- **Do** pick a ladder step by its job, and move `+1` for hover, `+2` for selected.
- **Do** give every raised surface both an edge and a plane shift.
- **Do** use the alpha ladder (`gray-alpha-*`) over media, gradients, and unknown
  surfaces, and the solid ladder everywhere else.
- **Do** pair every surface token with its matching foreground token.
- **Do** ship a leading token with every size — `text-2xs`, `text-sm`, `text-md`
  all carry their own.
- **Do** snap controls to 32 / 36 / 40 and icons to 14 / 16 / 20.
- **Do** use `--focus-ring` for every focus state.
- **Do** verify System, Light, and Dark whenever application chrome changes.
- **Don't** put words on anything below `gray-800`.
- **Don't** invent opacity stops. Colour modifiers use `/5 /10 /20 /40 /50 /60 /70 /80 /90`
  and nothing else: no `/[0.04]`, no `/72`, no `/35`. Body copy on a tinted
  surface goes up the ladder, not down it. `bun run check:design-system` fails on any
  other stop (`off-ladder-opacity`); `/0` and `/100` are the only endpoints it accepts.
- **Don't** write `text-[10px]`, `text-[11px]`, or any arbitrary size — 11px is the
  floor and it has a name.
- **Don't** add a per-theme override. If a component needs one, the step it picked
  was wrong. The only `dark:` variants in product code are `dark:invert` on
  monochrome logo artwork and the typography plugin's `dark:prose-invert`.
- **Don't** mix Tailwind's built-in `gray-*` with this ladder; the default ramp is
  blue-tinted and is cleared from the theme on purpose.
- **Don't** add opaque status variants — status fills are the hue at low alpha.
- **Don't** use `accent` for a CTA; it is the interactive fill, and `primary` is
  the CTA.
- **Don't** collapse System into its resolved Light or Dark value when persisting.
- **Don't** add new semantic colours without updating this file and the token source.
- **Don't** use large decorative gradients as core product surfaces, or nest cards
  inside cards.
- **Don't** lay a text-first collection out as a wall of equal cards, or give a
  card more than one visible action.
- **Don't** choose collection columns from viewport breakpoints; the page
  column is narrower than the window.
- **Don't** add coloured accents or glow shadows to chrome — colour enters only
  through the four doors above.

## UI Review Checkpoints

For changes to shared controls, empty states, result actions, or motion, apply
[Emil's design-engineering review](https://github.com/emilkowalski/skills/blob/main/skills/emil-design-eng/SKILL.md)
and [Jakub's better-ui review](https://github.com/jakubkrehel/skills/blob/main/skills/better-ui/SKILL.md)
during design and before PR publication. This design contract and existing product
behavior take precedence over conflicting upstream recipes.

Review the actual task in empty, loading, success, and error states, including
keyboard focus, touch, narrow layouts, theme changes, and reduced motion. Use a
Before/After table with source locations and user impact. Mark browser checks that
were not run as unverified; source inspection alone is not visual approval.
