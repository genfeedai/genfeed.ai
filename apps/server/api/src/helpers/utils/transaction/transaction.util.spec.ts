import {
  BusinessLogicException,
  InsufficientCreditsException,
} from '@api/exceptions/business-logic.exception';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { TransactionUtil } from './transaction.util';

type LogEntry = { level: 'error' | 'warn'; message: string; rest: unknown[] };

const SECRET = 'owner@example.com';

describe('TransactionUtil.runInTransaction', () => {
  const entries: LogEntry[] = [];
  const logger = createMockLogger({
    error: (message: string, ...rest: unknown[]) =>
      entries.push({ level: 'error', message, rest }),
    warn: (message: string, ...rest: unknown[]) =>
      entries.push({ level: 'warn', message, rest }),
  });

  const utilWith = (transaction: () => Promise<unknown>) =>
    new TransactionUtil(asPrismaService({ $transaction: transaction }), logger);

  const abortWith = async (
    failure: unknown,
    options: Parameters<TransactionUtil['runInTransaction']>[1],
  ) => {
    await expect(
      utilWith(() => Promise.reject(failure)).runInTransaction(
        async () => undefined,
        options,
      ),
    ).rejects.toBe(failure);
  };

  beforeEach(() => {
    entries.length = 0;
  });

  it('returns the result of the transaction and logs nothing', async () => {
    const result = await utilWith(async () => 'done').runInTransaction(
      async () => 'ignored',
      { operation: 'credits.add' },
    );

    expect(result).toBe('done');
    expect(entries).toEqual([]);
  });

  it('tells two callers that abort for different reasons apart without their values', async () => {
    const conflict = Object.assign(
      new Error(`could not serialize UPDATE wallets SET email = '${SECRET}'`),
      { code: 'P2034', meta: { query: SECRET } },
    );
    const duplicate = Object.assign(
      new Error(`Unique constraint failed for ${SECRET}`),
      { code: 'P2002', meta: { target: [SECRET] } },
    );

    await abortWith(conflict, { operation: 'credits.deduct' });
    await abortWith(duplicate, { operation: 'credits.transfer' });

    expect(entries).toEqual([
      {
        level: 'warn',
        message: 'Transaction aborted: credits.deduct (write_conflict)',
        rest: [
          {
            code: 'P2034',
            operation: 'credits.deduct',
            reason: 'write_conflict',
          },
        ],
      },
      {
        level: 'error',
        message: 'Transaction aborted: credits.transfer (unique_constraint)',
        rest: [
          undefined,
          {
            code: 'P2002',
            operation: 'credits.transfer',
            reason: 'unique_constraint',
          },
        ],
      },
    ]);
    expect(JSON.stringify(entries)).not.toContain(SECRET);
  });

  it.each([
    [
      'the SQLSTATE under a raw query failure',
      Object.assign(new Error(SECRET), {
        code: 'P2010',
        meta: { driverAdapterError: { cause: { originalCode: '23514' } } },
      }),
      { code: '23514', reason: 'check_constraint' },
    ],
    [
      'the SQLSTATE under an adapter failure',
      Object.assign(new Error(SECRET), { cause: { originalCode: '23505' } }),
      { code: '23505', reason: 'unique_constraint' },
    ],
    [
      'a wallet that cannot cover the work',
      new InsufficientCreditsException(50, 3),
      { code: 'INSUFFICIENT_CREDITS', reason: 'insufficient_credits' },
    ],
    [
      'any other refusal, without its own wording or code',
      new BusinessLogicException(SECRET, { owner: SECRET }, SECRET),
      { reason: 'refused' },
    ],
    [
      'a code nobody allowed as unexpected, without repeating it',
      Object.assign(new Error(SECRET), { code: SECRET }),
      { reason: 'unexpected' },
    ],
    ['a thrown value that is not an error', SECRET, { reason: 'unexpected' }],
  ])('names %s', async (_case, failure, expected) => {
    await abortWith(failure, { operation: 'credits.add' });

    expect(entries).toEqual([
      {
        level: 'error',
        message: `Transaction aborted: credits.add (${expected.reason})`,
        rest: [undefined, { ...expected, operation: 'credits.add' }],
      },
    ]);
    expect(JSON.stringify(entries)).not.toContain(SECRET);
  });

  it.each([
    [
      '40001',
      Object.assign(new Error(SECRET), {
        code: 'P2010',
        meta: { driverAdapterError: { cause: { originalCode: '40001' } } },
      }),
    ],
    [
      '40P01',
      Object.assign(new Error(SECRET), { cause: { originalCode: '40P01' } }),
    ],
  ])(
    'warns about a write conflict wrapped by the driver (%s), which is retried',
    async (code, failure) => {
      await abortWith(failure, { operation: 'credits.deduct' });

      expect(entries).toEqual([
        {
          level: 'warn',
          message: 'Transaction aborted: credits.deduct (write_conflict)',
          rest: [
            { code, operation: 'credits.deduct', reason: 'write_conflict' },
          ],
        },
      ]);
    },
  );

  it('warns about a dropped connection that carries no code', async () => {
    await abortWith(new Error('Connection terminated unexpectedly'), {
      operation: 'credits.reset',
    });

    expect(entries).toEqual([
      {
        level: 'warn',
        message: 'Transaction aborted: credits.reset (connection)',
        rest: [{ operation: 'credits.reset', reason: 'connection' }],
      },
    ]);
  });

  it.each([
    ['reservation.reserve', 'warn'],
    ['reservation.settle', 'error'],
    ['credits.deduct', 'error'],
  ] as const)(
    'reports a wallet that cannot cover %s as %s',
    async (operation, level) => {
      await abortWith(new InsufficientCreditsException(8, 0), {
        operation,
        willRetry: () => undefined,
      });

      expect(entries).toMatchObject([
        {
          level,
          message: `Transaction aborted: ${operation} (insufficient_credits)`,
        },
      ]);
    },
  );

  it('still reports a hold that aborts for any other reason', async () => {
    await abortWith(new Error('boom'), { operation: 'reservation.reserve' });

    expect(entries).toMatchObject([
      {
        level: 'error',
        message: 'Transaction aborted: reservation.reserve (unexpected)',
      },
    ]);
  });

  it("lets the caller's retry policy choose the level", async () => {
    const conflict = Object.assign(new Error('conflict'), { code: 'P2034' });

    await abortWith(conflict, {
      operation: 'reservation.settle',
      willRetry: () => false,
    });

    expect(entries).toMatchObject([
      {
        level: 'error',
        message: 'Transaction aborted: reservation.settle (write_conflict)',
      },
    ]);
  });
});
