import { AsyncLocalStorage } from 'node:async_hooks';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  createPrismaPgConfig,
  POSTGRES_CA_FILE_ENV_KEYS,
} from '@libs/prisma/prisma-pg-config';
import { Traced } from '@libs/tracing/traced';
import {
  ConflictException,
  Injectable,
  type OnModuleDestroy,
} from '@nestjs/common';
import { Pool } from 'pg';

type ReviewLockContext = { keys: ReadonlySet<string>; active: boolean };

const REVIEW_LOCK_TIMEOUT_MS = 5_000;
const PG_LOCK_NOT_AVAILABLE_SQLSTATE = '55P03';

function isLockTimeoutError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === PG_LOCK_NOT_AVAILABLE_SQLSTATE
  );
}

/** A dedicated lock transaction outlives nested publishing transactions. */
@Traced()
@Injectable()
export class TurboRunReviewLockService implements OnModuleDestroy {
  private readonly pool: Pool;
  private readonly held = new AsyncLocalStorage<ReviewLockContext>();

  constructor(config: ConfigService, logger: LoggerService) {
    const databaseUrl = config.get('DATABASE_URL');
    if (!databaseUrl) throw new Error('DATABASE_URL is required');
    this.pool = new Pool({
      ...createPrismaPgConfig(databaseUrl, {
        caFilePaths: POSTGRES_CA_FILE_ENV_KEYS.map((key) => config.get(key)),
      }),
      max: 2,
      min: 0,
    });
    this.pool.on('error', () =>
      logger.warn('Turbo run review lock connection failed'),
    );
  }

  assertActive(): void {
    const context = this.held.getStore();
    if (context && !context.active)
      throw new ConflictException(
        'The review lock was lost. Reload before retrying.',
      );
  }

  async run<T>(
    turboRunIds: string[],
    organizationId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const keys = [...new Set(turboRunIds)]
      .sort()
      .map((id) => `turbo-run-review:${organizationId}:${id}`);
    const parent = this.held.getStore();
    if (parent) {
      this.assertActive();
      if (!keys.every((key) => parent.keys.has(key)))
        throw new ConflictException(
          'A nested operation cannot expand its review lock.',
        );
      return operation();
    }
    if (!keys.length) return operation();
    const client = await this.pool.connect();
    const context: ReviewLockContext = { keys: new Set(keys), active: true };
    const lost = () => {
      context.active = false;
    };
    client.on('error', lost);
    let destroy = false;
    try {
      await client.query('BEGIN');
      const deadline = Date.now() + REVIEW_LOCK_TIMEOUT_MS;
      for (const key of keys) {
        if (!context.active)
          throw new ConflictException('The review lock connection was lost.');
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0)
          throw new ConflictException('This review is updating. Try again.');
        try {
          await client.query("SELECT set_config('lock_timeout', $1, true)", [
            `${Math.max(1, Math.ceil(remainingMs))}ms`,
          ]);
          await client.query(
            'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
            [key],
          );
        } catch (error: unknown) {
          if (!context.active)
            throw new ConflictException('The review lock connection was lost.');
          if (isLockTimeoutError(error))
            throw new ConflictException('This review is updating. Try again.');
          throw error;
        }
      }
      return await this.held.run(context, async () => {
        this.assertActive();
        const result = await operation();
        this.assertActive();
        return result;
      });
    } finally {
      destroy = !context.active;
      context.active = false;
      try {
        await client.query('ROLLBACK');
      } catch {
        destroy = true;
      }
      client.removeListener('error', lost);
      client.release(destroy);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
