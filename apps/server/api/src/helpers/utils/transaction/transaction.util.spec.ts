import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { TransactionUtil } from './transaction.util';

describe('TransactionUtil.runInTransaction', () => {
  const logger = { error: vi.fn(), warn: vi.fn() };

  const utilFailingWith = (error: unknown) =>
    new TransactionUtil(
      {
        $transaction: vi.fn().mockRejectedValue(error),
      } as unknown as PrismaService,
      logger as unknown as LoggerService,
    );

  beforeEach(() => {
    logger.error.mockReset();
    logger.warn.mockReset();
  });

  it('warns, and rethrows, when the transaction hit a write conflict', async () => {
    const conflict = Object.assign(new Error('Transaction failed'), {
      code: 'P2034',
    });

    await expect(
      utilFailingWith(conflict).runInTransaction(async () => undefined),
    ).rejects.toBe(conflict);

    expect(logger.warn).toHaveBeenCalledWith(
      'Transaction aborted',
      expect.anything(),
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('reports any other failure as an error and rethrows it', async () => {
    const failure = new Error('constraint violated');

    await expect(
      utilFailingWith(failure).runInTransaction(async () => undefined),
    ).rejects.toBe(failure);

    expect(logger.error).toHaveBeenCalledWith(
      'Transaction aborted',
      expect.anything(),
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
