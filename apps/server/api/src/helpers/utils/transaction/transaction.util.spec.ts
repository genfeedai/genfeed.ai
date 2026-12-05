import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { TransactionUtil } from './transaction.util';

type LogEntry = { level: 'error' | 'warn'; message: string };

describe('TransactionUtil.runInTransaction', () => {
  const entries: LogEntry[] = [];
  const logger = {
    error: (message: string) => entries.push({ level: 'error', message }),
    warn: (message: string) => entries.push({ level: 'warn', message }),
  } as unknown as LoggerService;

  const utilWith = (transaction: () => Promise<unknown>) =>
    new TransactionUtil(
      { $transaction: transaction } as unknown as PrismaService,
      logger,
    );

  beforeEach(() => {
    entries.length = 0;
  });

  it('returns the result of the transaction and logs nothing', async () => {
    const result = await utilWith(async () => 'done').runInTransaction(
      async () => 'ignored',
    );

    expect(result).toBe('done');
    expect(entries).toEqual([]);
  });

  it('logs a warning, and rethrows, when the transaction hit a write conflict', async () => {
    const conflict = Object.assign(new Error('Transaction failed'), {
      code: 'P2034',
    });

    await expect(
      utilWith(() => Promise.reject(conflict)).runInTransaction(
        async () => undefined,
      ),
    ).rejects.toBe(conflict);

    expect(entries).toEqual([
      { level: 'warn', message: 'Transaction aborted' },
    ]);
  });

  it('logs any other failure as an error and rethrows it', async () => {
    const failure = new Error('constraint violated');

    await expect(
      utilWith(() => Promise.reject(failure)).runInTransaction(
        async () => undefined,
      ),
    ).rejects.toBe(failure);

    expect(entries).toEqual([
      { level: 'error', message: 'Transaction aborted' },
    ]);
  });
});
