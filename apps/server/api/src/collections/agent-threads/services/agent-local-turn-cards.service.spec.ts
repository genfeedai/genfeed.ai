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
  it('stores each card in one list that expires', async () => {
    const lists = new Map<string, string[]>();
    const client = {
      del: vi.fn(async (key: string) => lists.delete(key)),
      expire: vi.fn(),
      lrange: vi.fn(async (key: string) => lists.get(key) ?? []),
      ltrim: vi.fn(),
      rpush: vi.fn(async (key: string, ...values: string[]) => {
        lists.set(key, [...(lists.get(key) ?? []), ...values]);
        return values.length;
      }),
    };
    const service = new AgentLocalTurnCardsService(
      { getPublisher: () => client } as unknown as RedisService,
      logger,
    );

    await service.append('thread-1', 'turn-1', [card('a'), card('b')]);

    expect((await service.list('thread-1', 'turn-1')).map((c) => c.id)).toEqual(
      ['a', 'b'],
    );
    expect(client.expire).toHaveBeenCalledWith(
      'agent:local-turn-cards:thread-1:turn-1',
      expect.any(Number),
    );
    await service.clear('thread-1', 'turn-1');
    expect(await service.list('thread-1', 'turn-1')).toEqual([]);
  });

  it('answers with no cards, and does not throw, when Redis fails', async () => {
    const client = {
      lrange: vi.fn().mockRejectedValue(new Error('down')),
      rpush: vi.fn().mockRejectedValue(new Error('down')),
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
});
