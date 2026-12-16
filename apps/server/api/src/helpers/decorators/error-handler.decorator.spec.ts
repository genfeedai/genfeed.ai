import { HandleErrors } from '@api/helpers/decorators/error-handler.decorator';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { LoggerService } from '@libs/logger/logger.service';
import { describe, expect, it } from 'vitest';

interface LoggedEntry {
  message: string;
  meta: unknown;
}

function createFixture(impl: () => Promise<string>) {
  const warnings: LoggedEntry[] = [];
  const errors: LoggedEntry[] = [];
  const logger = createMockLogger({
    error: (message: string, meta?: unknown) => {
      errors.push({ message, meta });
    },
    warn: (message: string, meta?: unknown) => {
      warnings.push({ message, meta });
    },
  });

  class SampleService {
    constructor(readonly logger: LoggerService) {}

    @HandleErrors('get or create balance', 'credits')
    async run(): Promise<string> {
      return impl();
    }
  }

  return { errors, service: new SampleService(logger), warnings };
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
      const { errors, service, warnings } = createFixture(() =>
        Promise.reject(error),
      );

      await expect(service.run()).rejects.toBe(error);
      expect(warnings).toEqual([
        {
          message: 'SampleService.run transient transaction failure',
          meta: expect.objectContaining({
            context: 'credits',
            error: error.message,
            operation: 'get or create balance',
          }),
        },
      ]);
      expect(errors).toEqual([]);
    },
  );

  it('logs non-transient failures as errors and rethrows', async () => {
    const error = new Error('unexpected database failure');
    const { errors, service, warnings } = createFixture(() =>
      Promise.reject(error),
    );

    await expect(service.run()).rejects.toBe(error);
    expect(errors).toEqual([
      {
        message: 'SampleService.run failed',
        meta: expect.objectContaining({
          context: 'credits',
          error: 'unexpected database failure',
          operation: 'get or create balance',
        }),
      },
    ]);
    expect(warnings).toEqual([]);
  });
});
