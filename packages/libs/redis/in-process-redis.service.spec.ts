import { createMockLogger } from '@libs/logger/logger.mock';
import { InProcessRedisService } from '@libs/redis/in-process-redis.service';
import { beforeEach, describe, expect, it } from 'vitest';

describe('InProcessRedisService', () => {
  let service: InProcessRedisService;
  let received: unknown[];

  const collect = (message: unknown) => {
    received.push(message);
  };

  beforeEach(() => {
    received = [];
    service = new InProcessRedisService(
      { get: () => undefined },
      createMockLogger(),
    );
  });

  it('delivers a message to every subscriber of its channel only', async () => {
    await service.subscribe('channel-a', collect);
    await service.subscribe('channel-a', collect);
    await service.subscribe('channel-b', () => collect('wrong channel'));

    await service.publish('channel-a', { value: 1 });

    expect(received).toEqual([{ value: 1 }, { value: 1 }]);
  });

  it('gives each subscriber its own copy, as a broker would', async () => {
    const message = { value: 1 };
    await service.subscribe('channel-a', (copy) => {
      (copy as { value: number }).value = 99;
    });
    await service.subscribe('channel-a', collect);

    await service.publish('channel-a', message);

    expect(received).toEqual([{ value: 1 }]);
    expect(message).toEqual({ value: 1 });
  });

  it('gives message listeners the channel and the raw JSON', async () => {
    service.on('message', (channel, payload) => collect([channel, payload]));

    await service.publish('channel-a', { value: 2 });

    expect(received).toEqual([['channel-a', '{"value":2}']]);
  });

  it('keeps delivering when one subscriber throws', async () => {
    await service.subscribe('channel-a', () => {
      throw new Error('subscriber exploded');
    });
    await service.subscribe('channel-a', collect);

    await service.publish('channel-a', { value: 3 });

    expect(received).toEqual([{ value: 3 }]);
  });

  it('keeps earlier subscribers when a channel is opened without a handler', async () => {
    await service.subscribe('channel-a', collect);
    await service.subscribe('channel-a');

    await service.publish('channel-a', { value: 4 });

    expect(received).toEqual([{ value: 4 }]);
  });

  it('stops delivery after unsubscribe, on that channel only', async () => {
    await service.subscribe('channel-a', collect);
    await service.subscribe('channel-b', collect);
    await service.unsubscribe('channel-a');

    await service.publish('channel-a', { value: 5 });
    await service.publish('channel-b', { value: 6 });

    expect(received).toEqual([{ value: 6 }]);
  });

  it('starts without a broker and delivers nothing after shutdown', async () => {
    await service.onModuleInit();
    await service.subscribe('channel-a', collect);
    await service.onModuleDestroy();

    await service.publish('channel-a', { value: 7 });

    expect(received).toEqual([]);
  });

  it('never exposes a raw redis client', () => {
    expect(service.getPublisher()).toBeNull();
  });
});
