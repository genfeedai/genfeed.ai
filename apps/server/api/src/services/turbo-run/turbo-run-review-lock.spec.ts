import { EventEmitter } from 'node:events';
import { TurboRunReviewLockService } from '@api/services/turbo-run/turbo-run-review-lock';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { ConflictException } from '@nestjs/common';
import { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

class FakePgClient extends EventEmitter {
  readonly queries: Array<{ sql: string; params?: unknown[] }> = [];
  readonly released: boolean[] = [];
  onQuery?: (sql: string, params?: unknown[]) => Promise<unknown>;

  async query(sql: string, params?: unknown[]) {
    this.queries.push({ params, sql });
    if (this.onQuery) {
      return this.onQuery(sql, params);
    }
    return { rows: [] };
  }

  release(destroy = false): void {
    this.released.push(destroy);
  }
}

function createServiceWithClient(client: FakePgClient) {
  const connectSpy = vi
    .spyOn(Pool.prototype, 'connect')
    .mockResolvedValue(client as never);
  const endSpy = vi.spyOn(Pool.prototype, 'end').mockResolvedValue(undefined);
  const service = new TurboRunReviewLockService(
    {
      get: (key: string) =>
        key === 'DATABASE_URL'
          ? 'postgresql://user:pass@localhost:5432/genfeed'
          : undefined,
    } as unknown as ConfigService,
    { warn: vi.fn() } as unknown as LoggerService,
  );
  return { connectSpy, endSpy, service };
}

describe('TurboRunReviewLockService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('acquires blocking advisory locks with transaction-local lock_timeout without polling', async () => {
    const client = new FakePgClient();
    const { service } = createServiceWithClient(client);

    const outcome = await service.run(
      ['run-b', 'run-a', 'run-b'],
      'org-1',
      async () => 'locked-result',
    );

    expect(outcome).toBe('locked-result');
    expect(client.queries.map((q) => q.sql)).toEqual([
      'BEGIN',
      "SELECT set_config('lock_timeout', $1, true)",
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      "SELECT set_config('lock_timeout', $1, true)",
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      'ROLLBACK',
    ]);
    expect(client.queries[2]?.params).toEqual(['turbo-run-review:org-1:run-a']);
    expect(client.queries[4]?.params).toEqual(['turbo-run-review:org-1:run-b']);
    expect(client.released).toEqual([false]);
    await service.onModuleDestroy();
  });

  it('translates Postgres 55P03 lock_timeout errors into a retry ConflictException and rolls back', async () => {
    const client = new FakePgClient();
    client.onQuery = async (sql) => {
      if (sql.includes('pg_advisory_xact_lock')) {
        const error = new Error(
          'canceling statement due to lock timeout',
        ) as Error & {
          code: string;
        };
        error.code = '55P03';
        throw error;
      }
      return { rows: [] };
    };
    const { service } = createServiceWithClient(client);

    await expect(
      service.run(['run-a'], 'org-1', async () => 'never'),
    ).rejects.toThrow(
      new ConflictException('This review is updating. Try again.'),
    );

    expect(client.queries.at(-1)?.sql).toBe('ROLLBACK');
    expect(client.released).toEqual([false]);
    await service.onModuleDestroy();
  });

  it('destroys the client and throws a lost-connection ConflictException when the lock socket errors during wait', async () => {
    const client = new FakePgClient();
    client.onQuery = async (sql) => {
      if (sql.includes('pg_advisory_xact_lock')) {
        client.emit('error', new Error('connection terminated'));
        throw new Error('connection terminated');
      }
      return { rows: [] };
    };
    const { service } = createServiceWithClient(client);

    await expect(
      service.run(['run-a'], 'org-1', async () => 'never'),
    ).rejects.toThrow(
      new ConflictException('The review lock connection was lost.'),
    );

    expect(client.released).toEqual([true]);
    await service.onModuleDestroy();
  });

  it('enforces one shared 5-second acquisition budget across multiple lock keys', async () => {
    vi.useFakeTimers();
    const client = new FakePgClient();
    client.onQuery = async (sql) => {
      if (sql.includes('pg_advisory_xact_lock')) {
        vi.advanceTimersByTime(5_000);
      }
      return { rows: [] };
    };
    const { service } = createServiceWithClient(client);

    await expect(
      service.run(['run-a', 'run-b'], 'org-1', async () => 'never'),
    ).rejects.toThrow(
      new ConflictException('This review is updating. Try again.'),
    );

    const lockCalls = client.queries.filter((q) =>
      q.sql.includes('pg_advisory_xact_lock'),
    );
    expect(lockCalls).toHaveLength(1);
    expect(client.queries.at(-1)?.sql).toBe('ROLLBACK');
    await service.onModuleDestroy();
  });
});
