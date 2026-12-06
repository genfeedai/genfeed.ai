import type { LoggerService } from '@libs/logger/logger.service';

/**
 * A read that failed because the schema is not migrated yet (Prisma P2021, a
 * missing table, or P2022, a missing column) is a new build booting before its
 * migration ran: the migration clears it, and the caller still gets the error.
 * Anything else is a fault.
 */
export function logReadFailure(
  logger: LoggerService | undefined,
  message: string,
  context: { error: unknown } & Record<string, unknown>,
): void {
  const code = (context.error as { code?: unknown } | null)?.code;
  if (code === 'P2021' || code === 'P2022') {
    logger?.warn(message, context);
    return;
  }
  logger?.error(message, context);
}
