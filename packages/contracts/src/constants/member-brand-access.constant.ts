import { MemberRole } from '../enums/member.enum';

/**
 * Owners and admins reach every brand of their organization. Every other role
 * reaches only the brands it is assigned, on the hosted product; self-hosted
 * installations ignore assignments.
 */
export function hasAllBrandAccess(roleKey: string | null | undefined): boolean {
  return roleKey === MemberRole.OWNER || roleKey === MemberRole.ADMIN;
}
