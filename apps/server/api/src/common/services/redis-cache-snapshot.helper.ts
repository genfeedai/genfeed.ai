import type Redis from 'ioredis';

export async function storeRedisSnapshot<T>(
  publisher: Redis,
  cacheKey: string,
  keysSetKeys: readonly string[],
  ttlSeconds: number,
  keysSetTtlSeconds: number,
  payload: T,
): Promise<void> {
  await Promise.all([
    publisher.setex(cacheKey, ttlSeconds, JSON.stringify(payload)),
    ...keysSetKeys.flatMap((keysSetKey) => [
      publisher.sadd(keysSetKey, cacheKey),
      publisher.expire(keysSetKey, keysSetTtlSeconds),
    ]),
  ]);
}

export async function invalidateRedisSnapshot(
  publisher: Redis,
  keysSetKey: string,
): Promise<number> {
  const keys = await publisher.smembers(keysSetKey);

  if (keys.length > 0) {
    await publisher.unlink([...keys, keysSetKey]);
  } else {
    await publisher.unlink(keysSetKey);
  }

  return keys.length;
}
