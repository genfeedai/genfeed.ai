import { isInvalidGrantError } from '@api/collections/credentials/utils/credential-refresh-policy.util';
import { isRecord } from '@genfeedai/utils/data/extract.util';

const REFUSED_REFRESH_TOKEN_PATTERN =
  /(invalid|expired|revoked) refresh token|refresh token (is |has )?(invalid|expired|been revoked|revoked)/i;

/**
 * True when Pinterest refused the refresh token. Its v5 errors are
 * `{ code, message }` rather than OAuth's `error` field, so a 400 or 401 also
 * counts when the message says the refresh token itself is unusable. A 401 for
 * the app's own client credentials does not.
 */
export function isPinterestRefreshRefusedError(error: unknown): boolean {
  if (isInvalidGrantError(error)) return true;
  if (!isRecord(error) || !isRecord(error.response)) return false;

  const { data, status } = error.response;
  return (
    (status === 400 || status === 401) &&
    isRecord(data) &&
    typeof data.message === 'string' &&
    REFUSED_REFRESH_TOKEN_PATTERN.test(data.message)
  );
}
