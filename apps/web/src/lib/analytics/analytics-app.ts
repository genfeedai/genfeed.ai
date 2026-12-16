import { APP_ROUTE_PREFIXES } from '@genfeedai/contracts/constants';
import { APP_ROUTES } from '@genfeedai/contracts/constants/routes.constant';
import {
  type AppRailPathRoots,
  getActiveAppId,
} from '@/components/shell/app-rail/app-rail.active-app';

/**
 * Path roots per app, mirroring the app rail registry. The registry carries
 * icons, and this runs from the root layout on every route, so it must not
 * import the registry; `analytics-app.test.ts` fails if the two drift apart.
 */
export const ANALYTICS_APP_PATH_ROOTS: readonly AppRailPathRoots[] = [
  { activePathRoots: [APP_ROUTES.AGENT.ROOT], id: 'agent' },
  {
    activePathRoots: [APP_ROUTES.WORKSPACE.ROOT, APP_ROUTE_PREFIXES.OVERVIEW],
    id: 'workspace',
  },
  { activePathRoots: [APP_ROUTES.DISCOVERY.ROOT], id: 'discovery' },
  { activePathRoots: [APP_ROUTES.LIBRARY.ROOT], id: 'library' },
  { activePathRoots: [APP_ROUTES.PUBLISHING.ROOT], id: 'publishing' },
  { activePathRoots: [APP_ROUTES.ANALYTICS.ROOT], id: 'analytics' },
  { activePathRoots: [APP_ROUTES.ADS.ROOT], id: 'ads' },
  { activePathRoots: [APP_ROUTES.STUDIO.PLAYGROUND], id: 'playground' },
  { activePathRoots: [APP_ROUTES.NEWSLETTER.ROOT], id: 'newsletter' },
  { activePathRoots: [APP_ROUTES.STUDIO.STORYBOARD], id: 'storyboard' },
  { activePathRoots: [APP_ROUTES.STUDIO.TURBO], id: 'turbo' },
  { activePathRoots: [APP_ROUTES.STUDIO.MOTION], id: 'motion' },
  { activePathRoots: [APP_ROUTES.STUDIO.CLIPPER], id: 'clipper' },
  { activePathRoots: [APP_ROUTES.STUDIO.EDITOR], id: 'editor' },
  { activePathRoots: [APP_ROUTES.AUTOMATION.ROOT], id: 'automation' },
  { activePathRoots: [APP_ROUTES.MESSAGES.ROOT], id: 'messages' },
  {
    activePathRoots: [APP_ROUTES.ADMIN.ROOT, APP_ROUTES.ADMIN.OVERVIEW.ROOT],
    id: 'admin-overview',
  },
  { activePathRoots: [APP_ROUTES.ADMIN.CUSTOMERS.ROOT], id: 'admin-customers' },
  { activePathRoots: [APP_ROUTES.ADMIN.CONTENT.ROOT], id: 'admin-content' },
  {
    activePathRoots: [APP_ROUTES.ADMIN.AUTOMATION.ROOT],
    id: 'admin-automation',
  },
  {
    activePathRoots: [APP_ROUTES.ADMIN.ECONOMICS.ROOT],
    id: 'admin-economics',
  },
  { activePathRoots: [APP_ROUTES.ADMIN.PLATFORM.ROOT], id: 'admin-platform' },
];

const ANALYTICS_APP_SETTINGS = 'settings';
const ANALYTICS_APP_OTHER = 'other';
export const ANALYTICS_APP_PUBLIC = 'public';

/** `/settings/*` (personal) or `/:org/~/settings/*` and `/:org/:brand/settings/*`. */
function isSettingsPath(pathname: string): boolean {
  const segments = pathname.split('?')[0].split('/').filter(Boolean);
  return segments[0] === 'settings' || segments[2] === 'settings';
}

/**
 * The product app that owns a pathname, as a bounded slug (`agent`, `clipper`,
 * `admin-customers`, `settings`, …). Uses the same path roots as the app rail,
 * so "most used app" in PostHog and Sentry matches what the rail highlights.
 */
export function resolveAnalyticsApp(pathname: string): string {
  const appId = getActiveAppId(ANALYTICS_APP_PATH_ROOTS, pathname);
  if (appId) {
    return appId;
  }

  return isSettingsPath(pathname)
    ? ANALYTICS_APP_SETTINGS
    : ANALYTICS_APP_OTHER;
}
