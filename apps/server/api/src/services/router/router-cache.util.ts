const ROUTER_CACHE_TTL_MS = 30_000;

export const USABLE_MODELS_CACHE_MAX_ENTRIES = 500;
export const PRICING_PROFILE_CACHE_MAX_ENTRIES = 2_000;

export interface RouterCacheEntry<T> {
  expiresAt: number;
  value: T;
}

export type RouterCache<T> = Map<string, RouterCacheEntry<T>>;

export function readRouterCache<T>(
  cache: RouterCache<T>,
  key: string,
): { hit: true; value: T } | { hit: false } {
  const entry = cache.get(key);
  if (!entry) {
    return { hit: false };
  }
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return { hit: false };
  }
  return { hit: true, value: entry.value };
}

export function writeRouterCache<T>(
  cache: RouterCache<T>,
  maxEntries: number,
  key: string,
  value: T,
): void {
  const now = Date.now();
  if (!cache.has(key) && cache.size >= maxEntries) {
    for (const [entryKey, entry] of cache) {
      if (entry.expiresAt <= now) {
        cache.delete(entryKey);
      }
    }
    while (cache.size >= maxEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
  }
  cache.set(key, { expiresAt: now + ROUTER_CACHE_TTL_MS, value });
}
