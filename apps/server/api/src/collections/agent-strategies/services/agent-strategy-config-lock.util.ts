import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/** Serializes writes to one strategy's config until the transaction ends. */
export const lockAgentStrategy = traced(
  'lockAgentStrategy',
  async (
    transaction: Prisma.TransactionClient,
    strategyId: string,
  ): Promise<void> => {
    const key = `agent-strategy-config:${strategyId}`;
    // sql-risk-audit: ignore raw-sql-review -- takes an advisory lock and reads no table.
    await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
  },
);
