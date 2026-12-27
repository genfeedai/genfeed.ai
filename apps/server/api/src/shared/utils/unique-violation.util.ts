import { readRecord } from '@genfeedai/contracts/constants/type-guards.constant';

/**
 * Name of the unique index a failed write ran into, or undefined when the
 * error is not a unique violation or names no index.
 *
 * The PostgreSQL driver adapter reports the index under
 * `meta.driverAdapterError`. It never fills `meta.target`.
 */
export function uniqueViolationIndex(error: unknown): string | undefined {
  const { code, meta } = readRecord(error);
  if (code !== 'P2002') {
    return undefined;
  }
  const adapterError = readRecord(readRecord(meta).driverAdapterError);
  const { index } = readRecord(readRecord(adapterError.cause).constraint);
  return typeof index === 'string' ? index : undefined;
}
