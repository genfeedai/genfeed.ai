import { isSelfHostedDeployment } from '@genfeedai/config/deployment';
import { hasAllBrandAccess } from '@genfeedai/contracts/constants';
import type { IMember } from '@genfeedai/contracts/interfaces';

/**
 * What a member can reach, as far as this viewer can tell. The member list
 * only returns the brands the viewer can open, so for a viewer who is not an
 * owner or admin an empty list does not mean the member has none.
 */
export function getMemberBrandAccess(
  member: Pick<IMember, 'brands' | 'role' | 'roleKey'>,
  viewerRole: string | null | undefined,
): 'all' | 'assigned' | 'none' | 'unknown' {
  if (
    isSelfHostedDeployment() ||
    hasAllBrandAccess(member.role?.key ?? member.roleKey)
  ) {
    return 'all';
  }
  if (member.brands?.length) {
    return 'assigned';
  }
  return hasAllBrandAccess(viewerRole ?? undefined) ? 'none' : 'unknown';
}
