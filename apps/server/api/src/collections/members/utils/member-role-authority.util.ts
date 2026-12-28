import { MemberRole } from '@genfeedai/contracts';
import { hasAllBrandAccess } from '@genfeedai/contracts/constants';
import { ForbiddenException } from '@nestjs/common';

const OWNER_MEMBERSHIP_CHANGE_FORBIDDEN_MESSAGE =
  "Only an organization owner can grant the owner role or change an owner's membership.";
const LIMITED_KEY_MEMBERSHIP_CHANGE_FORBIDDEN_MESSAGE =
  'This API key is limited to some brands, so it cannot give or change access to all of them.';

/**
 * Owners and admins both manage members, but the owner role sits above admin:
 * only an owner (or a platform superadmin) may grant it, or change the role,
 * activation or deletion of a member who holds it. Without this an admin could
 * promote themselves or remove the owner.
 *
 * `actorRole` is the caller's effective role (API-key cap applied);
 * `targetRoleKey` is the role the member holds now (absent for an invitation);
 * `nextRoleKey` is the role being assigned, when one is. A caller limited to
 * some brands (`isBrandLimited`) leaves alone the roles that reach every brand.
 */
export function assertMembershipChangeAllowed(input: {
  actorRole: MemberRole | null;
  isBrandLimited: boolean;
  isSuperAdmin: boolean;
  nextRoleKey?: string | null;
  targetRoleKey?: string | null;
}): void {
  if (input.isSuperAdmin) {
    return;
  }
  const isOwnerInvolved =
    input.targetRoleKey === MemberRole.OWNER ||
    input.nextRoleKey === MemberRole.OWNER;
  if (isOwnerInvolved && input.actorRole !== MemberRole.OWNER) {
    throw new ForbiddenException(OWNER_MEMBERSHIP_CHANGE_FORBIDDEN_MESSAGE);
  }
  if (
    input.isBrandLimited &&
    (hasAllBrandAccess(input.targetRoleKey) ||
      hasAllBrandAccess(input.nextRoleKey))
  ) {
    throw new ForbiddenException(
      LIMITED_KEY_MEMBERSHIP_CHANGE_FORBIDDEN_MESSAGE,
    );
  }
}
