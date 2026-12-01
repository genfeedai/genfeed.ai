import { isTransientDatabaseFailure } from '@api/shared/utils/transient-database-failure.util';
import { describe, expect, it } from 'vitest';

describe('isTransientDatabaseFailure', () => {
  it.each([
    [{ code: 'P2024', message: 'pool' }],
    [{ code: 'P1001', message: 'unreachable' }],
    [new Error('timeout exceeded when trying to connect')],
    [new Error('Connection terminated unexpectedly')],
    [new Error('TransactionWriteConflict')],
  ])('treats %o as transient', (error) => {
    expect(isTransientDatabaseFailure(error)).toBe(true);
  });

  it.each([
    [new Error('Unique constraint failed')],
    [{ code: 'P2002', message: 'duplicate' }],
    ['timeout exceeded when trying to connect'],
    [null],
    [undefined],
  ])('does not treat %o as transient', (error) => {
    expect(isTransientDatabaseFailure(error)).toBe(false);
  });
});
