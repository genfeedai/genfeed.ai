# Homepage app captures

The homepage shows four screens of the app: Trends, the Ads wall, a post in
draft and a post scheduled. They are screenshots of the real app UI, rendered
from the code with demo data (a fictional skincare brand called Maison Dune, fictional advertisers),
not a live brand. No customer, private brand or personal data is in them. They
live on the CDN at `assets/site/home/app/` and are referenced from
`src/components/home/_assets.ts` (`HOME_APP_SCREENS`).

## What is captured

| File | Page | Demo data |
| --- | --- | --- |
| `trends-dark.webp` | `/<org>/<brand>/discovery/trends?source=trends` | A niche scan with trends |
| `ads-dark.webp` | `/<org>/<brand>/discovery/ads` | A wall of eight ads (`home-ad-1..8`) |
| `post-draft-dark.webp` | `/<org>/<brand>/publishing/posts/home-post-draft` | One draft post ("Winter glow serum") with one image |
| `post-scheduled-dark.webp` | `/<org>/<brand>/publishing/posts/home-post-scheduled` | The same post, scheduled |

Each file is a 1440x900 viewport at 2x (2880x1800). The website is dark only.

The data lives in `playwright/e2e/readme/capture-readme-assets.spec.ts`
(`HOME_POSTS`, `HOME_ADS`, `HOME_APP_TARGETS`), on top of the shared Playwright
API mocks. Nothing touches a backend. The eight ads and the post thumbnail are
nine distinct, fictional, unbranded skincare product images (no logos, no text),
served from the CDN at `assets/site/home/app/inputs/` as WebP (`ad-1..8`,
`post-1`); the capture fails if one cannot be fetched. The home capture set
serves them by id for `ad-1..8` and `post-1` only. Other images still come from
the marketing posters.

The ads are deliberately mixed shapes so the Ads page, which sizes each tile
from its image's natural aspect ratio, renders a staggered masonry wall with no
two neighbours the same height: `ad-1` 4:5, `ad-2` and `ad-6` 1:1, `ad-3` and
`ad-7` 9:16, `ad-4` 4:3, `ad-5` 16:10, `ad-8` 3:4. They are centre-crops of the
640x800 originals that keep the product in frame. `post-1` stays 4:5.

To regenerate them, generate each image with `codex exec` image generation
(vary product type, background colour and composition, bright and flat-lit),
downscale to 640x800 WebP with `sharp`, then crop to the shapes above with
`sharp`'s `extract`, then upload each file over its CDN key (see Publishing).

## Re-capture

From the repository root:

```bash
bun run build:packages
bun run --cwd packages/contracts build
bun run home:capture-screens
```

Files land in `apps/marketing/.home-screens/` (ignored by git), converted to
WebP. Open each one and read it before it goes anywhere.

If the dev server panics on a page ("Parent client reference not found"), run
it with webpack instead:

```bash
PLAYWRIGHT_APP_COMMAND="cd apps/web && bunx next dev --webpack --port 3000 --hostname ::" \
  bun run home:capture-screens
```

`CAPTURE_DEBUG_API=1` logs the mock targets and every API call the mocks did not
cover.

After a capture, update the `alt` and `caption` in `_assets.ts` if what is on
screen changed.

## Publishing

Upload to `assets/site/home/app/` on the production CDN (`aws` CLI, `genfeedai`
profile). This writes to production, so it needs the owner's typed go.

The CDN cache lasts a day, so a new capture appears on the page within a day.

## When to re-capture

Whenever the Trends page, the Ads page or the post editor changes how it looks,
and at each release that touches them. A stale screen is a claim the product no
longer backs.

## Measuring the page

The captures sit below the fold and load lazily, with their size reserved, so
they cannot move the page or be its largest paint. Before and after a change,
run Lighthouse on the production homepage on a mobile profile and compare the
largest contentful paint; note the numbers in the pull request.
