import { isCloudDeployment } from '@genfeedai/config';
import { MemberRole } from '@genfeedai/contracts';

/**
 * Whether a membership reaches only its assigned brands. An owner or admin
 * never does. A hosted member always does, as `BrandAccessService` decides it,
 * so no assignment means no brand. A self-hosted installation holds a member
 * once brands are assigned.
 */
export function isHeldToAssignedBrands(
  roleKey: string,
  assignedBrandCount: number,
): boolean {
  if (roleKey === MemberRole.OWNER || roleKey === MemberRole.ADMIN) {
    return false;
  }
  return isCloudDeployment() || assignedBrandCount > 0;
}
