import type { LoggerService } from '@libs/logger/logger.service';
import { RedisService } from '@libs/redis/redis.service';
import Redis from 'ioredis';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mocked,
  vi,
} from 'vitest';

vi.mock('ioredis', () => ({
  default: vi.fn(),
}));

type RedisClientSubset = Pick<
  Redis,
  | 'connect'
  | 'duplicate'
  | 'on'
  | 'pipeline'
  | 'publish'
  | 'quit'
  | 'subscribe'
  | 'unsubscribe'
>;

type MockRedisClient = Mocked<RedisClientSubset> & {
  emitMessage: (channel: string, message: string) => void;
};

describe('RedisService', () => {
  let service: RedisService;

  const mockConfigService = {
    get: vi.fn<(key: string) => string | undefined>(),
  };

  const mockLoggerService: Mocked<
    Pick<LoggerService, 'debug' | 'error' | 'log' | 'warn'>
  > = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  const buildMockClient = (): MockRedisClient => {
    let messageHandler:
      | ((channel: string, message: string) => void)
      | undefined;

    const client: MockRedisClient = {
      connect: vi.fn().mockResolvedValue(undefined),
      duplicate: vi.fn(),
      emitMessage: (channel: string, message: string) => {
        messageHandler?.(channel, message);
      },
      on: vi.fn((event: string, handler: unknown) => {
        if (event === 'message') {
          messageHandler = handler as (
            channel: string,
            message: string,
          ) => void;
        }
        return client as unknown as Redis;
      }) as unknown as Mocked<RedisClientSubset>['on'],
      pipeline: vi.fn(() => {
        const queued: Array<[string, string]> = [];
        const pipelineStub = {
          exec: vi
            .fn()
            .mockResolvedValue(
              queued.map(() => [null, 1] as [Error | null, number]),
            ),
          publish: vi.fn((channel: string, message: string) => {
            queued.push([channel, message]);
            return pipelineStub;
          }),
        };
        return pipelineStub as unknown as ReturnType<Redis['pipeline']>;
      }) as unknown as Mocked<RedisClientSubset>['pipeline'],
      publish: vi.fn().mockResolvedValue(1),
      quit: vi.fn().mockResolvedValue(undefined),
      subscribe: vi.fn().mockResolvedValue(undefined),
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    };

    return client;
  };

  const createService = () => {
    service = new RedisService(
      mockConfigService,
      mockLoggerService as unknown as LoggerService,
    );
  };

  beforeEach(() => {
    vi.resetAllMocks();
    mockConfigService.get.mockReturnValue('redis://localhost:6379');
  });

  afterEach(async () => {
    await service?.onModuleDestroy();
    vi.restoreAllMocks();
  });

  it('should be defined', () => {
    createService();
    expect(service).toBeDefined();
  });

  it('should no-op when REDIS_URL is missing', async () => {
    mockConfigService.get.mockReturnValue(undefined);

    createService();
    await service.onModuleInit();

    expect(vi.mocked(Redis)).not.toHaveBeenCalled();
    expect(mockLoggerService.warn).toHaveBeenCalledWith(
      'REDIS_URL not configured - Redis features disabled',
      expect.objectContaining({ service: 'RedisService' }),
    );
  });

  it('should connect publisher/subscriber and process pending subscriptions', async () => {
    const publisher = buildMockClient();
    const subscriber = buildMockClient();

    vi.mocked(Redis)
      .mockImplementationOnce(() => publisher as unknown as Redis)
      .mockImplementationOnce(() => subscriber as unknown as Redis);

    createService();

    const handler = vi.fn();
    await service.subscribe('test-channel', handler);

    await service.onModuleInit();

    expect(vi.mocked(Redis)).toHaveBeenCalledTimes(2);
    expect(publisher.connect).toHaveBeenCalledOnce();
    expect(subscriber.connect).toHaveBeenCalledOnce();
    expect(subscriber.subscribe).toHaveBeenCalledWith('test-channel');
    expect(mockLoggerService.log).toHaveBeenCalledWith(
      'Redis clients connected successfully',
      expect.objectContaining({ service: 'RedisService' }),
    );
  });

  it('keeps reconnecting after the first connection, with a capped backoff', async () => {
    const publisher = buildMockClient();
    const subscriber = buildMockClient();

    vi.mocked(Redis)
      .mockImplementationOnce(() => publisher as unknown as Redis)
      .mockImplementationOnce(() => subscriber as unknown as Redis);

    createService();
    await service.onModuleInit();

    const [options] = vi.mocked(Redis).mock.calls[0] as unknown as [
      {
        enableOfflineQueue: boolean;
        retryStrategy: (retries: number) => number | null;
      },
    ];

    expect(options.enableOfflineQueue).toBe(false);
    expect([0, 1, 5, 20, 1000].map(options.retryStrategy)).toEqual([
      100, 200, 3_200, 30_000, 30_000,
    ]);
  });

  it('reports a closed connection only after it was connected and a client ended', async () => {
    const publisher = buildMockClient();
    const subscriber = buildMockClient();

    vi.mocked(Redis)
      .mockImplementationOnce(() => publisher as unknown as Redis)
      .mockImplementationOnce(() => subscriber as unknown as Redis);

    createService();
    expect(service.hasClosedConnection()).toBe(false);

    await service.onModuleInit();
    expect(service.hasClosedConnection()).toBe(false);

    Object.assign(subscriber, { status: 'reconnecting' });
    expect(service.hasClosedConnection()).toBe(false);

    Object.assign(subscriber, { status: 'end' });
    expect(service.hasClosedConnection()).toBe(true);
  });

  it('does not retry in the background when the first connection fails', async () => {
    const publisher = buildMockClient();
    const subscriber = buildMockClient();
    publisher.connect.mockRejectedValueOnce(new Error('publisher failed'));

    vi.mocked(Redis)
      .mockImplementationOnce(() => publisher as unknown as Redis)
      .mockImplementationOnce(() => subscriber as unknown as Redis);

    createService();
    await service.onModuleInit();

    const [options] = vi.mocked(Redis).mock.calls[0] as unknown as [
      { retryStrategy: (retries: number) => number | null },
    ];

    expect(options.retryStrategy(0)).toBeNull();
  });

  it('connects publisher and subscriber in parallel and clears connect timers', async () => {
    vi.useFakeTimers();
    try {
      let resolvePub!: () => void;
      let resolveSub!: () => void;
      const publisher = buildMockClient();
      const subscriber = buildMockClient();
      publisher.connect.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolvePub = resolve;
          }),
      );
      subscriber.connect.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveSub = resolve;
          }),
      );

      vi.mocked(Redis)
        .mockImplementationOnce(() => publisher as unknown as Redis)
        .mockImplementationOnce(() => subscriber as unknown as Redis);

      createService();
      const initPromise = service.onModuleInit();

      // Both clients must begin connecting before either resolves.
      expect(publisher.connect).toHaveBeenCalledOnce();
      expect(subscriber.connect).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(2);

      resolvePub();
      resolveSub();
      await initPromise;

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores malformed JSON messages without crashing the subscriber listener', async () => {
    const publisher = buildMockClient();
    const subscriber = buildMockClient();

    vi.mocked(Redis)
      .mockImplementationOnce(() => publisher as unknown as Redis)
      .mockImplementationOnce(() => subscriber as unknown as Redis);

    createService();
    await service.onModuleInit();

    const handler = vi.fn();
    await service.subscribe('events', handler);

    expect(() =>
      subscriber.emitMessage('events', '{not valid json'),
    ).not.toThrow();
    expect(handler).not.toHaveBeenCalled();
    expect(mockLoggerService.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to parse Redis pub/sub message'),
      expect.any(Error),
      expect.objectContaining({ service: 'RedisService' }),
    );
  });

  it('should warn and stay disabled when Redis connect fails', async () => {
    const publisher = buildMockClient();
    const subscriber = buildMockClient();

    publisher.connect.mockRejectedValueOnce(new Error('publisher failed'));

    vi.mocked(Redis)
      .mockImplementationOnce(() => publisher as unknown as Redis)
      .mockImplementationOnce(() => subscriber as unknown as Redis);

    createService();
    await service.onModuleInit();

    await expect(
      service.publish('test-channel', { ok: true }),
    ).resolves.toBeUndefined();
    expect(mockLoggerService.warn).toHaveBeenCalledWith(
      expect.stringContaining('Redis not initialized'),
      expect.objectContaining({ service: 'RedisService' }),
    );

    expect(mockLoggerService.warn).toHaveBeenCalledWith(
      expect.stringContaining('Redis connection failed - features disabled'),
      expect.objectContaining({ service: 'RedisService' }),
    );
  });

  it('should publish when initialized', async () => {
    const publisher = buildMockClient();
    const subscriber = buildMockClient();

    vi.mocked(Redis)
      .mockImplementationOnce(() => publisher as unknown as Redis)
      .mockImplementationOnce(() => subscriber as unknown as Redis);

    createService();
    await service.onModuleInit();

    await service.publish('test-channel', { test: 'data' });

    expect(publisher.publish).toHaveBeenCalledWith(
      'test-channel',
      JSON.stringify({ test: 'data' }),
    );
  });

  it('should no-op on publish before initialization', async () => {
    createService();

    await expect(
      service.publish('test-channel', { test: 'data' }),
    ).resolves.toBeUndefined();
    expect(mockLoggerService.warn).toHaveBeenCalledWith(
      expect.stringContaining('Redis not initialized'),
      expect.objectContaining({ service: 'RedisService' }),
    );
  });

  it('should unsubscribe and clear handlers', async () => {
    const publisher = buildMockClient();
    const subscriber = buildMockClient();

    vi.mocked(Redis)
      .mockImplementationOnce(() => publisher as unknown as Redis)
      .mockImplementationOnce(() => subscriber as unknown as Redis);

    createService();
    await service.onModuleInit();

    const handler = vi.fn();
    await service.subscribe('test-channel', handler);

    await service.unsubscribe('test-channel');

    subscriber.emitMessage('test-channel', JSON.stringify({ value: 1 }));

    expect(subscriber.unsubscribe).toHaveBeenCalledWith('test-channel');
    expect(handler).not.toHaveBeenCalled();
  });

  it('should emit message event with raw payload', async () => {
    const publisher = buildMockClient();
    const subscriber = buildMockClient();

    vi.mocked(Redis)
      .mockImplementationOnce(() => publisher as unknown as Redis)
      .mockImplementationOnce(() => subscriber as unknown as Redis);

    createService();
    await service.onModuleInit();

    const eventSpy = vi.fn();
    service.on('message', eventSpy);

    await service.subscribe('test-channel');

    const payload = JSON.stringify({ hello: 'world' });
    subscriber.emitMessage('test-channel', payload);

    expect(eventSpy).toHaveBeenCalledWith('test-channel', payload);
  });

  it('should expose no raw publisher before initialization', () => {
    createService();

    expect(service.getPublisher()).toBeNull();
  });

  it('should expose the raw publisher after initialization', async () => {
    const publisher = buildMockClient();
    const subscriber = buildMockClient();

    vi.mocked(Redis)
      .mockImplementationOnce(() => publisher as unknown as Redis)
      .mockImplementationOnce(() => subscriber as unknown as Redis);

    createService();
    await service.onModuleInit();

    expect(service.getPublisher()).toBe(publisher as unknown as Redis);
  });

  it('should retry Redis subscription after a failed subscribe attempt', async () => {
    const publisher = buildMockClient();
    const subscriber = buildMockClient();
    subscriber.subscribe
      .mockRejectedValueOnce(new Error('subscribe timeout'))
      .mockResolvedValueOnce(undefined);

    vi.mocked(Redis)
      .mockImplementationOnce(() => publisher as unknown as Redis)
      .mockImplementationOnce(() => subscriber as unknown as Redis);

    createService();
    await service.onModuleInit();

    await expect(service.subscribe('flaky-channel', vi.fn())).rejects.toThrow(
      'subscribe timeout',
    );

    const handler = vi.fn();
    await service.subscribe('flaky-channel', handler);

    expect(subscriber.subscribe).toHaveBeenCalledTimes(2);

    subscriber.emitMessage('flaky-channel', JSON.stringify({ retried: true }));

    expect(handler).toHaveBeenCalledWith({ retried: true });
  });

  describe('publishBatch', () => {
    it('should no-op on an empty batch without touching Redis', async () => {
      const publisher = buildMockClient();
      const subscriber = buildMockClient();

      vi.mocked(Redis)
        .mockImplementationOnce(() => publisher as unknown as Redis)
        .mockImplementationOnce(() => subscriber as unknown as Redis);

      createService();
      await service.onModuleInit();

      await expect(service.publishBatch([])).resolves.toBeUndefined();

      expect(publisher.publish).not.toHaveBeenCalled();
      expect(publisher.pipeline).not.toHaveBeenCalled();
    });

    it('should delegate a single-entry batch to publish() instead of a pipeline', async () => {
      const publisher = buildMockClient();
      const subscriber = buildMockClient();

      vi.mocked(Redis)
        .mockImplementationOnce(() => publisher as unknown as Redis)
        .mockImplementationOnce(() => subscriber as unknown as Redis);

      createService();
      await service.onModuleInit();

      await service.publishBatch([
        { channel: 'agent-chat', message: { type: 'agent:done' } },
      ]);

      expect(publisher.publish).toHaveBeenCalledOnce();
      expect(publisher.publish).toHaveBeenCalledWith(
        'agent-chat',
        JSON.stringify({ type: 'agent:done' }),
      );
      expect(publisher.pipeline).not.toHaveBeenCalled();
    });

    it('should pipeline a multi-entry batch into a single round trip, preserving order', async () => {
      const publisher = buildMockClient();
      const subscriber = buildMockClient();

      vi.mocked(Redis)
        .mockImplementationOnce(() => publisher as unknown as Redis)
        .mockImplementationOnce(() => subscriber as unknown as Redis);

      createService();
      await service.onModuleInit();

      await service.publishBatch([
        {
          channel: 'agent-chat',
          message: { token: 'hello', type: 'agent:token' },
        },
        { channel: 'agent-chat', message: { type: 'agent:done' } },
      ]);

      expect(publisher.publish).not.toHaveBeenCalled();
      expect(publisher.pipeline).toHaveBeenCalledOnce();

      const pipelineResult = publisher.pipeline.mock.results[0]
        ?.value as unknown as {
        exec: ReturnType<typeof vi.fn>;
        publish: ReturnType<typeof vi.fn>;
      };

      expect(pipelineResult.publish).toHaveBeenCalledTimes(2);
      expect(pipelineResult.publish).toHaveBeenNthCalledWith(
        1,
        'agent-chat',
        JSON.stringify({ token: 'hello', type: 'agent:token' }),
      );
      expect(pipelineResult.publish).toHaveBeenNthCalledWith(
        2,
        'agent-chat',
        JSON.stringify({ type: 'agent:done' }),
      );
      expect(pipelineResult.exec).toHaveBeenCalledOnce();
    });

    it('should no-op with a warning when Redis is not initialized', async () => {
      createService();

      await expect(
        service.publishBatch([
          {
            channel: 'agent-chat',
            message: { token: 'a', type: 'agent:token' },
          },
          {
            channel: 'agent-chat',
            message: { token: 'b', type: 'agent:token' },
          },
        ]),
      ).resolves.toBeUndefined();

      expect(mockLoggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('Redis not initialized'),
        expect.objectContaining({ service: 'RedisService' }),
      );
    });
  });
});
