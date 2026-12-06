import { AgentLocalTurnCardsService } from '@api/collections/agent-threads/services/agent-local-turn-cards.service';
import type { AgentUiAction } from '@genfeedai/contracts/interfaces';
import type { LoggerService } from '@libs/logger/logger.service';
import type { RedisService } from '@libs/redis/redis.service';

const card = (id: string) =>
  ({ id, title: id, type: 'ingredient_card' }) as unknown as AgentUiAction;

const logger = { error: vi.fn() } as unknown as LoggerService;

describe('AgentLocalTurnCardsService without a Redis connection', () => {
  const service = new AgentLocalTurnCardsService(
    { getPublisher: () => null } as unknown as RedisService,
    logger,
  );

  it('returns the cards of a turn in the order the tools ran', async () => {
    await service.append('thread-1', 'turn-1', [card('a')]);
    await service.append('thread-1', 'turn-1', [card('b'), card('c')]);

    expect((await service.list('thread-1', 'turn-1')).map((c) => c.id)).toEqual(
      ['a', 'b', 'c'],
    );
  });

  it('keeps turns and threads apart', async () => {
    await service.append('thread-2', 'turn-1', [card('x')]);

    expect(await service.list('thread-2', 'turn-2')).toEqual([]);
    expect(await service.list('thread-3', 'turn-1')).toEqual([]);
  });

  it('forgets a turn once it is cleared', async () => {
    await service.append('thread-4', 'turn-1', [card('a')]);
    await service.clear('thread-4', 'turn-1');

    expect(await service.list('thread-4', 'turn-1')).toEqual([]);
  });

  it('keeps no more than 100 cards for one turn', async () => {
    await service.append(
      'thread-5',
      'turn-1',
      Array.from({ length: 120 }, (_, index) => card(`c${index}`)),
    );

    const kept = await service.list('thread-5', 'turn-1');
    expect(kept).toHaveLength(100);
    expect(kept[0]?.id).toBe('c0');
  });
});

describe('AgentLocalTurnCardsService with Redis', () => {
  /** A client whose transaction applies its commands in order, like Redis does. */
  function redisClient(execResult?: () => Promise<unknown>) {
    const lists = new Map<string, string[]>();
    const expiries = new Map<string, number>();
    const client = {
      del: vi.fn(async (key: string) => lists.delete(key)),
      lrange: vi.fn(async (key: string) => lists.get(key) ?? []),
      multi: vi.fn(() => {
        const queued: Array<() => void> = [];
        const transaction = {
          exec: vi.fn(async () => {
            if (execResult) {
              return execResult();
            }
            for (const run of queued) run();
            return queued.map(() => [null, 'OK']);
          }),
          expire: (key: string, seconds: number) => {
            queued.push(() => expiries.set(key, seconds));
            return transaction;
          },
          ltrim: (key: string, start: number, stop: number) => {
            queued.push(() =>
              lists.set(key, (lists.get(key) ?? []).slice(start, stop + 1)),
            );
            return transaction;
          },
          rpush: (key: string, ...values: string[]) => {
            queued.push(() =>
              lists.set(key, [...(lists.get(key) ?? []), ...values]),
            );
            return transaction;
          },
        };
        return transaction;
      }),
    };
    return { client, expiries, lists };
  }

  it('writes, trims and expires each list in one transaction', async () => {
    const { client, expiries } = redisClient();
    const service = new AgentLocalTurnCardsService(
      { getPublisher: () => client } as unknown as RedisService,
      logger,
    );

    await service.append('thread-1', 'turn-1', [card('a'), card('b')]);

    expect(client.multi).toHaveBeenCalledTimes(1);
    expect(expiries.get('agent:local-turn-cards:thread-1:turn-1')).toBe(
      6 * 60 * 60,
    );
    expect((await service.list('thread-1', 'turn-1')).map((c) => c.id)).toEqual(
      ['a', 'b'],
    );
    await service.clear('thread-1', 'turn-1');
    expect(await service.list('thread-1', 'turn-1')).toEqual([]);
  });

  it('keeps nothing and logs when the transaction was not committed', async () => {
    const { client, lists } = redisClient(async () => null);
    const error = vi.fn();
    const service = new AgentLocalTurnCardsService(
      { getPublisher: () => client } as unknown as RedisService,
      { error } as unknown as LoggerService,
    );

    await expect(
      service.append('thread-1', 'turn-1', [card('a')]),
    ).resolves.toBeUndefined();

    expect(lists.size).toBe(0);
    expect(error).toHaveBeenCalled();
  });

  it('logs a command of the transaction that failed', async () => {
    const { client } = redisClient(async () => [[new Error('OOM'), null]]);
    const error = vi.fn();
    const service = new AgentLocalTurnCardsService(
      { getPublisher: () => client } as unknown as RedisService,
      { error } as unknown as LoggerService,
    );

    await service.append('thread-1', 'turn-1', [card('a')]);

    expect(error).toHaveBeenCalled();
  });

  it('answers with no cards, and does not throw, when Redis fails', async () => {
    const client = {
      lrange: vi.fn().mockRejectedValue(new Error('down')),
      multi: vi.fn(() => {
        throw new Error('down');
      }),
    };
    const service = new AgentLocalTurnCardsService(
      { getPublisher: () => client } as unknown as RedisService,
      logger,
    );

    await expect(
      service.append('thread-1', 'turn-1', [card('a')]),
    ).resolves.toBeUndefined();
    expect(await service.list('thread-1', 'turn-1')).toEqual([]);
  });

  it('hides a card of another brand from a reader limited to some brands', async () => {
    const { client } = redisClient();
    const service = new AgentLocalTurnCardsService(
      { getPublisher: () => client } as unknown as RedisService,
      logger,
    );

    await service.append('thread-1', 'turn-1', [card('a')], 'brand-a');
    await service.append('thread-1', 'turn-1', [card('b')], 'brand-b');
    await service.append('thread-1', 'turn-1', [card('c')]);

    expect(
      (await service.list('thread-1', 'turn-1', ['brand-a'])).map((c) => c.id),
    ).toEqual(['a', 'c']);
    expect((await service.list('thread-1', 'turn-1')).map((c) => c.id)).toEqual(
      ['a', 'b', 'c'],
    );
  });
});
