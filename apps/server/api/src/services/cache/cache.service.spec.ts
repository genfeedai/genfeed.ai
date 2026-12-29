import { CacheService } from '@api/services/cache/cache.service';
import { CacheClientService } from '@api/services/cache/cache-client.service';
import { CacheTagsService } from '@api/services/cache/cache-tags.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { Test, TestingModule } from '@nestjs/testing';
import type Redis from 'ioredis';

describe('CacheService', () => {
  let service: CacheService;
  let loggerService: LoggerService;
  let cacheTagsService: CacheTagsService;
  let mockRedisClient: vi.Mocked<Redis>;
  /** Flipped per test to exercise the client-unavailable gate. */
  let isClientReady: boolean;

  it('uses one Redis-time sliding window for frozen credential requests', async () => {
    mockRedisClient.eval
      .mockResolvedValueOnce([1, 0])
      .mockResolvedValueOnce([0, 250]);
    const fingerprint = 'a'.repeat(64);
    await expect(service.claimCrunRequestSlot(fingerprint)).resolves.toEqual({
      isAdmitted: true,
      retryAfterMs: 0,
    });
    await expect(service.claimCrunRequestSlot(fingerprint)).resolves.toEqual({
      isAdmitted: false,
      retryAfterMs: 250,
    });
    expect(mockRedisClient.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('TIME')"),
      1,
      `crun:requests:${fingerprint}`,
      expect.any(String),
    );
    expect(mockRedisClient.eval.mock.calls[0][0]).toContain('count >= 20');
    expect(mockRedisClient.eval.mock.calls[0][0]).toContain('now - 10000');
    expect(mockRedisClient.eval.mock.calls[0][0]).toContain(
      "redis.call('EXPIRE', KEYS[1], 11)",
    );
  });

  it('fails Crun requests closed when Redis is unavailable or malformed', async () => {
    isClientReady = false;
    await expect(
      service.claimCrunRequestSlot('a'.repeat(64)),
    ).resolves.toBeNull();
    expect(mockRedisClient.eval).not.toHaveBeenCalled();
    isClientReady = true;
    mockRedisClient.eval.mockResolvedValueOnce('invalid');
    await expect(
      service.claimCrunRequestSlot('a'.repeat(64)),
    ).resolves.toBeNull();
  });

  beforeEach(async () => {
    isClientReady = true;

    const mockLogger: LoggerService = createMockLogger();

    mockRedisClient = {
      del: vi.fn(),
      eval: vi.fn(),
      exists: vi.fn(),
      expire: vi.fn(),
      flushdb: vi.fn(),
      get: vi.fn(),
      getdel: vi.fn(),
      incrby: vi.fn(),
      mget: vi.fn(),
      multi: vi.fn(() => ({
        del: vi.fn(),
        exec: vi.fn(),
        set: vi.fn(),
        setex: vi.fn(),
      })),
      set: vi.fn(),
      setex: vi.fn(),
    } as unknown as vi.Mocked<Redis>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CacheService,
        {
          provide: CacheClientService,
          useValue: {
            instance: mockRedisClient,
            get isReady(): boolean {
              return isClientReady;
            },
          },
        },
        {
          provide: CacheTagsService,
          useValue: {
            invalidateByTags: vi.fn(),
            setTags: vi.fn(),
          },
        },
        {
          provide: LoggerService,
          useValue: mockLogger,
        },
      ],
    }).compile();

    service = module.get(CacheService);
    loggerService = module.get(LoggerService);
    cacheTagsService = module.get(CacheTagsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('counter reservations', () => {
    it('decodes atomic admission and terminal outcomes', async () => {
      mockRedisClient.eval.mockResolvedValueOnce([1, '250000', '300000']);
      await expect(
        service.reserveCounterBudget('ledger', 'receipt', 4000000, 250000),
      ).resolves.toEqual({
        status: 'reserved',
        reserved: 250000,
        total: 300000,
      });
      mockRedisClient.eval.mockResolvedValueOnce(1).mockResolvedValueOnce(2);
      await expect(
        service.reconcileCounterReservation(
          'ledger',
          'receipt',
          250000,
          250000,
        ),
      ).resolves.toBe('settled');
      await expect(
        service.reconcileCounterReservation('ledger', 'receipt', 250000, 0),
      ).resolves.toBe('duplicate');
    });
    it('fails closed before eval for invalid arguments and unavailable Redis', async () => {
      await expect(
        service.reserveCounterBudget('ledger', 'receipt', 0, 1),
      ).resolves.toEqual({ status: 'unavailable' });
      await expect(
        service.reconcileCounterReservation('ledger', 'receipt', 1, NaN),
      ).resolves.toBe('unavailable');
      isClientReady = false;
      await expect(
        service.reserveCounterBudget('ledger', 'receipt', 10, 1),
      ).resolves.toEqual({ status: 'unavailable' });
      expect(mockRedisClient.eval).not.toHaveBeenCalled();
    });
    it('contains Redis errors', async () => {
      mockRedisClient.eval.mockRejectedValue(new Error('offline'));
      await expect(
        service.reserveCounterBudget('ledger', 'receipt', 10, 1),
      ).resolves.toEqual({ status: 'unavailable' });
      await expect(
        service.reconcileCounterReservation('ledger', 'receipt', 1, 0),
      ).resolves.toBe('unavailable');
    });
  });

  describe('get', () => {
    it('returns parsed value', async () => {
      mockRedisClient.get.mockResolvedValue(JSON.stringify({ foo: 'bar' }));
      await expect(service.get('test:key')).resolves.toEqual({ foo: 'bar' });
    });

    it('handles client errors', async () => {
      mockRedisClient.get.mockRejectedValue(new Error('boom'));
      await expect(service.get('test:key')).resolves.toBeNull();
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('getdel', () => {
    it('returns the parsed value from a single GETDEL', async () => {
      mockRedisClient.getdel.mockResolvedValue(JSON.stringify({ token: 't1' }));

      await expect(service.getdel('single-use:key')).resolves.toEqual({
        token: 't1',
      });
      expect(mockRedisClient.getdel).toHaveBeenCalledWith('single-use:key');
      expect(mockRedisClient.get).not.toHaveBeenCalled();
      expect(mockRedisClient.del).not.toHaveBeenCalled();
    });

    it('returns null when the key is already gone', async () => {
      mockRedisClient.getdel.mockResolvedValue(null);
      await expect(service.getdel('single-use:key')).resolves.toBeNull();
    });

    it('handles client errors as a miss', async () => {
      mockRedisClient.getdel.mockRejectedValue(new Error('boom'));
      await expect(service.getdel('single-use:key')).resolves.toBeNull();
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('set', () => {
    it('writes value with default TTL', async () => {
      mockRedisClient.setex.mockResolvedValue('OK');
      const result = await service.set('key', { foo: 'bar' });
      expect(result).toBe(true);
      expect(mockRedisClient.setex).toHaveBeenCalledWith(
        'key',
        300,
        JSON.stringify({ foo: 'bar' }),
      );
    });

    it('writes cache tags when provided', async () => {
      mockRedisClient.setex.mockResolvedValue('OK');
      await service.set('key', {}, { tags: ['tag'] });
      expect(cacheTagsService.setTags).toHaveBeenCalledWith(
        'key',
        ['tag'],
        300,
      );
    });

    it('gracefully handles errors', async () => {
      const error = new Error('oops');
      mockRedisClient.setex.mockRejectedValue(error);
      const result = await service.set('key', {});
      expect(result).toBe(false);
      expect(loggerService.error).toHaveBeenCalledWith(
        'CacheService set error',
        { error, key: 'key' },
      );
    });
  });

  describe('del', () => {
    it('gracefully handles client errors', async () => {
      const error = new Error('oops');
      mockRedisClient.del.mockRejectedValue(error);

      await expect(service.del('key')).resolves.toBe(false);
      expect(loggerService.error).toHaveBeenCalledWith(
        'CacheService del error',
        { error, key: 'key' },
      );
    });
  });

  describe('invalidateByTags', () => {
    it('delegates to cache tag service', async () => {
      (cacheTagsService.invalidateByTags as vi.Mock).mockResolvedValue(2);
      await expect(service.invalidateByTags(['tag'])).resolves.toBe(2);
    });
  });

  describe('incrWithExpire', () => {
    it('atomically increments and attaches TTL via a Lua script', async () => {
      mockRedisClient.eval.mockResolvedValue(3);

      await expect(service.incrWithExpire('rl:key', 60, 1)).resolves.toBe(3);
      expect(mockRedisClient.eval).toHaveBeenCalledWith(
        expect.stringContaining("redis.call('INCRBY'"),
        1,
        'rl:key',
        '1',
        '60',
      );
    });

    it('returns 0 without touching Redis when cache is unavailable', async () => {
      isClientReady = false;

      await expect(service.incrWithExpire('rl:key', 60, 1)).resolves.toBe(0);
      expect(mockRedisClient.eval).not.toHaveBeenCalled();
    });
  });

  describe('mget', () => {
    it('returns parsed values in order', async () => {
      mockRedisClient.mget.mockResolvedValue([JSON.stringify({ id: 1 }), null]);
      await expect(service.mget(['a', 'b'])).resolves.toEqual([
        { id: 1 },
        null,
      ]);
    });
  });

  describe('flush', () => {
    it('flushes redis DB', async () => {
      mockRedisClient.flushdb.mockResolvedValue('OK' as unknown as 'OK');
      await expect(service.flush()).resolves.toBe(true);
    });

    it('logs flush errors with the existing payload shape', async () => {
      const error = new Error('flush failed');
      mockRedisClient.flushdb.mockRejectedValue(error);
      await expect(service.flush()).resolves.toBe(false);
      expect(loggerService.error).toHaveBeenCalledWith(
        'CacheService flush error',
        error,
      );
    });
  });

  describe('getOrSet with tags', () => {
    it('stores the value only while the tags keep the epochs read before the factory ran', async () => {
      (mockRedisClient.get as vi.Mock).mockResolvedValue(null);
      mockRedisClient.mget.mockResolvedValue(['4', null]);
      (mockRedisClient.eval as vi.Mock).mockResolvedValue(0);

      await expect(
        service.getOrSet('key', async () => ({ id: 1 }), {
          tags: ['a', 'b'],
          ttl: 60,
        }),
      ).resolves.toEqual({ id: 1 });

      expect(mockRedisClient.mget).toHaveBeenCalledWith(
        'tag-epoch:a',
        'tag-epoch:b',
      );
      // The epochs travel with the write so the script can refuse a stale one.
      expect(mockRedisClient.eval).toHaveBeenCalledWith(
        expect.stringContaining("redis.call('SETEX', KEYS[1]"),
        5,
        'key',
        'tag-epoch:a',
        'tag-epoch:b',
        'tag:a',
        'tag:b',
        '60',
        JSON.stringify({ id: 1 }),
        '2',
        '4',
        '0',
      );
      expect(mockRedisClient.setex).not.toHaveBeenCalled();
    });
  });

  describe('getOrSet for a brand-limited execution', () => {
    beforeEach(() => {
      (mockRedisClient.get as vi.Mock).mockResolvedValue(
        JSON.stringify('every brand'),
      );
    });

    it.each(['getOrSet', 'getOrSetWithLock'] as const)(
      '%s computes its own value instead of sharing one',
      async (method) => {
        await expect(
          runWithBrandLimit(['brand-a'], () =>
            service[method]('key', async () => 'own brands'),
          ),
        ).resolves.toBe('own brands');

        expect(mockRedisClient.get).not.toHaveBeenCalled();
        expect(mockRedisClient.setex).not.toHaveBeenCalled();
      },
    );

    it('shares a value of one of its own brands', async () => {
      await expect(
        runWithBrandLimit(['brand-a'], () =>
          service.getOrSet('key', async () => 'own brands', {
            brandId: 'brand-a',
          }),
        ),
      ).resolves.toBe('every brand');
    });
  });

  describe('acquireLock', () => {
    it('acquires the lock using SET NX EX with positional args', async () => {
      (mockRedisClient.set as vi.Mock).mockResolvedValue('OK');
      const result = await service.acquireLock('resource', 60);
      expect(result).toBe(true);
      expect(mockRedisClient.set).toHaveBeenCalledWith(
        'lock:resource',
        expect.any(String),
        'EX',
        60,
        'NX',
      );
    });

    it('returns false when the lock is already held', async () => {
      (mockRedisClient.set as vi.Mock).mockResolvedValue(null);
      await expect(service.acquireLock('resource', 60)).resolves.toBe(false);
    });

    it('releases only the lock it holds, by the token it wrote', async () => {
      (mockRedisClient.set as vi.Mock).mockResolvedValue('OK');
      (mockRedisClient.eval as vi.Mock).mockResolvedValue(1);
      await service.acquireLock('resource', 60);
      const token = (mockRedisClient.set as vi.Mock).mock.calls[0][1];

      await expect(service.releaseLock('resource')).resolves.toBe(true);

      expect(mockRedisClient.eval).toHaveBeenCalledWith(
        expect.stringContaining("redis.call('GET', KEYS[1]) ~= ARGV[1]"),
        1,
        'lock:resource',
        token,
      );
      expect(mockRedisClient.del).not.toHaveBeenCalled();
    });

    it('leaves a lock that expired and was taken by another holder', async () => {
      (mockRedisClient.set as vi.Mock).mockResolvedValue('OK');
      (mockRedisClient.eval as vi.Mock).mockResolvedValue(0);
      await service.acquireLock('resource', 60);

      await expect(service.releaseLock('resource')).resolves.toBe(false);
    });

    it('does not release a lock this process never acquired', async () => {
      await expect(service.releaseLock('resource')).resolves.toBe(false);
      expect(mockRedisClient.eval).not.toHaveBeenCalled();
      expect(mockRedisClient.del).not.toHaveBeenCalled();
    });

    it('extends the lock while the work under withLock outlasts a third of its TTL', async () => {
      vi.useFakeTimers();
      try {
        (mockRedisClient.set as vi.Mock).mockResolvedValue('OK');
        (mockRedisClient.eval as vi.Mock).mockResolvedValue(1);
        let finish: () => void = () => undefined;
        const work = new Promise<void>((resolve) => {
          finish = resolve;
        });

        const running = service.withLock('resource', () => work, 30);
        await vi.advanceTimersByTimeAsync(10_000);
        finish();
        await expect(running).resolves.toBeUndefined();

        const scripts = (mockRedisClient.eval as vi.Mock).mock.calls.map(
          ([script]) => String(script),
        );
        expect(scripts.some((script) => script.includes("'EXPIRE'"))).toBe(
          true,
        );
        expect(scripts.at(-1)).toContain("redis.call('DEL', KEYS[2])");
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('owned claims', () => {
    it('stores a unique owner with expiry and distinguishes contention from failure', async () => {
      (mockRedisClient.set as vi.Mock)
        .mockResolvedValueOnce('OK')
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error('offline'));
      await expect(
        service.acquireOwnedClaim('claim', 'owner', 300),
      ).resolves.toBe('claimed');
      expect(mockRedisClient.set).toHaveBeenCalledWith(
        'claim',
        'owner',
        'EX',
        300,
        'NX',
      );
      await expect(
        service.acquireOwnedClaim('claim', 'other', 300),
      ).resolves.toBe('duplicate');
      await expect(
        service.acquireOwnedClaim('claim', 'other', 300),
      ).resolves.toBe('unavailable');
    });
    it('atomically fences result writes by owner and retains their TTL', async () => {
      (mockRedisClient.eval as vi.Mock)
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(0);
      await expect(
        service.setOwnedClaimValue(
          'claim',
          'owner',
          'result',
          { status: 'empty' },
          86400,
        ),
      ).resolves.toBe(true);
      expect(mockRedisClient.eval).toHaveBeenCalledWith(
        expect.stringMatching(
          /GET.*KEYS\[1\][\s\S]*ARGV\[1\][\s\S]*return 0[\s\S]*SETEX/,
        ),
        2,
        'claim',
        'result',
        'owner',
        '{"status":"empty"}',
        86400,
      );
      await expect(
        service.setOwnedClaimValue('claim', 'expired', 'result', {}, 60),
      ).resolves.toBe(false);
      expect(mockRedisClient.setex).not.toHaveBeenCalled();
    });
    it('releases only the matching owner and optionally its partial pending result', async () => {
      (mockRedisClient.eval as vi.Mock)
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(0);
      await expect(service.releaseOwnedClaim('claim', 'owner')).resolves.toBe(
        true,
      );
      expect(mockRedisClient.eval).toHaveBeenLastCalledWith(
        expect.stringMatching(/GET.*KEYS\[1\][\s\S]*return 0[\s\S]*DEL/),
        1,
        'claim',
        'owner',
      );
      await expect(
        service.releaseOwnedClaim('claim', 'owner', 'pending'),
      ).resolves.toBe(true);
      expect(mockRedisClient.eval).toHaveBeenLastCalledWith(
        expect.any(String),
        2,
        'claim',
        'pending',
        'owner',
      );
      await expect(
        service.releaseOwnedClaim('claim', 'expired', 'new-pending'),
      ).resolves.toBe(false);
      expect(mockRedisClient.del).not.toHaveBeenCalled();
    });
    it('fails closed on Redis errors and skips commands when Redis is unready', async () => {
      (mockRedisClient.eval as vi.Mock).mockRejectedValue(new Error('offline'));
      await expect(
        service.setOwnedClaimValue('claim', 'owner', 'result', {}, 60),
      ).resolves.toBe(false);
      await expect(service.releaseOwnedClaim('claim', 'owner')).resolves.toBe(
        false,
      );
      expect(loggerService.error).toHaveBeenCalled();
      vi.clearAllMocks();
      isClientReady = false;
      await expect(
        service.acquireOwnedClaim('claim', 'owner', 300),
      ).resolves.toBe('unavailable');
      await expect(
        service.setOwnedClaimValue('claim', 'owner', 'result', {}, 60),
      ).resolves.toBe(false);
      await expect(
        service.releaseOwnedClaim('claim', 'owner', 'pending'),
      ).resolves.toBe(false);
      expect(mockRedisClient.set).not.toHaveBeenCalled();
      expect(mockRedisClient.eval).not.toHaveBeenCalled();
    });
  });

  describe('claimOnce', () => {
    it('reports a first claim', async () => {
      (mockRedisClient.set as vi.Mock).mockResolvedValue('OK');

      await expect(
        service.claimOnce('delivery:1', 3600, ['webhook:replicate']),
      ).resolves.toBe('claimed');
      expect(mockRedisClient.set).toHaveBeenCalledWith(
        'delivery:1',
        '1',
        'EX',
        3600,
        'NX',
      );
      expect(cacheTagsService.setTags).toHaveBeenCalledWith('delivery:1', [
        'webhook:replicate',
      ]);
    });

    it('reports a repeat claim as a duplicate', async () => {
      (mockRedisClient.set as vi.Mock).mockResolvedValue(null);

      await expect(service.claimOnce('delivery:1', 3600)).resolves.toBe(
        'duplicate',
      );
      expect(cacheTagsService.setTags).not.toHaveBeenCalled();
    });

    it('distinguishes a failed command from a duplicate', async () => {
      (mockRedisClient.set as vi.Mock).mockRejectedValue(new Error('boom'));

      await expect(service.claimOnce('delivery:1', 3600)).resolves.toBe(
        'unavailable',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('when the cache client is not ready', () => {
    // A command issued while ioredis is disconnected sits in its offline queue
    // and never settles, so these must short-circuit rather than reach the
    // client: a `try/catch` cannot degrade a call that never returns.
    beforeEach(() => {
      isClientReady = false;
    });

    it('reports a cache miss without issuing a read', async () => {
      await expect(service.get('key')).resolves.toBeNull();
      expect(mockRedisClient.get).not.toHaveBeenCalled();
    });

    it('reports a getdel miss without issuing GETDEL', async () => {
      await expect(service.getdel('single-use:key')).resolves.toBeNull();
      expect(mockRedisClient.getdel).not.toHaveBeenCalled();
    });

    it('reports a failed write without issuing one', async () => {
      await expect(service.set('key', { foo: 'bar' })).resolves.toBe(false);
      expect(mockRedisClient.setex).not.toHaveBeenCalled();
      expect(cacheTagsService.setTags).not.toHaveBeenCalled();
    });

    it('returns a null per key from mget without issuing a read', async () => {
      await expect(service.mget(['a', 'b'])).resolves.toEqual([null, null]);
      expect(mockRedisClient.mget).not.toHaveBeenCalled();
    });

    it('skips tag invalidation', async () => {
      await expect(service.invalidateByTags(['tag'])).resolves.toBe(0);
      expect(cacheTagsService.invalidateByTags).not.toHaveBeenCalled();
    });

    it('refuses to acquire a lock it cannot hold', async () => {
      await expect(service.acquireLock('resource', 60)).resolves.toBe(false);
      expect(mockRedisClient.set).not.toHaveBeenCalled();
    });

    it('reports a claim as unavailable rather than duplicate', async () => {
      // Idempotency callers fail open on `unavailable`; reporting `duplicate`
      // here would drop every inbound event for the length of the outage.
      await expect(service.claimOnce('delivery:1', 3600)).resolves.toBe(
        'unavailable',
      );
      expect(mockRedisClient.set).not.toHaveBeenCalled();
    });

    it('still falls back to the factory in getOrSet', async () => {
      const factory = vi.fn().mockResolvedValue({ fresh: true });
      await expect(service.getOrSet('key', factory)).resolves.toEqual({
        fresh: true,
      });
      expect(factory).toHaveBeenCalledTimes(1);
    });
  });

  describe('generateKey', () => {
    it('joins namespace and parts with colons', () => {
      expect(service.generateKey('brands', 'org-1', 42)).toBe(
        'brands:org-1:42',
      );
    });

    it('returns namespace with trailing colon boundary when no parts given', () => {
      expect(service.generateKey('brands')).toBe('brands:');
    });
  });
});
