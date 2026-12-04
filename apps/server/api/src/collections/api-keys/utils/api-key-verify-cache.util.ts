import type { ApiKeyDocument } from '@api/collections/api-keys/schemas/api-key.schema';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';
import type { Redis } from 'ioredis';

export const API_KEY_VERIFY_CACHE_TTL_SECONDS = 90;
export const API_KEY_VERIFY_CACHE_PREFIX = 'apikey:verify:';
export const API_KEY_VERIFY_CACHE_ID_PREFIX = 'apikey:verify:id:';

function reviveCachedApiKey(raw: string): ApiKeyDocument | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.id !== 'string'
    ) {
      return null;
    }
    for (const dateField of [
      'createdAt',
      'updatedAt',
      'expiresAt',
      'lastUsedAt',
      'revokedAt',
    ] as const) {
      const value = parsed[dateField];
      if (typeof value === 'string') {
        parsed[dateField] = new Date(value);
      }
    }
    return parsed as unknown as ApiKeyDocument;
  } catch {
    return null;
  }
}

export const readVerifiedKeyCache = traced(
  'readVerifiedKeyCache',
  async (
    client: Redis | null | undefined,
    logger: LoggerService | undefined,
    verifyKey: string,
    now: Date,
  ): Promise<ApiKeyDocument | null> => {
    if (!client) {
      return null;
    }

    try {
      const cached = await client.get(verifyKey);
      if (!cached) {
        return null;
      }
      const doc = reviveCachedApiKey(cached);
      if (!doc || doc.isRevoked) {
        return null;
      }
      if (doc.expiresAt && doc.expiresAt.getTime() <= now.getTime()) {
        return null;
      }
      return doc;
    } catch (error: unknown) {
      logger?.warn('Failed to read API key verification cache', {
        error: (error as Error)?.message,
      });
      return null;
    }
  },
);

export const writeVerifiedKeyCache = traced(
  'writeVerifiedKeyCache',
  async (
    client: Redis | null | undefined,
    logger: LoggerService | undefined,
    verifyKey: string,
    apiKey: ApiKeyDocument,
    now: Date,
  ): Promise<void> => {
    if (!client) {
      return;
    }

    let ttlSeconds = API_KEY_VERIFY_CACHE_TTL_SECONDS;
    if (apiKey.expiresAt) {
      const remainingSeconds = Math.floor(
        (apiKey.expiresAt.getTime() - now.getTime()) / 1000,
      );
      if (remainingSeconds <= 0) {
        return;
      }
      ttlSeconds = Math.min(ttlSeconds, remainingSeconds);
    }

    const indexKey = `${API_KEY_VERIFY_CACHE_ID_PREFIX}${apiKey.id}`;
    try {
      const pipeline = client.pipeline();
      pipeline.setex(verifyKey, ttlSeconds, JSON.stringify(apiKey));
      pipeline.sadd(indexKey, verifyKey);
      pipeline.expire(indexKey, ttlSeconds);
      await pipeline.exec();
    } catch (error: unknown) {
      logger?.warn('Failed to write API key verification cache', {
        apiKeyId: apiKey.id,
        error: (error as Error)?.message,
      });
    }
  },
);
