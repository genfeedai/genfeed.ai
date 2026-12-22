import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The brands the current execution is limited to (an API key limited to some
 * brands, #9130). Undefined for everything else: members, unrestricted keys
 * and background work.
 */
const storage = new AsyncLocalStorage<readonly string[]>();

export function runWithBrandLimit<T>(
  brandIds: readonly string[],
  work: () => T,
): T {
  return storage.run(Object.freeze([...brandIds]), work);
}

export function getBrandLimit(): readonly string[] | undefined {
  return storage.getStore();
}

/** What a cached value holds, for deciding who may share it. */
export type CacheBrandScope = {
  /** The one brand every row behind the value belongs to, if there is one. */
  brandId?: string;
  /** The value holds no database row that a brand limit could narrow. */
  isBrandNeutral?: boolean;
};

/**
 * Whether the current execution may read and fill a cache that other callers
 * read. A limited execution sees fewer rows than others do, so a value it
 * computes must not reach them, and theirs must not reach it, unless the value
 * belongs to one of its own brands or holds no brand's rows.
 */
export function mayShareCache(scope: CacheBrandScope = {}): boolean {
  const brandIds = getBrandLimit();
  if (!brandIds) {
    return true;
  }
  return (
    scope.isBrandNeutral === true ||
    Boolean(scope.brandId && brandIds.includes(scope.brandId))
  );
}

/**
 * A process-lifetime map of values built from database rows, or of loads in
 * flight. A brand-limited execution neither reads it nor writes to it.
 */
export class BrandGuardedMap<K, V> extends Map<K, V> {
  override get(key: K): V | undefined {
    return getBrandLimit() ? undefined : super.get(key);
  }

  override has(key: K): boolean {
    return !getBrandLimit() && super.has(key);
  }

  override set(key: K, value: V): this {
    return getBrandLimit() ? this : super.set(key, value);
  }
}
