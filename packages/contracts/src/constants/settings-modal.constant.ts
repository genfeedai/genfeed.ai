/**
 * The query parameter that holds the open Settings page, `<scope>/<page>`
 * (`organization/general`, `brand/profile`, `personal/notifications`).
 */
export const SETTINGS_MODAL_PARAM = 'settings';

export const SETTINGS_MODAL_SCOPES = [
  'organization',
  'brand',
  'personal',
] as const;

export type SettingsModalScope = (typeof SETTINGS_MODAL_SCOPES)[number];

/** The id of a Settings page: its scope and the last segment of its path. */
export function getSettingsModalPageId(
  scope: SettingsModalScope,
  page: string,
): string {
  return `${scope}/${page}`;
}

/** Splits `organization/general`; `null` when it is not shaped like one. */
export function parseSettingsModalPageId(
  value: string | null | undefined,
): { page: string; scope: SettingsModalScope } | null {
  if (typeof value !== 'string') {
    return null;
  }
  const [scope, page, ...rest] = value.split('/');
  if (
    !page ||
    rest.length > 0 ||
    !(SETTINGS_MODAL_SCOPES as readonly string[]).includes(scope)
  ) {
    return null;
  }

  return { page, scope: scope as SettingsModalScope };
}
