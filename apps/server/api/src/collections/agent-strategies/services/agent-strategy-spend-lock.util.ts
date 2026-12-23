import {
  createPrismaPgConfig,
  POSTGRES_CA_FILE_ENV_KEYS,
} from '@libs/prisma/prisma-pg-config';
import { traced } from '@libs/tracing/traced';
import { Client } from 'pg';

const LOCK_WAIT_MS = 60_000;

/**
 * Lets one run of a strategy, and of a brand with its own limit, be admitted at
 * a time, across processes. Both locks sit on one connection of their own, so
 * holding them while the run is queued cannot starve the query pool, and
 * closing the connection releases them.
 *
 * Every caller takes the strategy before the brand, so two admissions cannot
 * wait for each other, and a brand is never held by a run waiting its turn on
 * its strategy.
 */
export const withStrategySpendLock = traced(
  'withStrategySpendLock',
  async <T>(
    config: { get(key: string): string | undefined },
    scope: { organizationId: string; strategyId: string; brandId?: string },
    run: () => Promise<T>,
  ): Promise<T> => {
    const connectionString = config.get('DATABASE_URL');
    if (typeof connectionString !== 'string' || !connectionString)
      throw new Error('DATABASE_URL environment variable is not set');
    const client = new Client(
      createPrismaPgConfig(connectionString, {
        caFilePaths: POSTGRES_CA_FILE_ENV_KEYS.map((key) => config.get(key)),
      }),
    );
    // A dropped connection surfaces on the next query; without a listener it
    // would take the process down.
    client.on('error', () => {});
    await client.connect();
    const { organizationId, strategyId, brandId } = scope;
    const keys = [
      `agent-strategy-spend:${organizationId}:${strategyId}`,
      ...(brandId ? [`agent-brand-spend:${organizationId}:${brandId}`] : []),
    ];
    try {
      await client.query(`SET lock_timeout = ${LOCK_WAIT_MS}`);
      for (const key of keys)
        await client.query(
          'SELECT pg_advisory_lock(hashtextextended($1, 0))::text',
          [key],
        );
      return await run();
    } finally {
      await client.end();
    }
  },
);
