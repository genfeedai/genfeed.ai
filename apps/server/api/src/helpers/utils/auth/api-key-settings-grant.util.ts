import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  type AssertRolesOptions,
  RolesGuard,
  type RolesGuardRequest,
} from '@api/helpers/guards/roles/roles.guard';
import {
  ApiKeyScope,
  hasExplicitApiKeyAdminScope,
  MemberRole,
} from '@genfeedai/contracts';

/** Who may change settings: platform superadmins and organization owners and admins. */
export const SETTINGS_WRITE_ROLES: (string | MemberRole)[] = [
  'superadmin',
  MemberRole.OWNER,
  MemberRole.ADMIN,
];

/**
 * The owner or admin check for a settings route that an MCP connection with a
 * dedicated settings scope may call.
 *
 * An API key without the `admin` scope is capped to the `user` role whatever
 * its issuer holds, so `RolesGuard` alone would refuse it. A key that carries
 * the route's own settings scope is judged on the issuer's live membership
 * instead: the same membership read and the same owner or admin requirement,
 * without the cap. Every other caller takes the unchanged `RolesGuard` path.
 * The scope only lifts the cap for this check; it never widens what the key
 * may do elsewhere, and a member without the role is refused either way.
 */
export function assertOwnerOrAdminWithSettingsGrant(
  roles: RolesGuard,
  request: RolesGuardRequest,
  grantScope: ApiKeyScope,
  options?: AssertRolesOptions,
): Promise<boolean> {
  const user: AuthenticatedUser | undefined = request.user;
  if (
    !user?.isApiKey ||
    hasExplicitApiKeyAdminScope(user.scopes) ||
    !user.scopes?.includes(grantScope)
  ) {
    return roles.assertRoles(request, SETTINGS_WRITE_ROLES, false, options);
  }
  const uncapped: RolesGuardRequest = Object.create(request);
  uncapped.user = { ...user, scopes: [...user.scopes, ApiKeyScope.ADMIN] };
  return roles.assertRoles(uncapped, SETTINGS_WRITE_ROLES, false, options);
}
