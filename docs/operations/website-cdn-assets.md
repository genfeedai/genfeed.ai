# CDN website assets

last_verified: 2026-12-18

Website and landing-page art lives under `assets/` on the CDN
(`cdn.genfeed.ai`), built by `cdnAsset()` in
`packages/helpers/src/media/cdn/cdn.helper.ts`. The bucket has no versioning,
so a delete is permanent.

## Rule

- When a website asset is replaced, remove the old file once nothing
  references it. Do not leave superseded art on the CDN.
- Publish a new version of an asset under the key it replaces. If the key must
  change, delete the old key in the same change.
- Link-preview videos (`assets/og/*.mp4`) are the exception: social apps cache
  them by URL, so publish each version under a new key and keep the old one.
- Back up a key before deleting it, and delete one key at a time.

## Refreshing art without a code release

Website cards and mapped article thumbnails share text-free JPEGs at
`assets/og/giants/<scene>.jpg`. Replace a scene at its existing key to
update every card that uses it. Keep the left side clear for the headline
and the subject on the right for the portrait crop. The website draws the
headline and logo. The scene assignments and copy live in
`editorial-og.data.ts` and `marketing-og.data.ts`.

For example, check `https://cdn.genfeed.ai/assets/og/giants/tomato.jpg`
against `https://genfeed.ai/og/home`. Verify the downloaded bytes, content
type and a rendered card. The scene and renderer each cache for an hour.
Image optimizers and social platforms may keep their own copies longer.
Do not overwrite a creator's uploaded cover.

Product and README captures go to the ignored staging folder
`apps/marketing/.marketing-assets/`. The relative path under that folder
matches the key below `assets/` on the CDN. Upload only the reviewed files
and verify their public URLs. Keep the screenshots out of Git.

## Before deleting

- Most paths are built at runtime (`site/pages/${slug}.jpg`,
  `og/${id}.jpg`, `starters/<app>/<id>.webp`, `site/menu/<key>.webp`).
  A missing literal match proves nothing: evaluate the data modules and
  compare the keys they produce with the bucket listing.
- Check every Genfeed repository, not only this one. Catalog, skills and
  published articles hard-code full CDN URLs.
- Families backed by database rows (`cards/articles/*`, `cards/presets/*`)
  need a read-only database check before anything is called unused.
- Never touch `assets/articles/<orgId>/...` (user-generated article images),
  `branding/*`, or anything outside `assets/`.
