import { MemberRole } from '@genfeedai/contracts';

/** Who may approve a post for publishing, as the workflow review gates allow. */
export const PUBLISH_APPROVER_ROLES = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.CREATOR,
] as const;
