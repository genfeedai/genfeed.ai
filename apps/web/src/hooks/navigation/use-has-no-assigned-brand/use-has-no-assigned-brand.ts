'use client';

import { isCloudDeployment } from '@genfeedai/config/deployment';
import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { MemberRole } from '@genfeedai/contracts';

/**
 * Whether the viewer is a member no brand is assigned to: the API refuses them
 * content until an owner or admin assigns one. Owners and admins see every
 * brand, so an organization without a brand yet sends them to its setup. False
 * while brands or the role are still loading.
 */
export function useHasNoAssignedBrand(): boolean {
  const { brands, isBrandScopeResolved } = useBrand();
  const { accessState } = useAccessState();
  const role = accessState?.memberRole;

  return (
    isCloudDeployment() &&
    isBrandScopeResolved &&
    brands.length === 0 &&
    Boolean(role) &&
    role !== MemberRole.OWNER &&
    role !== MemberRole.ADMIN
  );
}
