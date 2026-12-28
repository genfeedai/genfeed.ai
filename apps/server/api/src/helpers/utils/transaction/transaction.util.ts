import { describeTransactionFailure } from '@api/helpers/utils/transaction/transaction-failure.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isTransientDatabaseFailure } from '@api/shared/utils/transient-database-failure.util';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export type PrismaTransactionClient = Prisma.TransactionClient;

/** Every transaction a report can name. Add the caller here, never its input. */
export type TransactionOperation =
  | 'credits.add'
  | 'credits.deduct'
  | 'credits.refund'
  | 'credits.reset'
  | 'credits.transfer'
  | 'onboarding.answers'
  | 'onboarding.claim'
  | 'onboarding.missions'
  | 'reservation.bind'
  | 'reservation.owe'
  | 'reservation.recover'
  | 'reservation.release'
  | 'reservation.reserve'
  | 'reservation.settle';

type PrismaTransactionOptions = {
  /** Names the caller in the report of an aborted transaction. */
  operation: TransactionOperation;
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
 * }, { operation: 'credits.add' });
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
   * @param options - Operation name and Prisma transaction options
   * @returns Result of the function
   * @throws Error if transaction fails
   */
  async runInTransaction<T>(
    fn: (tx: PrismaTransactionClient) => Promise<T>,
    options: PrismaTransactionOptions,
  ): Promise<T> {
    try {
      return await this.prismaService.$transaction((tx) => fn(tx), {
        isolationLevel: options.isolationLevel,
        maxWait: options.maxWait,
        timeout: options.timeout,
      });
    } catch (error) {
      // A write conflict, an exhausted pool or a dropped connection goes away
      // on its own, and the caller (a webhook Replicate delivers again, a
      // queued job) retries it, so it is not a fault of this code.
      const failure = describeTransactionFailure(error);
      const message = `Transaction aborted: ${options.operation} (${failure.reason})`;
      const context = { ...failure, operation: options.operation };
      // A hold asks whether the wallet can pay, before any work starts, so "no"
      // is an answer. Later operations may abort after the work was delivered.
      const isRefusedHold =
        options.operation === 'reservation.reserve' &&
        failure.code === 'INSUFFICIENT_CREDITS';
      if (
        isRefusedHold ||
        (options.willRetry?.(error) ??
          // A raw query wraps its serialization failure in a generic code.
          (failure.reason === 'write_conflict' ||
            isTransientDatabaseFailure(error)))
      ) {
        this.loggerService.warn(message, context);
      } else {
        this.loggerService.error(message, undefined, context);
      }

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
