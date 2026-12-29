import { randomUUID } from 'node:crypto';
import {
  CLAIM_CRUN_REQUEST_SLOT_SCRIPT,
  RELEASE_OWNED_CLAIM_SCRIPT,
  SET_OWNED_CLAIM_VALUE_SCRIPT,
} from '@api/services/cache/cache-claim-scripts';
import { CacheClientService } from '@api/services/cache/cache-client.service';
import { CacheLocks } from '@api/services/cache/cache-locks';
import { tagEpochKey } from '@api/services/cache/cache-tag-epoch';
import { CacheTagsService } from '@api/services/cache/cache-tags.service';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { LoggerService } from '@libs/logger/logger.service';
import {
  type CacheBrandScope,
  mayShareCache,
} from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import type Redis from 'ioredis';

const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

export type ServiceCacheOptions = CacheBrandScope & {
  tags?: string[];
  ttl?: number;
};

export type CounterBudgetReservationResult =
  | { status: 'reserved'; reserved: number; total: number }
  | { status: 'exhausted' }
  | { status: 'unavailable' };
export type CounterReservationReconciliationResult =
  | 'settled'
  | 'duplicate'
  | 'unavailable';

/**
 * Stores a cache entry and registers its tags only while every tag still has
 * the epoch the caller read before computing the value.
 * KEYS: entry key, then one epoch key per tag, then one tag-set key per tag.
 * ARGV: ttl, serialized value, tag count, then the expected epoch per tag.
 */
const SET_UNLESS_TAGS_INVALIDATED_SCRIPT = `
local count = tonumber(ARGV[3])
for i = 1, count do
  local current = redis.call('GET', KEYS[1 + i])
  if not current then current = '0' end
  if current ~= ARGV[3 + i] then return 0 end
end
redis.call('SETEX', KEYS[1], ARGV[1], ARGV[2])
local tagTtl = math.max(tonumber(ARGV[1]) or 0, 3600)
for i = 1, count do
  redis.call('SADD', KEYS[1 + count + i], KEYS[1])
  redis.call('EXPIRE', KEYS[1 + count + i], tagTtl)
end
return 1
`;

/**
 * Atomically increments a counter and ensures a TTL is attached on the first
 * increment (or if the key ever lacks an expiration), preventing leaked keys.
 * KEYS[1]: counter key. ARGV[1]: increment delta. ARGV[2]: TTL in seconds.
 */
const INCR_WITH_EXPIRE_SCRIPT = `
local by = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
local count = redis.call('INCRBY', KEYS[1], by)
if count == by or redis.call('TTL', KEYS[1]) == -1 then
  redis.call('EXPIRE', KEYS[1], ttl)
end
return count
`;

const COUNTER_INTEGER_SCRIPT = `
local MAX = 9007199254740991
local function integer(value)
  if type(value) ~= 'string' or not string.match(value, '^%d+$') then return nil end
  local number = tonumber(value)
  if not number or number < 0 or number > MAX or number % 1 ~= 0 then return nil end
  if string.format('%.0f', number) ~= value then return nil end
  return number
end
`;

const COUNTER_VALIDATION_SCRIPT = `${COUNTER_INTEGER_SCRIPT}
if redis.call('TYPE', KEYS[1]).ok ~= 'string' then return 0 end
local current = integer(redis.call('GET', KEYS[1]))
local ttl = redis.call('PTTL', KEYS[1])
if not current or ttl <= 0 then return 0 end
`;

const INITIALIZE_COUNTER_BUDGET_SCRIPT = `${COUNTER_INTEGER_SCRIPT}
local initial = integer(ARGV[1])
local ttl = integer(ARGV[2])
if not initial or not ttl or ttl <= 0 then return 0 end
local kind = redis.call('TYPE', KEYS[1]).ok
if kind == 'none' then
  if redis.call('EXISTS', KEYS[2]) ~= 0 then return 0 end
  redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
  redis.call('SET', KEYS[2], '1', 'EX', ARGV[2])
  return 1
end
if kind ~= 'string' then return 0 end
local remaining = redis.call('PTTL', KEYS[1])
if not integer(redis.call('GET', KEYS[1])) or remaining <= 0 then return 0 end
if redis.call('EXISTS', KEYS[2]) == 0 then
  redis.call('SET', KEYS[2], '1', 'PX', remaining)
end
return 1
`;

const RESERVE_COUNTER_BUDGET_SCRIPT = `${COUNTER_VALIDATION_SCRIPT}
local limit = integer(ARGV[1])
local requested = integer(ARGV[2])
if not limit or limit <= 0 or not requested or requested <= 0 then return 0 end
if redis.call('EXISTS', KEYS[2]) ~= 0 then return 0 end
if current >= limit then return {2} end
local reserved = math.min(requested, limit - current)
local amount = string.format('%.0f', reserved)
redis.call('INCRBY', KEYS[1], amount)
redis.call('HSET', KEYS[2], 'usageKey', KEYS[1], 'reserved', amount, 'state', 'reserved')
redis.call('PEXPIRE', KEYS[2], ttl)
return {1, amount, string.format('%.0f', current + reserved)}
`;

const RECONCILE_COUNTER_RESERVATION_SCRIPT = `${COUNTER_VALIDATION_SCRIPT}
if redis.call('TYPE', KEYS[2]).ok ~= 'hash' or redis.call('PTTL', KEYS[2]) <= 0 then return 0 end
local receipt = redis.call('HMGET', KEYS[2], 'usageKey', 'reserved', 'state', 'actualMicroUsd')
local reserved = integer(receipt[2])
local actual = integer(ARGV[2])
if receipt[1] ~= KEYS[1] or not reserved or reserved <= 0 or receipt[2] ~= ARGV[1] or not actual then return 0 end
if receipt[3] == 'settled' then
  if not integer(receipt[4]) then return 0 end
  return 2
end
if receipt[3] ~= 'reserved' then return 0 end
local delta = actual - reserved
if delta > 0 and current > MAX - delta then return 0 end
local final = current + delta
if final < 0 or final > MAX then return 0 end
redis.call('INCRBY', KEYS[1], string.format('%.0f', delta))
redis.call('HSET', KEYS[2], 'state', 'settled', 'actualMicroUsd', ARGV[2])
return 1
`;

const NOTE_RESEARCH_RESERVATION_SCRIPT = `${COUNTER_VALIDATION_SCRIPT}
local amount = integer(ARGV[1])
if not amount or amount <= 0 then return 0 end
if redis.call('TYPE', KEYS[2]).ok ~= 'hash' then return 0 end
if redis.call('HGET', KEYS[2], 'booksReserved') == '1' then return 2 end
local outstanding = integer(redis.call('GET', KEYS[3]) or '0')
if not outstanding or outstanding > MAX - amount then return 0 end
redis.call('SET', KEYS[3], string.format('%.0f', outstanding + amount), 'PX', ttl)
redis.call('HSET', KEYS[2], 'booksReserved', '1')
return 1
`;

// A provisional hold comes off the counter only when settled actuals that
// are not already recognized cover that whole hold. Recognized dollars
// stay explained. When the books are closed and this capacity does not
// cover the hold, the hold is external: it stays on the counter and stops
// being provisional, so a later settlement cannot spend it again.
const RELEASE_UNRECOGNIZED_HOLD_SCRIPT = `
local function releaseUnrecognizedHold(booked, held, known)
  if held <= 0 then return held, known end
  local unexplained = booked - known
  if unexplained < 0 then unexplained = 0 end
  if unexplained >= held and current >= held then
    local nextRecognized = known + held
    if nextRecognized > booked then nextRecognized = booked end
    redis.call('INCRBY', KEYS[1], string.format('%.0f', -held))
    redis.call('SET', KEYS[6], string.format('%.0f', nextRecognized), 'PX', ttl)
    current = current - held
    known = nextRecognized
  end
  redis.call('SET', KEYS[5], '0', 'PX', ttl)
  return 0, known
end
`;

const NOTE_SETTLED_RESEARCH_RESERVATION_SCRIPT = `${COUNTER_VALIDATION_SCRIPT}
${RELEASE_UNRECOGNIZED_HOLD_SCRIPT}
if redis.call('TYPE', KEYS[2]).ok ~= 'hash' then return 0 end
if redis.call('HGET', KEYS[2], 'booksSettled') == '1' then return 2 end
if redis.call('HGET', KEYS[2], 'state') ~= 'settled' then return 0 end
if redis.call('HGET', KEYS[2], 'booksReserved') ~= '1' then return 0 end
local reserved = integer(redis.call('HGET', KEYS[2], 'reserved'))
local actual = integer(redis.call('HGET', KEYS[2], 'actualMicroUsd'))
local outstanding = integer(redis.call('GET', KEYS[3]) or '0')
local settled = integer(redis.call('GET', KEYS[4]) or '0')
if not reserved or not actual or not outstanding or not settled then return 0 end
if outstanding < reserved or settled > MAX - actual then return 0 end
local settledNow = settled + actual
local outstandingNow = outstanding - reserved
local provisional = integer(redis.call('GET', KEYS[5]) or '0')
local recognized = integer(redis.call('GET', KEYS[6]) or '0')
if provisional == nil or recognized == nil then return 0 end
redis.call('SET', KEYS[3], string.format('%.0f', outstandingNow), 'PX', ttl)
redis.call('SET', KEYS[4], string.format('%.0f', settledNow), 'PX', ttl)
redis.call('HSET', KEYS[2], 'booksSettled', '1')
if outstandingNow == 0 then
  provisional, recognized = releaseUnrecognizedHold(settledNow, provisional, recognized)
end
return 1
`;

export type ResearchReservationNote = 'duplicate' | 'noted' | 'unavailable';
@Traced()
@Injectable()
export class CacheService {
  private readonly defaultTtl = 300; // 5 minutes default
  private readonly constructorName = this.constructor.name;
  private readonly locks: CacheLocks;

  constructor(
    private readonly cacheClientService: CacheClientService,
    private readonly cacheTagsService: CacheTagsService,
    private readonly logger: LoggerService,
  ) {
    this.locks = new CacheLocks(cacheClientService, logger);
  }

  private get client(): Redis {
    return this.cacheClientService.instance;
  }

  /**
   * Whether the cache client can accept a command right now.
   *
   * The `try/catch` on every method below can only fail open on a *rejection*.
   * ioredis buffers commands in its offline queue while a client is
   * disconnected, so a command issued against an unreachable Redis does not
   * reject — it never settles at all, and since this client's reconnect is
   * unbounded by design (see `WorkloadRedisClientService`), nothing ever
   * releases it. A cached endpoint then hangs forever instead of serving
   * uncached, which is the opposite of the intended degradation.
   *
   * `isReady` is exposed by the client service for exactly this gate. Checking
   * it turns "Redis is unreachable" into an immediate cache miss.
   */
  private get isAvailable(): boolean {
    return this.cacheClientService.isReady;
  }

  private logOperationError(
    operation: string,
    details: Parameters<LoggerService['error']>[1],
  ): void {
    this.logger.error(`${this.constructorName} ${operation} error`, details);
  }

  async initializeCounterBudget(
    usageKey: string,
    initialMicroUsd: number,
    ttlSeconds: number,
  ): Promise<boolean> {
    if (
      !this.isAvailable ||
      !usageKey ||
      !Number.isSafeInteger(initialMicroUsd) ||
      initialMicroUsd < 0 ||
      !Number.isSafeInteger(ttlSeconds) ||
      ttlSeconds <= 0
    )
      return false;
    try {
      return (
        (await this.client.eval(
          INITIALIZE_COUNTER_BUDGET_SCRIPT,
          2,
          usageKey,
          `${usageKey}:initialized`,
          String(initialMicroUsd),
          String(ttlSeconds),
        )) === 1
      );
    } catch (error: unknown) {
      this.logOperationError('initializeCounterBudget', { error });
      return false;
    }
  }

  async reserveCounterBudget(
    usageKey: string,
    reservationKey: string,
    limit: number,
    requested: number,
  ): Promise<CounterBudgetReservationResult> {
    if (
      !this.isAvailable ||
      !usageKey ||
      !reservationKey ||
      usageKey === reservationKey ||
      !Number.isSafeInteger(limit) ||
      limit <= 0 ||
      !Number.isSafeInteger(requested) ||
      requested <= 0
    ) {
      return { status: 'unavailable' };
    }
    try {
      const result = await this.client.eval(
        RESERVE_COUNTER_BUDGET_SCRIPT,
        2,
        usageKey,
        reservationKey,
        String(limit),
        String(requested),
      );
      if (Array.isArray(result) && result[0] === 2)
        return { status: 'exhausted' };
      if (Array.isArray(result) && result[0] === 1) {
        const reserved = Number(result[1]);
        const total = Number(result[2]);
        if (
          Number.isSafeInteger(reserved) &&
          reserved > 0 &&
          Number.isSafeInteger(total) &&
          total >= reserved &&
          total <= limit
        ) {
          return { status: 'reserved', reserved, total };
        }
      }
    } catch (error: unknown) {
      this.logOperationError('reserveCounterBudget', { error });
    }
    return { status: 'unavailable' };
  }

  async reconcileCounterReservation(
    usageKey: string,
    reservationKey: string,
    reserved: number,
    actual: number,
  ): Promise<CounterReservationReconciliationResult> {
    if (
      !this.isAvailable ||
      !usageKey ||
      !reservationKey ||
      usageKey === reservationKey ||
      !Number.isSafeInteger(reserved) ||
      reserved <= 0 ||
      !Number.isSafeInteger(actual) ||
      actual < 0
    )
      return 'unavailable';
    try {
      const result = await this.client.eval(
        RECONCILE_COUNTER_RESERVATION_SCRIPT,
        2,
        usageKey,
        reservationKey,
        String(reserved),
        String(actual),
      );
      if (result === 1) return 'settled';
      if (result === 2) return 'duplicate';
    } catch (error: unknown) {
      this.logOperationError('reconcileCounterReservation', { error });
    }
    return 'unavailable';
  }

  /**
   * Record a hosted reservation in the account ledger. Duplicate calls for
   * the same reservation hash do not add the amount twice.
   */
  async noteResearchReservation(
    usageKey: string,
    reservationKey: string,
    reservedMicroUsd: number,
  ): Promise<ResearchReservationNote> {
    return this.evalResearchNote(
      NOTE_RESEARCH_RESERVATION_SCRIPT,
      [usageKey, reservationKey, `${usageKey}:outstanding`],
      [String(reservedMicroUsd)],
      reservedMicroUsd > 0,
    );
  }

  /**
   * Move a settled reservation from outstanding into settled charges.
   * A duplicate settlement does not change the ledger.
   */
  async noteSettledResearchReservation(
    usageKey: string,
    reservationKey: string,
  ): Promise<ResearchReservationNote> {
    return this.evalResearchNote(
      NOTE_SETTLED_RESEARCH_RESERVATION_SCRIPT,
      [
        usageKey,
        reservationKey,
        `${usageKey}:outstanding`,
        `${usageKey}:settled`,
        `${usageKey}:provisional`,
        `${usageKey}:recognized`,
      ],
      [],
      true,
    );
  }

  private async evalResearchNote(
    script: string,
    keys: string[],
    args: string[],
    isValid: boolean,
  ): Promise<ResearchReservationNote> {
    if (!this.isAvailable || !isValid || keys.some((key) => !key)) {
      return 'unavailable';
    }
    try {
      const result = await this.client.eval(
        script,
        keys.length,
        ...keys,
        ...args,
      );
      if (result === 1) return 'noted';
      if (result === 2) return 'duplicate';
    } catch (error: unknown) {
      this.logOperationError('evalResearchNote', { error });
    }
    return 'unavailable';
  }

  async get<T = unknown>(key: string): Promise<T | null> {
    if (!this.isAvailable) {
      return null;
    }

    try {
      const value = await this.client.get(key);
      return value === null ? null : (JSON.parse(value) as T);
    } catch (error: unknown) {
      this.logOperationError('get', { error, key });
      return null;
    }
  }

  async set(
    key: string,
    value: unknown,
    options: ServiceCacheOptions = {},
  ): Promise<boolean> {
    if (!this.isAvailable) {
      return false;
    }

    try {
      const serialized = JSON.stringify(value);
      const ttl = options.ttl || this.defaultTtl;

      await this.client.setex(key, ttl, serialized);
      await this.cacheTagsService.setTags(key, options.tags ?? [], ttl);
      return true;
    } catch (error: unknown) {
      this.logOperationError('set', { error, key });
      return false;
    }
  }

  /**
   * Atomically read and delete `key` in a single round trip (Redis `GETDEL`).
   * Prefer this over a separate `get` + `del` pair for single-use records —
   * two callers racing a get-then-del can both read the value before either
   * delete lands, breaking "consumed exactly once" semantics. `GETDEL` is
   * server-side atomic, so only one caller ever gets the value back.
   */
  async getdel<T = unknown>(key: string): Promise<T | null> {
    if (!this.isAvailable) {
      return null;
    }

    try {
      const value = await this.client.getdel(key);
      return value === null ? null : (JSON.parse(value) as T);
    } catch (error: unknown) {
      this.logOperationError('getdel', { error, key });
      return null;
    }
  }

  async del(key: string): Promise<boolean> {
    if (!this.isAvailable) {
      return false;
    }

    try {
      return (await this.client.del(key)) > 0;
    } catch (error: unknown) {
      this.logOperationError('del', { error, key });
      return false;
    }
  }

  async exists(key: string): Promise<boolean> {
    if (!this.isAvailable) {
      return false;
    }

    try {
      return (await this.client.exists(key)) === 1;
    } catch (error: unknown) {
      this.logOperationError('exists', { error, key });
      return false;
    }
  }

  async incr(key: string, by: number = 1): Promise<number> {
    if (!this.isAvailable) {
      return 0;
    }

    try {
      return await this.client.incrby(key, by);
    } catch (error: unknown) {
      this.logOperationError('incr', {
        by,
        error,
        key,
      });
      return 0;
    }
  }

  /**
   * Atomically increment a counter and attach a TTL when created (or missing),
   * using a single Lua script round-trip so rate-limit keys never leak.
   */
  async incrWithExpire(
    key: string,
    ttlSeconds: number,
    by: number = 1,
  ): Promise<number> {
    if (!this.isAvailable) {
      return 0;
    }

    try {
      const count = await this.client.eval(
        INCR_WITH_EXPIRE_SCRIPT,
        1,
        key,
        String(by),
        String(ttlSeconds),
      );
      return Number(count) || 0;
    } catch (error: unknown) {
      this.logOperationError('incrWithExpire', {
        by,
        error,
        key,
        ttlSeconds,
      });
      return 0;
    }
  }

  async expire(key: string, ttl: number): Promise<boolean> {
    if (!this.isAvailable) {
      return false;
    }

    try {
      return (await this.client.expire(key, ttl)) === 1;
    } catch (error: unknown) {
      this.logOperationError('expire', {
        error,
        key,
        ttl,
      });
      return false;
    }
  }

  async mget<T = unknown>(keys: string[]): Promise<(T | null)[]> {
    if (!this.isAvailable) {
      return keys.map(() => null);
    }

    try {
      const values = await this.client.mget(keys);
      return values.map((value) => (value ? (JSON.parse(value) as T) : null));
    } catch (error: unknown) {
      this.logOperationError('mget', { error, keys });
      return keys.map(() => null);
    }
  }

  async mset(
    keyValues: Record<string, unknown>,
    ttl?: number,
  ): Promise<boolean> {
    if (!this.isAvailable) {
      return false;
    }

    try {
      const pipeline = this.client.multi();

      Object.entries(keyValues).forEach(([key, value]) => {
        const serialized = JSON.stringify(value);
        if (ttl) {
          pipeline.setex(key, ttl, serialized);
        } else {
          pipeline.set(key, serialized);
        }
      });

      await pipeline.exec();
      return true;
    } catch (error: unknown) {
      this.logOperationError('mset', {
        error,
        keyValues,
      });
      return false;
    }
  }

  /**
   * Delete every entry stored with one of `tags` and mark the tags as changed
   * for fills computing a value right now (`readTagEpochs`,
   * `setUnlessTagsInvalidated`).
   */
  invalidateByTags(tags: string[]): Promise<number> {
    if (!this.isAvailable) {
      return Promise.resolve(0);
    }

    return this.cacheTagsService.invalidateByTags(tags);
  }

  /**
   * The current epoch of each tag, in order, or `null` when the cache cannot
   * answer. Read it before computing a value that will be stored with
   * `setUnlessTagsInvalidated`.
   */
  async readTagEpochs(tags: string[]): Promise<string[] | null> {
    if (!this.isAvailable || tags.length === 0) {
      return null;
    }

    try {
      const epochs = await this.client.mget(...tags.map(tagEpochKey));
      return epochs.map((epoch) => epoch ?? '0');
    } catch (error: unknown) {
      this.logOperationError('readTagEpochs', { error, tags });
      return null;
    }
  }

  /**
   * `set` that is skipped when any of `tags` was invalidated after `epochs`
   * were read. The check and the write are one atomic step.
   */
  async setUnlessTagsInvalidated(
    key: string,
    value: unknown,
    options: { tags: string[]; ttl?: number },
    epochs: string[],
  ): Promise<boolean> {
    if (
      !this.isAvailable ||
      options.tags.length === 0 ||
      epochs.length !== options.tags.length
    ) {
      return false;
    }

    try {
      const stored = await this.client.eval(
        SET_UNLESS_TAGS_INVALIDATED_SCRIPT,
        1 + options.tags.length * 2,
        key,
        ...options.tags.map(tagEpochKey),
        ...options.tags.map((tag) => `tag:${tag}`),
        String(options.ttl || this.defaultTtl),
        JSON.stringify(value),
        String(options.tags.length),
        ...epochs,
      );
      return stored === 1;
    } catch (error: unknown) {
      this.logOperationError('setUnlessTagsInvalidated', { error, key });
      return false;
    }
  }

  async getOrSet<T>(
    key: string,
    factory: () => Promise<T>,
    options: ServiceCacheOptions = {},
  ): Promise<T> {
    if (!mayShareCache(options)) {
      return await factory();
    }
    try {
      const cached = await this.get<T>(key);
      if (cached !== null) {
        return cached;
      }

      // Read before the factory runs: an invalidation of one of the tags that
      // lands while it reads must stop its result from being stored.
      const tags = options.tags ?? [];
      const epochs = await this.readTagEpochs(tags);
      const value = await factory();
      if (tags.length === 0) {
        await this.set(key, value, options);
      } else if (epochs) {
        await this.setUnlessTagsInvalidated(
          key,
          value,
          { tags, ttl: options.ttl },
          epochs,
        );
      }
      return value;
    } catch (error: unknown) {
      this.logOperationError('getOrSet', {
        error,
        key,
      });
      return await factory();
    }
  }

  async getOrSetWithLock<T>(
    key: string,
    factory: () => Promise<T | undefined>,
    options: ServiceCacheOptions = {},
    lockTtlSeconds: number = 5,
  ): Promise<T | undefined> {
    if (!mayShareCache(options)) {
      return await factory();
    }
    const cached = await this.get<T>(key);
    if (cached !== null) {
      return cached;
    }

    const lockKey = `cache-populate:${key}`;
    const acquired = await this.acquireLock(lockKey, lockTtlSeconds);

    if (acquired) {
      try {
        const doubleCheck = await this.get<T>(key);
        if (doubleCheck !== null) {
          return doubleCheck;
        }

        const value = await factory();
        if (value !== undefined) {
          await this.set(key, value, options);
        }
        return value;
      } finally {
        await this.releaseLock(lockKey);
      }
    }

    await sleep(50);
    const retryCache = await this.get<T>(key);
    if (retryCache !== null) {
      return retryCache;
    }

    this.logger.debug(
      `${this.constructorName} getOrSetWithLock fallback for ${key}`,
    );
    const value = await factory();
    if (value !== undefined) {
      await this.set(key, value, options);
    }
    return value;
  }

  async flush(): Promise<boolean> {
    if (!this.isAvailable) {
      return false;
    }

    try {
      await this.client.flushdb();
      this.logger.warn(`${this.constructorName} cache flushed`);
      return true;
    } catch (error: unknown) {
      this.logOperationError('flush', error);
      return false;
    }
  }

  generateKey(namespace: string, ...parts: (string | number)[]): string {
    return `${namespace}:${parts.join(':')}`;
  }

  /**
   * Acquire a distributed lock using Redis SET NX with TTL.
   * Returns true if lock was acquired, false if already held by another process.
   *
   * @param lockKey - Unique identifier for the lock
   * @param ttlSeconds - Lock expiration time (prevents deadlocks if process crashes)
   */
  async acquireLock(
    lockKey: string,
    ttlSeconds: number = 300,
  ): Promise<boolean> {
    return this.locks.acquire(lockKey, ttlSeconds);
  }

  async acquireOwnedClaim(
    key: string,
    token: string,
    ttlSeconds: number,
  ): Promise<'claimed' | 'duplicate' | 'unavailable'> {
    if (!this.isAvailable) return 'unavailable';
    try {
      const result = await this.client.set(key, token, 'EX', ttlSeconds, 'NX');
      return result === 'OK' ? 'claimed' : 'duplicate';
    } catch (error: unknown) {
      this.logOperationError('acquireOwnedClaim', { error, key });
      return 'unavailable';
    }
  }

  /** Write a result only while the caller still owns the expiring claim. */
  async setOwnedClaimValue(
    claimKey: string,
    token: string,
    resultKey: string,
    value: unknown,
    ttlSeconds: number,
  ): Promise<boolean> {
    if (!this.isAvailable) return false;
    try {
      return (
        (await this.client.eval(
          SET_OWNED_CLAIM_VALUE_SCRIPT,
          2,
          claimKey,
          resultKey,
          token,
          JSON.stringify(value),
          ttlSeconds,
        )) === 1
      );
    } catch (error: unknown) {
      this.logOperationError('setOwnedClaimValue', {
        error,
        claimKey,
        resultKey,
      });
      return false;
    }
  }

  /** Expired work cannot release a successor's claim or delete its result. */
  async releaseOwnedClaim(
    claimKey: string,
    token: string,
    resultKeyToDelete?: string,
  ): Promise<boolean> {
    if (!this.isAvailable) return false;
    try {
      const keys = resultKeyToDelete
        ? [claimKey, resultKeyToDelete]
        : [claimKey];
      return (
        (await this.client.eval(
          RELEASE_OWNED_CLAIM_SCRIPT,
          keys.length,
          ...keys,
          token,
        )) === 1
      );
    } catch (error: unknown) {
      this.logOperationError('releaseOwnedClaim', {
        error,
        claimKey,
        resultKeyToDelete,
      });
      return false;
    }
  }

  /**
   * Claim `key` exactly once inside `ttlSeconds`, reporting the three outcomes
   * separately.
   *
   * `acquireLock` cannot serve this: it collapses "already held" and "Redis is
   * unreachable" into the same `false`. Idempotency guards need them apart —
   * treating an unreachable cache as "already seen" would silently discard
   * every inbound event for the duration of the outage, which is a far worse
   * failure than handling one event twice.
   *
   * Claims normally expire with the window; a caller whose processing fails
   * after claiming may `del` the key so the sender's retry is not suppressed.
   *
   * @param key - Namespaced identity of the thing being claimed
   * @param ttlSeconds - How long the claim suppresses repeats
   * @param tags - Cache tags that own a successful claim
   */
  async claimCrunRequestSlot(
    fingerprint: string,
  ): Promise<{ isAdmitted: boolean; retryAfterMs: number } | null> {
    if (!this.isAvailable || !SHA256_HEX_PATTERN.test(fingerprint)) return null;
    try {
      const result = await this.client.eval(
        CLAIM_CRUN_REQUEST_SLOT_SCRIPT,
        1,
        `crun:requests:${fingerprint}`,
        randomUUID(),
      );
      if (
        !Array.isArray(result) ||
        result.length !== 2 ||
        ![0, 1].includes(Number(result[0])) ||
        !Number.isFinite(Number(result[1]))
      )
        return null;
      return {
        isAdmitted: Number(result[0]) === 1,
        retryAfterMs: Number(result[1]),
      };
    } catch {
      // Fingerprints, secrets and signed URLs never enter ordinary logs.
      this.logger.warn('Crun request gate is unavailable');
      return null;
    }
  }

  async claimOnce(
    key: string,
    ttlSeconds: number,
    tags: string[] = [],
  ): Promise<'claimed' | 'duplicate' | 'unavailable'> {
    if (!this.isAvailable) {
      return 'unavailable';
    }

    try {
      const result = await this.client.set(key, '1', 'EX', ttlSeconds, 'NX');

      if (result !== 'OK') {
        return 'duplicate';
      }

      await this.cacheTagsService.setTags(key, tags);
      return 'claimed';
    } catch (error: unknown) {
      this.logOperationError('claimOnce', { error, key });
      return 'unavailable';
    }
  }

  /**
   * Release a distributed lock this process holds. A lock that expired and
   * now belongs to another holder is left alone and reported as not released.
   *
   * @param lockKey - The lock identifier to release
   */
  async releaseLock(lockKey: string): Promise<boolean> {
    return this.locks.release(lockKey);
  }

  /**
   * Execute a function while holding a distributed lock.
   * Automatically acquires lock before execution and releases after, and
   * extends it while `fn` runs so work longer than the TTL keeps its lock.
   * If lock cannot be acquired, returns null without executing the function.
   *
   * @param lockKey - Unique identifier for the lock
   * @param fn - Function to execute while holding the lock
   * @param ttlSeconds - Lock expiration time (default: 5 minutes)
   */
  async withLock<T>(
    lockKey: string,
    fn: () => Promise<T>,
    ttlSeconds: number = 300,
  ): Promise<T | null> {
    return this.locks.run(lockKey, fn, ttlSeconds);
  }
}
