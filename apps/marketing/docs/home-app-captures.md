# Homepage app captures

The homepage shows four real screens of the app: Trends, the Ads wall, a post in
draft and a post scheduled. They are screenshots of the running app on one of
our own brands, never drawn or mocked. They live on the CDN at
`assets/site/home/app/` and are referenced from `src/components/home/_assets.ts`
(`HOME_APP_SCREENS`).

## What is captured

| File | Page | Needs |
| --- | --- | --- |
| `trends-dark.webp` | `/<org>/~/discovery/trends` | A niche scan result on the brand's niche |
| `ads-dark.webp` | `/<org>/~/discovery/ads` | An ad scan with ads on the wall |
| `post-draft-dark.webp` | `/<org>/<brand>/publishing/posts/<id>` | An existing post in Draft |
| `post-scheduled-dark.webp` | `/<org>/<brand>/publishing/posts/<id>` | An existing post that is Scheduled |

Each file is a 1440x900 viewport at 2x (2880x1800). The website is dark only, so
only the dark captures are shown; `--themes dark,light` also writes light ones.

The script only opens pages. It creates, edits and schedules nothing, so choose
a post that is already a draft and one that is already scheduled. Use a brand of
our own, and check each screen before it goes up: no customer name, no private
brand and no personal data in view.

## Re-capture

1. Sign in once: `genfeed admin login`. The script reads that session from
   `~/.gf/config.json` and never prints it.
2. From `apps/marketing`:

   ```bash
   bun run capture:home-screens -- --org <orgSlug> --brand <brandSlug> \
     --draft-post <postId> --scheduled-post <postId>
   ```

   Needs `cwebp` on PATH. Files land in `.home-screens/` (ignored by git).
3. Open each file and read it. Update the `alt` and `caption` in `_assets.ts` if
   what is on screen changed.
4. Publish: add `--upload` (needs the `aws` CLI with the `genfeedai` profile).
   This writes to the production CDN, so it needs the owner's go.

The CDN cache lasts a day, so a new capture appears on the page within a day.

## When to re-capture

Whenever the Trends page, the Ads page or the post editor changes how it looks,
and at each release that touches them. A stale screen is a claim the product no
longer backs. Capture again before the release notes name a redesign of one of
these pages.

## Measuring the page

The captures sit below the fold and load lazily, with their size reserved, so
they cannot move the page or be its largest paint. Before and after a change,
run Lighthouse on the production homepage on a mobile profile and compare the
largest contentful paint; note the numbers in the pull request.
