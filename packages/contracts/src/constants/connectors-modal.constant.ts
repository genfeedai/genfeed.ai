/**
 * The agent conversation: where Connectors links land. Spelled out here, not
 * read from `APP_ROUTES.AGENT.ROOT`, because `routes.constant` imports this
 * file; the test pins the two together.
 */
const CONNECTORS_LANDING_ROOT = '/agent';

/** The query parameter that holds the open Connectors section. */
export const CONNECTORS_MODAL_PARAM = 'connectors';

/**
 * The query parameter that opens the Connect account dialog alone, without the
 * Connectors modal around it. A card that asks for one action opens only that
 * action's dialog.
 */
export const CONNECT_ACCOUNT_DIALOG_PARAM = 'connect-account';

/** Section ids, in menu order. */
export const CONNECTORS_MODAL_SECTIONS = [
  'socials',
  'agents',
  'providers',
  'api-keys',
  'webhooks',
] as const;

export type ConnectorsModalSection = (typeof CONNECTORS_MODAL_SECTIONS)[number];

export function isConnectorsModalSection(
  value: string | null | undefined,
): value is ConnectorsModalSection {
  return (
    typeof value === 'string' &&
    (CONNECTORS_MODAL_SECTIONS as readonly string[]).includes(value)
  );
}

/**
 * Where a link built outside a page (an email, an API tool result, the MCP
 * server, the docs) lands: the agent conversation with the Connectors modal
 * open on `section`. Connectors has no pages of its own.
 */
export function getConnectorsLandingPath(
  section: ConnectorsModalSection,
): string {
  return `${CONNECTORS_LANDING_ROOT}?${CONNECTORS_MODAL_PARAM}=${section}`;
}

/**
 * Whether a link opens Socials, a brand's own accounts: the one section with
 * no organization-level view, so the link has to carry a brand scope.
 */
export function isBrandOnlyConnectorsHref(href: string): boolean {
  const queryStart = href.indexOf('?');
  if (queryStart === -1) {
    return false;
  }
  const hashStart = href.indexOf('#', queryStart);
  const query = href.slice(
    queryStart + 1,
    hashStart === -1 ? undefined : hashStart,
  );

  return new URLSearchParams(query).get(CONNECTORS_MODAL_PARAM) === 'socials';
}

/** The landing path that opens the Connect account dialog alone. */
export function getConnectAccountLandingPath(): string {
  return `${CONNECTORS_LANDING_ROOT}?${CONNECT_ACCOUNT_DIALOG_PARAM}=1`;
}
