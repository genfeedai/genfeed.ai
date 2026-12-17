import { setTimeout as delay } from 'node:timers/promises';
import { traced } from '@libs/tracing/traced';

function isRetryableSqlState(code: unknown): boolean {
  return code === '40001' || code === '40P01';
}

function isAdapterWriteConflict(error: object): boolean {
  // Prisma 7 adapter-pg raises ORM-level Serializable aborts as a top-level
  // DriverAdapterError (no `code`) whose message is the conflict kind.
  if (
    'name' in error &&
    error.name === 'DriverAdapterError' &&
    'message' in error &&
    error.message === 'TransactionWriteConflict'
  )
    return true;
  return (
    'cause' in error &&
    !!error.cause &&
    typeof error.cause === 'object' &&
    'originalCode' in error.cause &&
    isRetryableSqlState(error.cause.originalCode)
  );
}

export function isCreditTransactionConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if (isAdapterWriteConflict(error)) return true;
  if (!('code' in error)) return false;
  if (error.code === 'P2034') return true;
  if (error.code !== 'P2010' || !('meta' in error)) return false;
  const metadata = error.meta;
  if (!metadata || typeof metadata !== 'object') return false;
  if ('code' in metadata && isRetryableSqlState(metadata.code)) return true;
  // Prisma 7 adapter-pg wraps raw wallet UPDATE SQLSTATE inside DriverAdapterError.
  if (!('driverAdapterError' in metadata)) return false;
  const adapterError = metadata.driverAdapterError;
  if (
    !adapterError ||
    typeof adapterError !== 'object' ||
    !('cause' in adapterError)
  )
    return false;
  const cause = adapterError.cause;
  return (
    !!cause &&
    typeof cause === 'object' &&
    'originalCode' in cause &&
    isRetryableSqlState(cause.originalCode)
  );
}

// Match workflow funding's initial backoff. Immediate retries can exhaust
// every attempt before the competing wallet transaction commits.
const CREDIT_CONFLICT_BACKOFF_MS = 50;

/** Runs a ledger transaction again, up to `attempts` times, after a serializable conflict. */
export const retryOnCreditConflict = traced(
  'retryOnCreditConflict',
  async <T>(run: () => Promise<T>, attempts = 3): Promise<T> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await run();
      } catch (error: unknown) {
        if (!isCreditTransactionConflict(error) || attempt >= attempts) {
          throw error;
        }
        await delay(CREDIT_CONFLICT_BACKOFF_MS * attempt * (1 + Math.random()));
      }
    }
  },
);
