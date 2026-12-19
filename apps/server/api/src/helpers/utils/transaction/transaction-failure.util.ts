import { isTransientDatabaseFailure } from '@api/shared/utils/transient-database-failure.util';
import { readRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import { HttpException } from '@nestjs/common';

/** The only codes a report may repeat, and what each one means. */
const REASON_BY_CODE = new Map([
  ['P1001', 'connection'],
  ['P1002', 'connection'],
  ['P1008', 'timeout'],
  ['P1017', 'connection'],
  ['P2024', 'pool_timeout'],
  ['P2028', 'transaction_expired'],
  ['P2034', 'write_conflict'],
  ['TransactionWriteConflict', 'write_conflict'],
  ['40001', 'write_conflict'],
  ['40P01', 'write_conflict'],
  ['P2002', 'unique_constraint'],
  ['23505', 'unique_constraint'],
  ['P2003', 'foreign_key'],
  ['23503', 'foreign_key'],
  ['P2004', 'check_constraint'],
  ['23514', 'check_constraint'],
  ['P2011', 'null_constraint'],
  ['23502', 'null_constraint'],
  ['P2025', 'record_not_found'],
  ['INSUFFICIENT_CREDITS', 'insufficient_credits'],
  ['CREDIT_GRANT_BILLING_ACCOUNT_MISMATCH', 'billing_account_mismatch'],
  ['RESERVATION_NOT_SETTLEABLE', 'reservation_not_settleable'],
  ['SETTLEMENT_AMOUNT_MISMATCH', 'settlement_amount_mismatch'],
  ['SETTLEMENT_EXCEEDS_RESERVATION', 'settlement_exceeds_reservation'],
  ['BIND_EXCEEDS_RESERVATION', 'bind_exceeds_reservation'],
] as const);

type AllowedCode = Parameters<(typeof REASON_BY_CODE)['get']>[0];
type TransactionFailure = { code?: AllowedCode; reason: string };

function isAllowedCode(value: unknown): value is AllowedCode {
  return (REASON_BY_CODE as ReadonlyMap<unknown, string>).has(value);
}

/**
 * Names why a transaction aborted without repeating the error itself: Prisma
 * messages and stacks carry the query and its values.
 */
export function describeTransactionFailure(error: unknown): TransactionFailure {
  const failure = readRecord(error);
  const meta = readRecord(failure.meta);
  const adapterError = readRecord(meta.driverAdapterError);
  // The innermost code first: a raw query wraps its SQLSTATE in a generic one.
  const code = [
    readRecord(adapterError.cause).originalCode,
    meta.code,
    readRecord(failure.cause).originalCode,
    failure.code,
    failure.errorCode,
    failure.message,
  ].find(isAllowedCode);
  if (code) return { code, reason: REASON_BY_CODE.get(code) ?? 'unexpected' };
  if (error instanceof HttpException && error.getStatus() < 500)
    return { reason: 'refused' };
  return {
    reason: isTransientDatabaseFailure(error) ? 'connection' : 'unexpected',
  };
}
