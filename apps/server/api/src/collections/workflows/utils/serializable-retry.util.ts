import { sleep } from '@genfeedai/helpers/async/sleep';
import type { Prisma } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';

// Postgres aborts a Serializable transaction (P2034, or the driver adapter's
// TransactionWriteConflict) when it overlaps a concurrent one. Sweeps that fire
// in the same second hit this in the hidden-mirror transaction, and a run with
// `attempts: 1` then fails for good, so the whole transaction is retried.
// Raw queries with adapter-pg wrap the same abort as P2010 with nested
// PostgreSQL SQLSTATE 40001; that exact representation is also retried.
//
// P2028 "Unable to start a transaction in the given time" means the pool could
// not hand out a connection before `maxWait` elapsed, so the callback never ran
// and re-running it is safe. Other P2028 variants (commit timeout, closed
// transaction) can leave the outcome unknown and are not retried. Pool
// pressure clears over seconds rather than milliseconds, so it backs off longer.
const MAX_TRANSACTION_START_ATTEMPTS = 5;
const TRANSACTION_START_BACKOFF_MS = 500;

// PostgreSQL tracks Serializable reads by index page, so transactions on
// unrelated rows conflict whenever their keys share a page, which executions
// created together on the hour always do. About one transaction commits per
// overlap, so a short fixed delay keeps the burst overlapping until the
// attempts run out. The window doubles instead, until the burst fits in it.
export const MAX_SERIALIZABLE_CONFLICT_ATTEMPTS = 10;
const SERIALIZABLE_CONFLICT_BACKOFF_MS = 25;
const MAX_SERIALIZABLE_CONFLICT_WINDOW_MS = 4_000;

type SerializableClient = {
  $transaction<T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>,
    options: { isolationLevel: 'Serializable' },
  ): Promise<T>;
};

export function isSerializationFailure(error: unknown): boolean {
  if (error === null || typeof error !== 'object') {
    return false;
  }
  const { code, message, name } = error as Record<string, unknown>;
  return (
    code === 'P2034' ||
    (name === 'DriverAdapterError' && message === 'TransactionWriteConflict') ||
    isRawQuerySerializationFailure(error)
  );
}

function isRawQuerySerializationFailure(error: unknown): boolean {
  // adapter-pg wraps a raw-query PostgreSQL serialization abort as P2010.
  // Only this proven SQLSTATE denotes an aborted transaction safe to retry.
  if (!isRecord(error) || error.code !== 'P2010' || !isRecord(error.meta))
    return false;
  const adapterError = error.meta.driverAdapterError;
  return (
    isRecord(adapterError) &&
    isRecord(adapterError.cause) &&
    adapterError.cause.originalCode === '40001'
  );
}

/** Waits for a random moment in a window that doubles with every conflict. */
export function waitForConflictBackoff(attempt: number): Promise<void> {
  const window = Math.min(
    SERIALIZABLE_CONFLICT_BACKOFF_MS * 2 ** (attempt + 1),
    MAX_SERIALIZABLE_CONFLICT_WINDOW_MS,
  );
  return sleep(SERIALIZABLE_CONFLICT_BACKOFF_MS + window * Math.random());
}

export function isTransactionStartFailure(error: unknown): boolean {
  if (error === null || typeof error !== 'object') {
    return false;
  }
  const { code, message } = error as Record<string, unknown>;
  return (
    code === 'P2028' &&
    typeof message === 'string' &&
    message.includes('Unable to start a transaction')
  );
}

/**
 * Retries only the failure to obtain a transaction. The callback never ran, so
 * re-running it is safe for any isolation level, including callers whose own
 * conflict handling must not see the pool-pressure error.
 */
export function retryTransactionStart<T>(run: () => Promise<T>): Promise<T> {
  return retryTransaction(run, 'start-only');
}

export function runSerializableWithRetry<T>(
  prisma: SerializableClient,
  callback: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return retryAbortedTransaction(() =>
    prisma.$transaction(callback, { isolationLevel: 'Serializable' }),
  );
}

// A confirmed abort is safe to retry even for a transaction using an
// advisory lock under ReadCommitted. Never replay an ambiguous commit.
export function retryAbortedTransaction<T>(run: () => Promise<T>): Promise<T> {
  return retryTransaction(run, 'start-or-abort');
}

async function retryTransaction<T>(
  run: () => Promise<T>,
  policy: 'start-only' | 'start-or-abort',
): Promise<T> {
  let startFailures = 0;
  let conflicts = 0;
  for (;;) {
    try {
      return await run();
    } catch (error: unknown) {
      if (isTransactionStartFailure(error)) {
        startFailures += 1;
        if (startFailures >= MAX_TRANSACTION_START_ATTEMPTS) throw error;
        await sleep(
          TRANSACTION_START_BACKOFF_MS * startFailures * (1 + Math.random()),
        );
        continue;
      }
      if (policy === 'start-only' || !isSerializationFailure(error)) {
        throw error;
      }
      conflicts += 1;
      if (conflicts >= MAX_SERIALIZABLE_CONFLICT_ATTEMPTS) throw error;
      await waitForConflictBackoff(conflicts);
    }
  }
}
