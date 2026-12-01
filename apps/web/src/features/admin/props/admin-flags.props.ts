import type { PlatformFlagKey } from '@genfeedai/contracts/constants';
import type { IPlatformFlags } from '@genfeedai/contracts/interfaces';

/** What a row of Admin → Flags is set to. */
export type AdminFlagAccess = 'off' | 'preview' | 'released';

/**
 * One row of Admin → Flags. A module and its release switch share a row; a
 * release item with no module of its own has no `enabledKey`, and a plain
 * feature has no `releaseKey`.
 */
export interface AdminFlagRow {
  depth: number;
  /** The flag that switches the row on or off. */
  enabledKey?: PlatformFlagKey;
  /** Names the row: its label and description come from this flag. */
  flagKey: PlatformFlagKey;
  /** The flag that releases the row to every cloud organization. */
  releaseKey?: PlatformFlagKey;
}

export interface AdminFlagNameProps {
  /** Flags in effect once parents apply (`resolvePlatformFlags`). */
  effectiveFlags: IPlatformFlags;
  /** Stored switches, as the operator left them. */
  flags: IPlatformFlags;
  row: AdminFlagRow;
}

export interface AdminFlagAccessControlProps {
  flags: IPlatformFlags;
  /** A save is in flight: every control on the page is locked. */
  isSaving: boolean;
  onChange: (
    patch: Partial<Record<PlatformFlagKey, boolean>>,
  ) => void | Promise<void>;
  row: AdminFlagRow;
}

/** An organization that sees a flag before it is released to everyone. */
export interface AdminFlagAudienceOrganization {
  id: string;
  label: string;
  /** Why it sees the flag: release preview for the whole organization, or this item opened for it. */
  reason: 'opened' | 'preview';
}

export interface AdminFlagAudience {
  /** Cloud organizations in all; what Released reaches. */
  organizationCount: number;
  previewOrganizations: AdminFlagAudienceOrganization[];
}

export interface AdminFlagSeenByProps {
  access: AdminFlagAccess;
  /** Null until the organization report has loaded, or when it could not load. */
  audience: AdminFlagAudience | null;
  /** Switched on and in effect: an `off` row is seen by no one. */
  row: AdminFlagRow;
}
