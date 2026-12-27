import { APP_ROUTE_PREFIXES, APP_ROUTES } from '@genfeedai/contracts/constants';

/*
 * Route kinds the protected shell lays itself out by. Pure path checks, so the
 * loading frame can draw the same layout as the shell without loading it.
 * Pathnames are normalized (`normalizeProtectedPathname`) unless noted.
 */

const EDITOR_CANVAS_PATH_PATTERN = /^\/editor\/[^/]+$/;
const WORKFLOW_EDITOR_PATH_PATTERN = /^\/automation\/workflows\/([^/]+)$/;
const AGENT_PATH_PATTERN = /^\/agent(?:\/|$)/;

const AUTOMATION_WORKFLOW_RESERVED = new Set([
  'executions',
  'new',
  'templates',
]);

export function isProtectedEditorCanvasRoute(pathname: string): boolean {
  return (
    EDITOR_CANVAS_PATH_PATTERN.test(pathname) ||
    pathname === APP_ROUTES.AUTOMATION.WORKFLOWS_NEW ||
    (WORKFLOW_EDITOR_PATH_PATTERN.test(pathname) &&
      !AUTOMATION_WORKFLOW_RESERVED.has(pathname.split('/')[3] ?? ''))
  );
}

/** The agent conversation adds no menu of its own: the sidebar lists its threads. */
export function isProtectedConversationRoute(pathname: string): boolean {
  return AGENT_PATH_PATTERN.test(pathname);
}

export function isProtectedWorkspaceRoute(pathname: string): boolean {
  return (
    pathname === APP_ROUTES.WORKSPACE.ROOT ||
    pathname === APP_ROUTES.WORKSPACE.OVERVIEW ||
    pathname.startsWith(`${APP_ROUTE_PREFIXES.WORKSPACE}/`)
  );
}

/**
 * Pages that are not about a brand's content: the account, the organization,
 * the app catalog and the agent, which keeps its own threads open.
 */
const BRANDLESS_SECTIONS = new Set([
  'admin',
  'agent',
  'apps',
  'connect',
  'settings',
  'support',
]);

/** Whether a page shows a brand's content; a page no rule names does. */
export function isProtectedBrandContentRoute(pathname: string): boolean {
  return !BRANDLESS_SECTIONS.has(pathname.split('/')[1] ?? '');
}
