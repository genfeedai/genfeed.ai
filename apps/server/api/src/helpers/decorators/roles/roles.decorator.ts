import { SetMetadata } from '@nestjs/common';

export const ROLES_KEY = 'roles';
export const SKIP_ROLES_KEY = 'skipRoles';

export const RolesDecorator = (...args: string[]) =>
  SetMetadata(ROLES_KEY, args);

/**
 * Skip role and active-organization membership checks for an authenticated,
 * self-scoped discovery handler. The handler must enforce its own data scope.
 */
export const SkipRoles = () => SetMetadata(SKIP_ROLES_KEY, true);

export const ANY_MEMBER_WRITE_KEY = 'anyMemberWrite';

/**
 * Marks a write route (or a whole controller) that any active member may call,
 * including read-only roles (analytics, support). Use it only for a member's
 * own state (preferences, read marks, organization switch) or for a POST that
 * only reads (quotes, previews, validation). Without a marker, a write route
 * is closed to read-only roles by `ReadOnlyRoleGuard`.
 */
export const AnyMemberWrite = () => SetMetadata(ANY_MEMBER_WRITE_KEY, true);

export const ALLOW_TARGET_ORGANIZATION_MEMBERSHIP_KEY =
  'allowTargetOrganizationMembership';

/**
 * Allows a signed-in user (never an API key) to address another organization
 * named by `:organizationId` after `RolesGuard` verifies live membership and
 * required role in that target organization. Used for multi-organization
 * Settings and Connectors fan-out (#12762); all other routes keep switch-first
 * active-organization enforcement.
 */
export const AllowTargetOrganizationMembership = () =>
  SetMetadata(ALLOW_TARGET_ORGANIZATION_MEMBERSHIP_KEY, true);
