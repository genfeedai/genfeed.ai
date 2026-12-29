export enum MemberRole {
  OWNER = 'owner',
  ADMIN = 'admin',
  CREATOR = 'creator',
  ANALYTICS = 'analytics',
  USER = 'user',
  SUPPORT = 'support',
}

/** Who may approve a post for publishing. */
export const PUBLISH_APPROVER_ROLES = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.CREATOR,
] as const;

export function canApprovePosts(role: string | null | undefined): boolean {
  return PUBLISH_APPROVER_ROLES.some((approver) => approver === role);
}
