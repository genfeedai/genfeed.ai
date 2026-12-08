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
