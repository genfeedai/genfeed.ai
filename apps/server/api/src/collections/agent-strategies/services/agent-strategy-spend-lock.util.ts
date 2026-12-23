import {
  createPrismaPgConfig,
  POSTGRES_CA_FILE_ENV_KEYS,
} from '@libs/prisma/prisma-pg-config';
import { traced } from '@libs/tracing/traced';
import { Client } from 'pg';

const LOCK_WAIT_MS = 60_000;

/**
 * Lets one run of a strategy be admitted at a time, across processes. The lock
 * sits on its own connection, so holding it while the run is queued cannot
 * starve the query pool, and closing the connection releases it.
 */
export const withStrategySpendLock = traced(
  'withStrategySpendLock',
  async <T>(
    config: { get(key: string): string | undefined },
    organizationId: string,
    strategyId: string,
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
    try {
      await client.query(`SET lock_timeout = ${LOCK_WAIT_MS}`);
      await client.query(
        'SELECT pg_advisory_lock(hashtextextended($1, 0))::text',
        [`agent-strategy-spend:${organizationId}:${strategyId}`],
      );
      return await run();
    } finally {
      await client.end();
    }
  },
);
