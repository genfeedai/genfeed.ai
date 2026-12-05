import { isTransientDatabaseFailure } from '@api/shared/utils/transient-database-failure.util';
import type { LoggerService } from '@libs/logger/logger.service';
import { isConnectFailure } from './connect-failure.util';

/**
 * Logs a failed token refresh. A connect failure, or a database failure that
 * clears on its own, says nothing about the account: the refresh cron retries
 * it and reports one error if its last attempt fails too, so logging an error
 * here as well would raise one error per attempt. Anything else is an error.
 */
export function logTokenRefreshFailure(
  logger: Pick<LoggerService, 'error' | 'warn'>,
  caller: string,
  error: unknown,
): void {
  if (isConnectFailure(error) || isTransientDatabaseFailure(error)) {
    logger.warn(`${caller} failed, will be retried`, error);
    return;
  }
  logger.error(`${caller} failed`, error);
}
