import { getErrorMessage } from '@libs/utils/error/get-error-message.util';

/**
 * Fails a queued refresh job so the queue retries it. The refresh service has
 * already logged the failure at the level it deserves, so this error is never
 * reported again; it names the platform for the queue's own failure record.
 */
export class CredentialRefreshAttemptFailedError extends Error {
  override readonly name = 'CredentialRefreshAttemptFailedError';

  constructor(platform: unknown, cause: unknown) {
    super(
      `${String(platform)} token refresh failed: ${getErrorMessage(cause)}`,
      { cause },
    );
  }
}
