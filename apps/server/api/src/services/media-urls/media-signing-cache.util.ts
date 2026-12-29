import { BrandGuardedMap } from '@libs/prisma/brand-limit.context';

const SIGNING_CACHE_TTL_MS = 30_000;
const SIGNING_CACHE_MAX = 10_000;

export function createTenantTtlCache<T>() {
  const map = new BrandGuardedMap<string, { exp: number; val: T }>();
  return {
    delete: (org: string, id: string) => map.delete(`${org}:${id}`),
    partition(org: string, ids: readonly string[], now: number) {
      const hits: T[] = [];
      const missing: string[] = [];
      for (const id of ids) {
        const key = `${org}:${id}`;
        const hit = map.get(key);
        if (hit && hit.exp > now) hits.push(hit.val);
        else {
          if (hit) map.delete(key);
          missing.push(id);
        }
      }
      return { hits, missing };
    },
    set(org: string, id: string, val: T, now: number) {
      const key = `${org}:${id}`;
      if (map.size >= SIGNING_CACHE_MAX && !map.has(key))
        map.delete(map.keys().next().value as string);
      map.delete(key);
      map.set(key, { exp: now + SIGNING_CACHE_TTL_MS, val });
    },
  };
}
