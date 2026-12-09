---
name: video-brand-profile
description: Define and apply a reusable Channel Video Profile V2 (per-format safe zones, signature placement, karaoke captions, audio mastering, ASR dictionary, approval gates) aligned 1:1 with Genfeed Brand OS BrandVideoRules so every recap, Short, cover and thumbnail looks and sounds like one channel. Use before editing or packaging video, or when asked where the logo goes, which caption font to use, or to write a video brand kit.
license: MIT
metadata:
  author: genfeedai
  version: 2.0.0
  short-description: "Define and apply a Channel Video Profile V2 (per-format safe zones, signatures, captions, audio mastering, ASR dictionary, approval gates) aligned with Genfeed Brand OS"
  cover: "https://cdn.genfeed.ai/assets/cards/skills/video-tools.webp"
  tags: video, branding, captions, thumbnails, logo, audio, youtube, tiktok, brand-os
  outputs: json, markdown
  triggers: "video brand profile; channel video profile; where does the logo go; caption font and position; video brand kit; thumbnail style rules; channel visual identity for video; brand video rules"
  references: "{\"ship-shit-show.profile.json\":\"Complete V2 worked example\"}"
---

# Video Brand Profile (V2)

A Channel Video Profile V2 is one structured JSON file that answers every visual, caption, audio, spelling and approval-gate question an editor, captioner, recap builder or thumbnail compositor would otherwise guess. Local workers ([episode-editor](../episode-editor/SKILL.md), [clip-cutter](../clip-cutter/SKILL.md), [thumbnail-compositor](../thumbnail-compositor/SKILL.md)) and platform skills (`youtube-shorts`, `youtube-thumbnail`, `tiktok-video`, `youtube-title`, `youtube-description`) read it first.

## When to use

- Before cutting the first recap, Short, cover or thumbnail for a channel.
- When two exports for the same channel look or sound inconsistent.
- When turning a prose brand kit into exact coordinates, ratios, loudness targets and caption safe boxes.
- When exporting or syncing `BrandVideoRules` from Genfeed Brand OS for local editing.

## Workflow

1. **Collect what already exists.** Brand kit, past exports, approved thumbnails and Shorts, vector mark assets and channel copy rules. Inspect the real files, not prose summaries.
2. **Populate the V2 schema** (below). Record provenance for each value (`approved`, `built` or `proposed`). Never mark a proposal as approved.
3. **Ask only about gaps.** One question per missing decision, with a concrete recommendation.
4. **Save the profile** alongside the channel's edit workspace and reference its `profileVersion` in every render manifest.
5. **Run edits through the approval gates** (`plan` -> `sample` -> `private_upload`) defined in the profile.

## Channel Video Profile V2 Schema

| Top-level block | What it locks |
| --- | --- |
| `profileVersion` | Schema version (`"2.0"`), channel `id`, `label`, `baseline`, handles |
| `colors` | Dark/light surfaces, accent hex, muted text |
| `typography` | Primary display and caption families, weights, max families, fallback rules |
| `signature` | Mark geometry, asset paths per colorway, strict exclusions |
| `formats` | Per-format rules (`landscape_16x9`, `vertical_9x16`, `thumbnail_16x9`, `cover_9x16`, `livestream_16x9`) |
| `audio` | Mastering loudness (`targetLufs`, `truePeakDbtp`, `lra`), `voiceChain`, `musicBed` |
| `asrDictionary` | Proper-noun and product-term spelling corrections applied to transcripts before burn-in |
| `copyRules` | Channel name spelling, title length targets, hooks, hashtags, description footer, forbidden claims |
| `approvalGates` | Ordered review gates before distribution (default: `["plan", "sample", "private_upload"]`) |
| `adapters` | Optional OS/channel extensions (e.g. behind-host matting, procedural/pixel transitions) |

### Per-Format Blocks (`formats.*`)

Define every format the channel ships under `formats`:

- `formats.landscape_16x9` — long-form recaps and full episodes (1920x1080)
- `formats.vertical_9x16` — Shorts / Reels / TikTok clips (1080x1920)
- `formats.thumbnail_16x9` — long-form YouTube thumbnails (1280x720 working, 3840x2160 export)
- `formats.cover_9x16` — vertical Short/Reel covers (1080x1920)
- `formats.livestream_16x9` — live broadcast slates and live archive overlays (1920x1080)

Each format block carries:

- `canvas`: `[width, height]`
- `safeZone`: `{ xMin, xMax, yMin, yMax }` (area clear of platform UI overlays and edge crop)
- `signature`: `{ color, asset, position, sizeRatio, insetXRatio, insetYRatio, sizePx?, x?, y?, anchor? }`
- `captions`: `{ enabled, style, font, fontSize, outlinePx, case, primaryColor, highlightColor, outlineColor, maxWords, safeBox: { xMin, xMax, yMin, yMax } }`
- `transition`: `{ type: "hard_cut" | string, adapter?: string, params?: Record<string, unknown> }`
- Optional format-specific constraints: `durationRangeSec` (e.g. `[45, 90]` for Shorts), `textPolicy` (e.g. `"none"` for text-free long-form thumbnails), `subjectRule`.

### Audio Mastering Block (`audio`)

```json
{
  "audio": {
    "targetLufs": -14,
    "truePeakDbtp": -1.5,
    "lra": 11,
    "twoPass": true,
    "voiceChain": {
      "enabled": true,
      "highpassHz": 80,
      "preLevelLufs": -19,
      "compressor": "threshold=-18dB:ratio=2.2:attack=5:release=80:makeup=1",
      "deesser": true
    },
    "musicBed": {
      "enabled": true,
      "style": "flat",
      "db": -40,
      "fadeIn": 0.5,
      "fadeOut": 1.0,
      "perClipOffset": true
    }
  }
}
```

### ASR Dictionary & Approval Gates

- **`asrDictionary`**: key-value map (`"spoken mishearing": "Canonical Spelling"`) run over word transcripts before caption burn-in and QA so brand names, guest names and product terms never ship misspelled.
- **`approvalGates`**: ordered array of checkpoints. The default is `["plan", "sample", "private_upload"]`:
  1. `plan` — approve edit plan, chapter ranges, clip selections and dry-run audit before full rendering.
  2. `sample` — render one sample clip/chapter plus a 720p review proxy and verify visually/audibly before batching the rest.
  3. `private_upload` — upload as private/draft only; public publishing always requires explicit owner confirmation.

A complete V2 worked example is in [references/ship-shit-show.profile.json](references/ship-shit-show.profile.json).

## Placement Math

Define placement using canvas ratios when scaling across resolutions, or explicit canvas coordinates when a format is locked to one pixel grid:

- Pick a reference canvas (e.g. `1280 x 720`) and convert pixel values:
  - `sizeRatio = sizePx / canvasWidth`
  - `insetXRatio = insetX / canvasWidth`
  - `insetYRatio = insetY / canvasHeight` (or same `insetRatio` against `canvasWidth` for square corner insets)
- On any other resolution of the same aspect ratio, multiply by the target canvas dimensions.
- When a format locks exact coordinates on a fixed render canvas (for example `1680, 96` at `144 px` on `1920 x 1080`), record both the pixel coordinates (`x`, `y`, `sizePx`, `anchor`) and the equivalent ratios so downstream renderers stay exact.
- Keep the signature an exact SVG vector or exported transparent PNG of the vector. Never substitute a font glyph or a cropped screenshot.

## Genfeed Brand OS Alignment (`BrandVideoRules`)

`video-brand-profile` V2 maps **1:1** to Genfeed Brand OS `BrandVideoRules` export:

- Every top-level block (`formats`, `audio`, `asrDictionary`, `approvalGates`, `signature`, `typography`, `colors`, `copyRules`) uses the exact same field names and units as the `BrandVideoRules` JSON exported from a Genfeed Brand OS record.
- This ensures the Genfeed database record and local channel profile files share **one contract** with zero translation drift between cloud workflows and local FFmpeg workers ([episode-editor](../episode-editor/SKILL.md) and [clip-cutter](../clip-cutter/SKILL.md)).
- Platform-specific or hardware-specific effects — such as behind-host neural matting or procedural pixel transitions — are declared under optional `adapters` (channel/OS adapters). Core renderers fall back cleanly to `hard_cut` and standard compositing when an adapter is absent, keeping every profile portable across teams and machines.

## Rules

- The profile is a contract for look, sound and review gates, never permission to publish, spend or upload publicly.
- Never store credentials, private paths or machine-specific filenames inside a profile.
- When a platform specification changes (aspect ratio, file-size ceiling, safe-zone shifts), the platform specification wins; update the profile and bump its version.
- Report technical probe results (LUFS, true peak, stereo balance, safe-zone checks) separately from a human watch-through review.
