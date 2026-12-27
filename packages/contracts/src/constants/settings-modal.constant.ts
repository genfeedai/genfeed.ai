/**
 * The query parameter that holds the open Settings page, `<scope>/<page>`
 * (`organization/general`, `brand/profile`, `personal/notifications`). A page
 * with pages of its own adds one more segment (`brand/agent/context`).
 */
export const SETTINGS_MODAL_PARAM = 'settings';

/**
 * Organization settings pages that back onto `/organizations/:organizationId/settings`
 * and therefore support the client-side "All organizations" fan-out scope.
 */
export const MULTI_ORG_SETTINGS_PAGE_IDS: readonly string[] = [
  'general',
  'agents',
  'modules',
];

export const SETTINGS_MODAL_SCOPES = [
  'organization',
  'brand',
  'personal',
] as const;

export type SettingsModalScope = (typeof SETTINGS_MODAL_SCOPES)[number];

/** The id of a Settings page: its scope and its path below `/settings`. */
export function getSettingsModalPageId(
  scope: SettingsModalScope,
  page: string,
  subpage?: string,
): string {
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
 * switchers' gear (Settings) and plug (Connectors) on an organization or
 * brand that is not the one the person is in.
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
 * `href` with the open modal of `searchString` (`?settings=` or
 * `?connectors=`) kept, so switching organization or brand from inside a
 * modal does not close it.
 */
export function carryModalParams(href: string, searchString: string): string {
  const source = new URLSearchParams(searchString);
  let result = href;
  for (const param of [SETTINGS_MODAL_PARAM, 'connectors']) {
    const value = source.get(param);
    if (value) {
      result = withModalParam(result, param, value);
    }
  }

  return result;
}
