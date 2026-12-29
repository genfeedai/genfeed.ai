import { isCloudDeployment } from '@genfeedai/config/deployment';
import { MemberRole } from '@genfeedai/contracts';

/**
 * Whether these are a member's role and brands when no brand is assigned to
 * them. They are told whom to ask and never sent to brand setup, which belongs
 * to the owners and admins: those see every brand, so for them no brand means
 * none exists yet. Self-hosted installs ignore assignments.
 */
export function isMemberWithoutBrand(
  role: string | null | undefined,
  brandCount: number,
): boolean {
  return (
    isCloudDeployment() &&
    brandCount === 0 &&
    Boolean(role) &&
    role !== MemberRole.OWNER &&
    role !== MemberRole.ADMIN
  );
}
