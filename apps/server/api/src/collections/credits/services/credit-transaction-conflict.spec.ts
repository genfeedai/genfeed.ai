import { describe, expect, it } from 'vitest';

import {
  isCreditTransactionConflict,
  retryOnCreditConflict,
} from './credit-transaction-conflict';

function adapterError(message: string, cause: Record<string, unknown>): Error {
  return Object.assign(new Error(message), {
    cause,
    name: 'DriverAdapterError',
  });
}

describe('isCreditTransactionConflict', () => {
  it.each([
    ['P2034', { code: 'P2034' }],
    [
      'top-level adapter write conflict',
      adapterError('TransactionWriteConflict', {
        kind: 'TransactionWriteConflict',
        originalCode: '40001',
      }),
    ],
    [
      'top-level adapter write conflict without SQLSTATE',
      adapterError('TransactionWriteConflict', {
        kind: 'TransactionWriteConflict',
      }),
    ],
    [
      'adapter deadlock cause',
      adapterError('DriverAdapterError', { originalCode: '40P01' }),
    ],
    [
      'raw query P2010 with SQLSTATE 40001',
      { code: 'P2010', meta: { code: '40001' } },
    ],
    [
      'raw query P2010 with adapter cause',
      {
        code: 'P2010',
        meta: {
          driverAdapterError: { cause: { originalCode: '40P01' } },
        },
      },
    ],
  ])('treats %s as retryable', (_label, error) => {
    expect(isCreditTransactionConflict(error)).toBe(true);
  });

  it.each([
    ['null', null],
    ['plain error', new Error('boom')],
    ['unique violation', { code: 'P2002' }],
    [
      'adapter write conflict message on another error name',
      Object.assign(new Error('TransactionWriteConflict'), { cause: {} }),
    ],
    [
      'adapter error with another SQLSTATE',
      adapterError('DriverAdapterError', { originalCode: '23505' }),
    ],
    ['P2010 with another SQLSTATE', { code: 'P2010', meta: { code: '23505' } }],
  ])('does not retry %s', (_label, error) => {
    expect(isCreditTransactionConflict(error)).toBe(false);
  });
});

describe('retryOnCreditConflict', () => {
  const conflict = Object.assign(new Error('conflict'), { code: 'P2034' });

  it('returns the result of a run that succeeds after conflicts', async () => {
    let calls = 0;
    const result = await retryOnCreditConflict(async () => {
      calls += 1;
      if (calls < 3) throw conflict;
      return 'done';
    });
    expect(result).toBe('done');
    expect(calls).toBe(3);
  });

  it('gives up on the third conflict', async () => {
    let calls = 0;
    await expect(
      retryOnCreditConflict(async () => {
        calls += 1;
        throw conflict;
      }),
    ).rejects.toBe(conflict);
    expect(calls).toBe(3);
  });

  it('does not retry an error that is not a conflict', async () => {
    let calls = 0;
    await expect(
      retryOnCreditConflict(async () => {
        calls += 1;
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(calls).toBe(1);
  });
});
