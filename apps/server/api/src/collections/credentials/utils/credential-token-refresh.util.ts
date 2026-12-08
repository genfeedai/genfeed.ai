/** A provider service that can refresh one brand account's token. */
export interface TokenRefreshService {
  refreshToken(
    orgId: string,
    brandId: string,
    credentialId?: string,
  ): Promise<unknown>;
}

/** Fields a manual refresh reads, so a failed one can tell a peer's refresh. */
export const REFRESH_CREDENTIAL_SELECT = {
  accessToken: true,
  brandId: true,
  id: true,
  organizationId: true,
  platform: true,
  refreshToken: true,
} as const;
