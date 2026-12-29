import type Redis from 'ioredis';

type Entry = { expiresAt: number; value: string | Map<string, string> };

/**
 * The Redis commands queue monitoring uses, with key expiry on `Date.now()`.
 * `onCommand` runs before each command; throw in it to make the command fail.
 */
export function createMonitoringRedis(): {
  client: Redis;
  /** A hash as an object, a string as text, an expired key as undefined. */
  get: (key: string) => string | Record<string, string> | undefined;
  onCommand: (command: string, key: string, ...values: string[]) => void;
  /** The keys of each script that was sent. */
  scripts: string[][];
  streams: Map<string, Array<[id: string, fields: string[]]>>;
  ttl: (key: string) => number;
} {
  const entries = new Map<string, Entry>();
  const live = (key: string): Entry | undefined => {
    const entry = entries.get(key);
    if (!entry || entry.expiresAt > Date.now()) return entry;
    entries.delete(key);
    return undefined;
  };
  const hash = (key: string): Map<string, string> => {
    const { value = new Map<string, string>() } = live(key) ?? {};
    if (typeof value === 'string') throw new Error(`WRONGTYPE ${key}`);
    if (!live(key)) entries.set(key, { expiresAt: Infinity, value });
    return value;
  };
  const redis: ReturnType<typeof createMonitoringRedis> = {
    client: {
      del: async (key: string) => {
        redis.onCommand('del', key);
        return Number(entries.delete(key));
      },
      eval: async (_script: string, _count: number, ...keys: string[]) => {
        redis.onCommand('eval', keys.join());
        redis.scripts.push(keys);
        return keys.map((key) => {
          const { value = new Map<string, string>() } = live(key) ?? {};
          return [
            key,
            typeof value !== 'string' &&
              ['alerted', 'breachStartedAt', 'lastAlertAt', 'status'].map(
                (field) => value.get(field) ?? null,
              ),
          ];
        });
      },
      expire: async (key: string, seconds: number) => {
        redis.onCommand('expire', key);
        const entry = live(key);
        if (entry) entry.expiresAt = Date.now() + seconds * 1000;
        return Number(Boolean(entry));
      },
      hdel: async (key: string, ...fields: string[]) => {
        redis.onCommand('hdel', key, ...fields);
        return fields.filter((field) => hash(key).delete(field)).length;
      },
      hset: async (key: string, ...pairs: string[]) => {
        redis.onCommand('hset', key, ...pairs);
        for (let index = 0; index < pairs.length; index += 2)
          hash(key).set(pairs[index], pairs[index + 1]);
        return pairs.length / 2;
      },
      set: async (
        key: string,
        value: string,
        unit: 'EX' | 'PX',
        time: number,
        mode?: 'NX',
      ) => {
        redis.onCommand('set', key);
        if (mode === 'NX' && live(key)) return null;
        const expiresAt = Date.now() + time * (unit === 'EX' ? 1000 : 1);
        entries.set(key, { expiresAt, value });
        return 'OK';
      },
      xrange: async (key: string, start: string) => {
        redis.onCommand('xrange', key);
        return (redis.streams.get(key) ?? []).filter(
          ([id]) => Number.parseInt(id, 10) >= Number.parseInt(start, 10),
        );
      },
    } as unknown as Redis,
    get: (key) => {
      const value = live(key)?.value;
      return value instanceof Map ? Object.fromEntries(value) : value;
    },
    onCommand: () => {},
    scripts: [],
    streams: new Map(),
    ttl: (key) => (live(key)?.expiresAt ?? Date.now()) - Date.now(),
  };
  return redis;
}
