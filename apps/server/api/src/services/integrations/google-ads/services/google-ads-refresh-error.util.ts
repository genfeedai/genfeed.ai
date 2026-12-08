import { isAxiosError } from 'axios';

/**
 * True only when Google's token endpoint definitively rejected the stored
 * refresh token (revoked, expired, or the user removed access): HTTP 400/401
 * with `error: invalid_grant`. Network failures, 5xx, rate limits and
 * `invalid_client` (this deployment's own OAuth app config) leave the grant
 * intact, so they must never disconnect the account.
 */
export function isGoogleRefreshTokenRejectedError(error: unknown): boolean {
  if (!isAxiosError(error)) {
    return false;
  }

  const status = error.response?.status;
  const data: unknown = error.response?.data;
  const oauthError =
    typeof data === 'object' && data !== null && 'error' in data
      ? (data as { error?: unknown }).error
      : undefined;

  return (status === 400 || status === 401) && oauthError === 'invalid_grant';
}
