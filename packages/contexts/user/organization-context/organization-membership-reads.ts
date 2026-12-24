import type { OrganizationOptionListedBrand } from '@genfeedai/contracts/interfaces';
import { isCancelledMembershipRead } from './organization-error-status';

export interface RoutedOrganizationSummary {
  brand: { id: string; label: string } | null;
  /** Every brand of the organization the member can open. */
  brands?: OrganizationOptionListedBrand[];
  id: string;
  isActive: boolean;
  isOwner?: boolean;
  label: string;
  logoUrl?: string | null;
  slug: string;
}

/** The two calls of the API the reconciliation makes. */
export interface MembershipService {
  getMyOrganizations(options?: {
    fresh?: boolean;
  }): Promise<RoutedOrganizationSummary[]>;
  switchOrganization(organizationId: string): Promise<unknown>;
}

type ReadOrganizations = (options?: {
  fresh: true;
}) => Promise<RoutedOrganizationSummary[]>;

export async function readOrganizations(
  read: ReadOrganizations,
  options?: { fresh: true },
): Promise<RoutedOrganizationSummary[]> {
  try {
    return await read(options);
  } catch (error) {
    if (!isCancelledMembershipRead(error)) throw error;
    return read({ fresh: true });
  }
}

export function membershipReader(
  service: MembershipService,
): ReadOrganizations {
  return (options) => service.getMyOrganizations(options);
}

export type GetMembershipService = (options?: {
  forceRefresh?: boolean;
}) => Promise<MembershipService>;

/**
 * Reads membership after activate. The token refresh and the list read start
 * together: the read does not need the new token, and activate has already
 * answered, so the list is not the stale one. A list that was already in
 * flight can still show the previous organization as active, so a miss is read
 * once more, through the refreshed service, before the switch is treated as a
 * real mismatch.
 */
export async function readOrganizationsAfterActivation(
  service: MembershipService,
  getRefreshedService: () => Promise<MembershipService>,
  targetId: string,
): Promise<RoutedOrganizationSummary[]> {
  const [refreshedService, organizations] = await Promise.all([
    getRefreshedService(),
    readOrganizations(membershipReader(service), { fresh: true }),
  ]);
  if (
    organizations.some(
      (organization) => organization.id === targetId && organization.isActive,
    )
  ) {
    return organizations;
  }
  return readOrganizations(membershipReader(refreshedService), { fresh: true });
}
