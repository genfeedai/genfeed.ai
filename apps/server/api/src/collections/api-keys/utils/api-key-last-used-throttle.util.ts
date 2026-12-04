import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';
import type { Redis } from 'ioredis';

const LAST_USED_THROTTLE_SECONDS = 60;
const LAST_USED_GATE_PREFIX = 'apikey:last-used:gate:';
const LAST_USED_PENDING_PREFIX = 'apikey:last-used:pending:';
const LOCAL_THROTTLE_MAX_ENTRIES = 10_000;

export type LocalLastUsedThrottle = Map<
  string,
  { lastFlushedAtMs: number; pendingCount: number }
>;

/**
 * Decide whether this request may write `lastUsedAt` now. Returns how much to
 * add to `usageCount` (this request plus the ones throttled since the last
 * write), or `null` when the request falls inside the throttle window and was
 * only counted for the next write.
 */
export const takeLastUsedIncrement = traced(
  'takeLastUsedIncrement',
  async (
    client: Redis | null | undefined,
    logger: LoggerService | undefined,
    localThrottle: LocalLastUsedThrottle | undefined,
    keyId: string,
  ): Promise<number | null> => {
    let incrementBy = 1;

    if (client) {
      const gateKey = `${LAST_USED_GATE_PREFIX}${keyId}`;
      const pendingKey = `${LAST_USED_PENDING_PREFIX}${keyId}`;
      try {
        const acquired = await client.set(
          gateKey,
          '1',
          'EX',
          LAST_USED_THROTTLE_SECONDS,
          'NX',
        );
        if (acquired !== 'OK') {
          const pipeline = client.pipeline();
          pipeline.incr(pendingKey);
          pipeline.expire(pendingKey, LAST_USED_THROTTLE_SECONDS * 60);
          await pipeline.exec();
          return null;
        }

        const pendingRaw = await client.getdel(pendingKey);
        const pendingCount = pendingRaw ? Number.parseInt(pendingRaw, 10) : 0;
        if (Number.isFinite(pendingCount) && pendingCount > 0) {
          incrementBy += pendingCount;
        }
      } catch (error: unknown) {
        logger?.warn('API key lastUsed throttle fallback due to Redis error', {
          error: (error as Error)?.message,
          keyId,
        });
      }
      return incrementBy;
    }

    if (!localThrottle) {
      return incrementBy;
    }
    const nowMs = Date.now();
    const windowMs = LAST_USED_THROTTLE_SECONDS * 1000;
    const entry = localThrottle.get(keyId);
    if (entry && nowMs - entry.lastFlushedAtMs < windowMs) {
      entry.pendingCount += 1;
      return null;
    }
    if (entry) {
      incrementBy += entry.pendingCount;
    } else if (localThrottle.size >= LOCAL_THROTTLE_MAX_ENTRIES) {
      const oldest = localThrottle.keys().next().value;
      if (oldest) {
        localThrottle.delete(oldest);
      }
    }
    localThrottle.set(keyId, { lastFlushedAtMs: nowMs, pendingCount: 0 });
    return incrementBy;
  },
);
