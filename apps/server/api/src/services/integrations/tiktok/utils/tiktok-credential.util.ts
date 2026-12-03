import type { CredentialDocument } from '@api/collections/credentials/credential.types';

export interface TikTokTokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  scope?: string;
}

export function normalizeCredential(
  credential: CredentialDocument,
): CredentialDocument {
  return {
    ...credential,
    oauthTokenHash: credential.oauthTokenHash ?? '',
  };
}
