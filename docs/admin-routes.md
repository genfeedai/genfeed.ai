# Admin route map

Admin URLs follow the sidebar rail. Clicking a rail shows its pages, and every
one of those pages lives under that rail's segment: `/admin/<rail>/<page>`,
with details at `/admin/<rail>/<page>/:id`. Routes are hard cuts: a renamed
route is deleted, not redirected (decision 2026-12-01).

## Rules

| Part | Rule | Example |
| --- | --- | --- |
| Rail | The first segment after `/admin` is the rail: `overview`, `customers`, `content`, `automation`, `economics`, `platform`. A page never sits under a rail it is not listed in. | `/admin/platform/roles` |
| Page | The page segment is the sidebar label in kebab case. Sidebar group headers never appear in a URL. | `/admin/customers/affiliate-rewards` |
| Id | A path segment, never a query param. | `/admin/customers/organizations/:id` |
| Filter | Same list, fewer rows: a query param. Scope, organization, brand, status, type, search and dates. | `/admin/automation/models?type=image`, `/admin/content/tags?filter=account` |
| Page vs filter | Different data, columns or actions: a page with a path. | `/admin/overview/analytics` and `/admin/overview/business` |
| Bare rail | `/admin/<rail>` opens the rail's first page. | `/admin/customers` opens organizations |

`scripts/architecture/check-admin-route-convention.ts` (part of
`bun run check:architecture`) fails on:

- a page whose first segment is not a rail of `ROUTE_MANIFEST_ADMIN_CATEGORIES`;
- a detail page (`[id]` or `[somethingId]`) with no list page in its parent
  route (route groups like `(settings)` are not URL segments);
- an `APP_ROUTES.ADMIN` constant that carries `?id=`.

## Known exception

`/admin/content/ingredients/:type` still carries the asset type in the path,
because it shares the Library browser with the in-app `/library/images` routes.
Both move to `?type=` together.
