import {
  ROUTE_MANIFEST_ADMIN_CATEGORIES,
  ROUTE_MANIFEST_APPS,
} from '@genfeedai/contracts/constants';
import {
  type AppRailPathRoots,
  getActiveAppId,
} from '@/components/shell/app-rail/app-rail.active-app';

// Follow rail order without importing the rail's icons into the root layout.
export const ANALYTICS_APP_PATH_ROOTS: readonly AppRailPathRoots[] = [
  ...ROUTE_MANIFEST_APPS.map(({ id, rootPath, extraActivePathRoots }) => ({
    activePathRoots: [rootPath, ...(extraActivePathRoots ?? [])],
    id,
  })),
  ...ROUTE_MANIFEST_ADMIN_CATEGORIES.map(({ activePathRoots, id }) => ({
    activePathRoots,
    id,
  })),
];

const ANALYTICS_APP_OTHER = 'other';
export const ANALYTICS_APP_PUBLIC = 'public';

/**
 * The product app that owns a pathname, as a bounded slug (`agent`, `clipper`,
 * `admin-customers`, …). Uses the same path roots as the app rail,
 * so "most used app" in PostHog and Sentry matches what the rail highlights.
 */
export function resolveAnalyticsApp(pathname: string): string {
  return (
    getActiveAppId(ANALYTICS_APP_PATH_ROOTS, pathname) ?? ANALYTICS_APP_OTHER
  );
}
