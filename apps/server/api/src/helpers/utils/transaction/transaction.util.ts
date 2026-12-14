import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isTransientDatabaseFailure } from '@api/shared/utils/transient-database-failure.util';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export type PrismaTransactionClient = Prisma.TransactionClient;
type PrismaTransactionOptions = {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  maxWait?: number;
  timeout?: number;
  /** Return undefined for failures outside the caller's retry policy. */
  willRetry?: (error: unknown) => boolean | undefined;
};

/**
 * Transaction utility for running database operations atomically.
 *
 * Usage:
 * ```
 * await this.transactionUtil.runInTransaction(async (tx) => {
 *   await this.usersService.create(userData, tx);
 *   await this.creditsService.create(creditData, tx);
 * });
 * ```
 */
@Traced()
@Injectable()
export class TransactionUtil {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly loggerService: LoggerService,
  ) {}

  /**
   * Execute a function within a Prisma transaction.
   * Automatically commits on success or rolls back on error.
   *
   * @param fn - Function to execute within the transaction
   * @param options - Optional Prisma transaction options
   * @returns Result of the function
   * @throws Error if transaction fails
   */
  async runInTransaction<T>(
    fn: (tx: PrismaTransactionClient) => Promise<T>,
    options?: PrismaTransactionOptions,
  ): Promise<T> {
    try {
      return await this.prismaService.$transaction(
        (tx) => fn(tx),
        options
          ? {
              isolationLevel: options.isolationLevel,
              maxWait: options.maxWait,
              timeout: options.timeout,
            }
          : undefined,
      );
    } catch (error) {
      // A write conflict, an exhausted pool or a dropped connection goes away
      // on its own, and the caller (a webhook Replicate delivers again, a
      // queued job) retries it, so it is not a fault of this code.
      const log =
        (options?.willRetry?.(error) ?? isTransientDatabaseFailure(error))
          ? this.loggerService.warn.bind(this.loggerService)
          : this.loggerService.error.bind(this.loggerService);
      log('Transaction aborted', {
        error: (error as Error)?.message,
        stack: (error as Error)?.stack,
      });

      throw error;
    }
  }

  /**
   * Check if transactions are supported.
   * Always returns true for Prisma (supported in all environments).
   */
  async isTransactionSupported(): Promise<boolean> {
    try {
      await this.prismaService.$transaction(async () => {
        // no-op to test transaction support
      });
      return true;
    } catch {
      return false;
    }
  }
}
