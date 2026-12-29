import { withStrategySpendLock } from '@api/collections/agent-strategies/services/agent-strategy-spend-lock.util';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const connection = vi.hoisted(() => ({ steps: [] as string[] }));

vi.mock('pg', () => ({
  Client: class {
    on() {}
    async connect() {
      connection.steps.push('open');
    }
    async query(sql: string, values?: string[]) {
      if (sql.includes('pg_advisory_lock'))
        connection.steps.push(`lock ${values?.[0]}`);
    }
    async end() {
      connection.steps.push('close');
    }
  },
}));

describe('withStrategySpendLock', () => {
  const config = {
    get: (key: string) =>
      key === 'DATABASE_URL' ? 'postgresql://localhost/test' : undefined,
  };
  const scope = { organizationId: 'org', strategyId: 'strategy' };

  beforeEach(() => {
    connection.steps = [];
  });

  it('takes the strategy before its brand and holds both until the run started', async () => {
    await withStrategySpendLock(
      config,
      { ...scope, brandId: 'brand' },
      async () => {
        connection.steps.push('start');
      },
    );

    expect(connection.steps).toEqual([
      'open',
      'lock agent-strategy-spend:org:strategy',
      'lock agent-brand-spend:org:brand',
      'start',
      'close',
    ]);
  });

  it('takes no brand lock where no brand limit applies, and lets go when the start fails', async () => {
    await expect(
      withStrategySpendLock(config, scope, async () => {
        throw new Error('queue down');
      }),
    ).rejects.toThrow('queue down');

    expect(connection.steps).toEqual([
      'open',
      'lock agent-strategy-spend:org:strategy',
      'close',
    ]);
  });
});
