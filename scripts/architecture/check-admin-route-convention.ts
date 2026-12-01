/**
 * Admin route convention guard (#8564).
 *
 * Admin URLs follow the sidebar rail: a list at `/admin/<rail>/<things>` and a
 * detail at `/admin/<rail>/<things>/:id`. Three things quietly break that and
 * still compile, so this guard fails on them:
 *
 * 0. A page outside a rail. The first segment after `/admin` must be a rail
 *    of `ROUTE_MANIFEST_ADMIN_CATEGORIES`, so clicking a rail shows pages that
 *    all share its URL prefix.
 * 1. A detail page with no list. `.../[id]/page.tsx` (or `[fooId]`) needs a
 *    `page.tsx` in its parent directory, otherwise the detail has no list to
 *    come back to and the entity is only reachable by a hand-typed id.
 * 2. An id in the query string. `APP_ROUTES.ADMIN` constants must not carry
 *    `?id=`; the id is a path segment. Filters (`?organization=`, `?status=`)
 *    are query params and stay allowed.
 *
 * The route map lives in docs/admin-routes.md.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import { ROUTE_MANIFEST_ADMIN_CATEGORIES } from '../../packages/contracts/src/constants/route-manifest.constant';

const ROUTE_GROUP_SEGMENT_PATTERN = /^\(.*\)$/u;

const ADMIN_PAGES_DIR = 'apps/web/app/(protected)/admin';
const ROUTES_FILE = 'packages/contracts/src/constants/routes.constant.ts';

const ID_SEGMENT_PATTERN = /^\[(?:id|[A-Za-z]+Id)\]$/u;
const ADMIN_ROUTE_QUERY_ID_PATTERN = /'\/admin[^']*[?&]id=[^']*'/gu;

const ADMIN_CATEGORY_PREFIX_PATTERN = /^admin-/u;

/** `admin-customers` → `customers`: the URL segment each rail owns. */
const ADMIN_RAIL_SEGMENTS: readonly string[] =
  ROUTE_MANIFEST_ADMIN_CATEGORIES.map((category) =>
    category.id.replace(ADMIN_CATEGORY_PREFIX_PATTERN, ''),
  );

export type AdminRouteConventionViolation =
  | { kind: 'page-outside-rail'; page: string; rails: readonly string[] }
  | { kind: 'detail-without-list'; page: string; expectedList: string }
  | { kind: 'query-id-route'; file: string; line: number; match: string };

export type AdminRouteConventionOptions = {
  rootDir?: string;
  rails?: readonly string[];
};

/** `a/(group)/[id]/page.tsx` serves `a/[id]`: route groups are not URL segments. */
function routeOf(page: string): string[] {
  return page
    .replaceAll('\\', '/')
    .split('/')
    .slice(0, -1)
    .filter((segment) => !ROUTE_GROUP_SEGMENT_PATTERN.test(segment));
}

function listAdminPages(rootDir: string): string[] {
  return globSync('**/page.tsx', {
    cwd: path.join(rootDir, ADMIN_PAGES_DIR),
    nodir: true,
  }).sort((left, right) => left.localeCompare(right));
}

function checkRailPages(
  rootDir: string,
  rails: readonly string[],
): AdminRouteConventionViolation[] {
  return listAdminPages(rootDir).flatMap((page) => {
    const first = routeOf(page)[0];
    if (first === undefined || rails.includes(first)) {
      return [];
    }

    return [
      {
        kind: 'page-outside-rail' as const,
        page: `${ADMIN_PAGES_DIR}/${page.replaceAll('\\', '/')}`,
        rails,
      },
    ];
  });
}

function checkDetailPages(rootDir: string): AdminRouteConventionViolation[] {
  const pages = listAdminPages(rootDir);
  const routes = new Set(pages.map((page) => routeOf(page).join('/')));

  return pages.flatMap((page) => {
    const route = routeOf(page);
    const last = route.at(-1);
    if (!last || !ID_SEGMENT_PATTERN.test(last)) {
      return [];
    }

    const listRoute = route.slice(0, -1).join('/');
    if (routes.has(listRoute)) {
      return [];
    }

    return [
      {
        expectedList: `${ADMIN_PAGES_DIR}/${listRoute ? `${listRoute}/` : ''}page.tsx`,
        kind: 'detail-without-list' as const,
        page: `${ADMIN_PAGES_DIR}/${page.replaceAll('\\', '/')}`,
      },
    ];
  });
}

function checkQueryIdRoutes(rootDir: string): AdminRouteConventionViolation[] {
  const source = readFileSync(path.join(rootDir, ROUTES_FILE), 'utf8');

  return [...source.matchAll(ADMIN_ROUTE_QUERY_ID_PATTERN)].map((match) => ({
    file: ROUTES_FILE,
    kind: 'query-id-route' as const,
    line: source.slice(0, match.index).split('\n').length,
    match: match[0],
  }));
}

export function checkAdminRouteConvention(
  options: AdminRouteConventionOptions = {},
): AdminRouteConventionViolation[] {
  const rootDir = options.rootDir ?? process.cwd();
  const rails = options.rails ?? ADMIN_RAIL_SEGMENTS;

  return [
    ...checkRailPages(rootDir, rails),
    ...checkDetailPages(rootDir),
    ...checkQueryIdRoutes(rootDir),
  ];
}

if (import.meta.main) {
  const violations = checkAdminRouteConvention();

  if (violations.length > 0) {
    console.error(
      'Admin route convention violations (see docs/admin-routes.md):\n' +
        violations
          .map((violation) => {
            if (violation.kind === 'page-outside-rail') {
              return `- ${violation.page}: first segment is not a rail (${violation.rails.join(', ')})`;
            }
            return violation.kind === 'detail-without-list'
              ? `- ${violation.page}: detail page has no list page at ${violation.expectedList}`
              : `- ${violation.file}:${violation.line}: id in the query string ${violation.match}; the id is a path segment`;
          })
          .join('\n'),
    );
    process.exit(1);
  }

  console.log('Admin route convention passed.');
}
