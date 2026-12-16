import { HandleErrors } from '@api/helpers/decorators/error-handler.decorator';
import type { LoggerService } from '@libs/logger/logger.service';
import { describe, expect, it, vi } from 'vitest';

function createFixture(impl: () => Promise<string>) {
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  } as unknown as LoggerService;

  class SampleService {
    constructor(readonly logger: LoggerService) {}

    @HandleErrors('get or create balance', 'credits')
    async run(): Promise<string> {
      return impl();
    }
  }

  return { logger, service: new SampleService(logger) };
}

describe('HandleErrors', () => {
  it.each([
    [
      'Prisma P2034 write conflict',
      Object.assign(
        new Error(
          'Transaction failed due to a write conflict or a deadlock. Please retry your transaction',
        ),
        { code: 'P2034' },
      ),
    ],
    [
      'DriverAdapterError TransactionWriteConflict',
      Object.assign(new Error('TransactionWriteConflict'), {
        name: 'DriverAdapterError',
      }),
    ],
    [
      'Prisma P2028 transaction start timeout',
      Object.assign(
        new Error('Unable to start a transaction in the given time'),
        { code: 'P2028' },
      ),
    ],
  ])(
    'logs %s as a warning instead of an error while rethrowing for transaction retry',
    async (_label, error) => {
      const { logger, service } = createFixture(() => Promise.reject(error));

      await expect(service.run()).rejects.toBe(error);
      expect(logger.warn).toHaveBeenCalledWith(
        'SampleService.run transient transaction failure',
        expect.objectContaining({
          context: 'credits',
          error: error.message,
          operation: 'get or create balance',
        }),
      );
      expect(logger.error).not.toHaveBeenCalled();
    },
  );

  it('logs non-transient failures as errors and rethrows', async () => {
    const error = new Error('unexpected database failure');
    const { logger, service } = createFixture(() => Promise.reject(error));

    await expect(service.run()).rejects.toBe(error);
    expect(logger.error).toHaveBeenCalledWith(
      'SampleService.run failed',
      expect.objectContaining({
        context: 'credits',
        error: 'unexpected database failure',
        operation: 'get or create balance',
      }),
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
