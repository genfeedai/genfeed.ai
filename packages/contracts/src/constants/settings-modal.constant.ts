/**
 * The query parameter that holds the open Settings page, `<scope>/<page>`
 * (`organization/general`, `brand/profile`, `personal/notifications`). A page
 * with pages of its own adds one more segment (`brand/agent/context`).
 */
export const SETTINGS_MODAL_PARAM = 'settings';

/**
 * The agent conversation: where a Settings link built outside a page lands.
 * Spelled out here, not read from `APP_ROUTES.AGENT.ROOT`, because
 * `routes.constant` imports this file; the test pins the two together.
 */
const SETTINGS_LANDING_ROOT = '/agent';

/**
 * The query parameter that opens the Connect account dialog alone, without the
 * Settings modal around it. A card that asks for one action opens only that
 * action's dialog.
 */
export const CONNECT_ACCOUNT_DIALOG_PARAM = 'connect-account';

/**
 * Organization settings pages that work in the client-side "All organizations"
 * scope: those that back onto `/organizations/:organizationId/settings`, and
 * the connections that are not tied to one organization's keys.
 */
export const MULTI_ORG_SETTINGS_PAGE_IDS: readonly string[] = [
  'general',
  'agents',
  'modules',
  'agent-connections',
  'integrations',
  'webhooks',
];

export const SETTINGS_MODAL_SCOPES = [
  'organization',
  'brand',
  'personal',
] as const;

export type SettingsModalScope = (typeof SETTINGS_MODAL_SCOPES)[number];

/** A Settings page: `brand/accounts`, `organization/api-keys`. */
export type SettingsModalPageId = `${SettingsModalScope}/${string}`;

/** The id of a Settings page: its scope and its path below `/settings`. */
export function getSettingsModalPageId(
  scope: SettingsModalScope,
  page: string,
  subpage?: string,
): SettingsModalPageId {
  return subpage ? `${scope}/${page}/${subpage}` : `${scope}/${page}`;
}

/** Splits `brand/agent/context`; `null` when it is not shaped like one. */
export function parseSettingsModalPageId(
  value: string | null | undefined,
): { page: string; scope: SettingsModalScope; subpage?: string } | null {
  if (typeof value !== 'string') {
    return null;
  }
  const [scope, page, subpage, ...rest] = value.split('/');
  if (
    !page ||
    subpage === '' ||
    rest.length > 0 ||
    !(SETTINGS_MODAL_SCOPES as readonly string[]).includes(scope)
  ) {
    return null;
  }

  return {
    page,
    scope: scope as SettingsModalScope,
    ...(subpage ? { subpage } : {}),
  };
}

/**
 * A path that opens a modal over it: `path` with `param=value`, for the
 * switchers' gear on an organization or brand that is not the one the person
 * is in.
 */
export function withModalParam(
  path: string,
  param: string,
  value: string,
): string {
  const separator = path.includes('?') ? '&' : '?';

  return `${path}${separator}${new URLSearchParams({ [param]: value }).toString()}`;
}

/**
 * `href` with the open Settings page of `searchString` kept, so switching
 * organization or brand from inside the modal does not close it.
 */
export function carryModalParams(href: string, searchString: string): string {
  const pageId = new URLSearchParams(searchString).get(SETTINGS_MODAL_PARAM);

  return pageId ? withModalParam(href, SETTINGS_MODAL_PARAM, pageId) : href;
}

/**
 * Where a link built outside a page (an email, an API tool result, the MCP
 * server, the docs) lands: the agent conversation with Settings open on
 * `pageId`.
 */
export function getSettingsLandingPath(pageId: SettingsModalPageId): string {
  return withModalParam(SETTINGS_LANDING_ROOT, SETTINGS_MODAL_PARAM, pageId);
}

/** The landing path that opens the Connect account dialog alone. */
export function getConnectAccountLandingPath(): string {
  return withModalParam(
    SETTINGS_LANDING_ROOT,
    CONNECT_ACCOUNT_DIALOG_PARAM,
    '1',
  );
}

/**
 * Whether a link opens Settings on a page of one brand (its accounts, its
 * profile), so the link has to carry a brand scope.
 */
export function isBrandSettingsModalHref(href: string): boolean {
  const queryStart = href.indexOf('?');
  if (queryStart === -1) {
    return false;
  }
  const hashStart = href.indexOf('#', queryStart);
  const query = href.slice(
    queryStart + 1,
    hashStart === -1 ? undefined : hashStart,
  );

  return (
    parseSettingsModalPageId(
      new URLSearchParams(query).get(SETTINGS_MODAL_PARAM),
    )?.scope === 'brand'
  );
}
