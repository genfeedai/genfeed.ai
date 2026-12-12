# CDN website assets

last_verified: 2026-12-12

Website and landing-page art lives under `assets/` on the CDN
(`cdn.genfeed.ai`), built by `cdnAsset()` in
`packages/helpers/src/media/cdn/cdn.helper.ts`. The bucket has no versioning,
so a delete is permanent.

## Rule

- When a website asset is replaced, remove the old file once nothing
  references it. Do not leave superseded art on the CDN.
- Publish a new version of an asset under the key it replaces. If the key must
  change, delete the old key in the same change.
- Back up a key before deleting it, and delete one key at a time.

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
