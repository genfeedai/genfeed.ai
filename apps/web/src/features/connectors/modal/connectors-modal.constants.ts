import { APP_ROUTES } from '@genfeedai/contracts/constants';

/** The query parameter that holds the open Connectors section. */
export const CONNECTORS_MODAL_PARAM = 'connectors';

/** Section ids, in menu order. They are the last segment of each section's page path. */
const CONNECTORS_MODAL_SECTIONS = [
  'socials',
  'agents',
  'providers',
  'api-keys',
  'webhooks',
] as const;

export type ConnectorsModalSection = (typeof CONNECTORS_MODAL_SECTIONS)[number];

const SECTION_PATHS: Record<ConnectorsModalSection, string> = {
  'api-keys': APP_ROUTES.CONNECTORS.API_KEYS,
  agents: APP_ROUTES.CONNECTORS.AGENTS,
  providers: APP_ROUTES.CONNECTORS.PROVIDERS,
  socials: APP_ROUTES.CONNECTORS.SOCIALS,
  webhooks: APP_ROUTES.CONNECTORS.WEBHOOKS,
};

export function isConnectorsModalSection(
  value: string | null | undefined,
): value is ConnectorsModalSection {
  return (
    typeof value === 'string' &&
    (CONNECTORS_MODAL_SECTIONS as readonly string[]).includes(value)
  );
}

export function getConnectorsSectionFromPath(
  path: string,
): ConnectorsModalSection | null {
  const match = CONNECTORS_MODAL_SECTIONS.find(
    (section) => SECTION_PATHS[section] === path,
  );

  return match ?? null;
}
