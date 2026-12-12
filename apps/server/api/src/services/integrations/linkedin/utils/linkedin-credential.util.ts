export interface LinkedInCredential {
  id: string;
  accessToken?: string | null;
  refreshToken?: string | null;
  grantedScopes?: string[] | null;
}

export const LINKEDIN_MESSAGING_SCOPES = new Set([
  'r_member_mailbox',
  'r_messages',
  'w_member_mailbox',
]);
