import { SetMetadata } from '@nestjs/common';

export const DESKTOP_KEY_ORGANIZATION_KEY = 'desktopKeyOrganization';

/**
 * `thread`: the organization of the owner's thread named by `:threadId`.
 * `current`: the organization the owner works in now, as the web app has it.
 */
export type DesktopKeyOrganization = 'current' | 'thread';

/**
 * Genfeed Desktop signs in with one key while its owner moves between
 * organizations (#14646). On a route marked with this, that key acts where the
 * owner's thread is, so a local turn stays in its organization after a switch.
 * Every other key, and every other route, keeps the key's own organization.
 */
export const DesktopKeyActsIn = (organization: DesktopKeyOrganization) =>
  SetMetadata(DESKTOP_KEY_ORGANIZATION_KEY, organization);
