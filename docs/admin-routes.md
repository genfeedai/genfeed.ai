# Admin route map

Admin URLs follow the sidebar's categories. Clicking a category shows its pages,
and every one of those pages lives under that category's segment:
`/admin/<category>/<page>`, with details at `/admin/<category>/<page>/:id`. Routes are hard cuts: a renamed
route is deleted, not redirected (decision 2026-12-01).

## Rules

| Part | Rule | Example |
| --- | --- | --- |
| Category | The first segment after `/admin` is the category: `overview`, `customers`, `content`, `automation`, `economics`, `platform`. A page never sits under a category it is not listed in. | `/admin/platform/roles` |
| Page | The page segment is the sidebar label in kebab case. Sidebar group headers never appear in a URL. | `/admin/customers/affiliate-rewards` |
| Id | A path segment, never a query param. | `/admin/customers/organizations/:id` |
| Detail filter | A detail that needs the list's filter to load keeps it as a query param. | `/admin/content/ingredients/:id?type=image` |
| Filter | Same list, fewer rows: a query param. Scope, organization, brand, status, type, search and dates. | `/admin/automation/models?type=image`, `/admin/content/tags?filter=account` |
| Page vs filter | Different data, columns or actions: a page with a path. | `/admin/overview/analytics` and `/admin/overview/business` |
| Bare category | `/admin/<category>` opens the category's first page. | `/admin/customers` opens organizations |

`scripts/architecture/check-admin-route-convention.ts` (part of
`bun run check:architecture`) fails on:

- a page whose first segment is not a category of `ROUTE_MANIFEST_ADMIN_CATEGORIES`;
- a detail page (`[id]` or `[somethingId]`) with no list page in its parent
  route (route groups like `(settings)` are not URL segments);
- an `APP_ROUTES.ADMIN` constant that carries `?id=`.
