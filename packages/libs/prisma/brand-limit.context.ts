import { AsyncLocalStorage } from 'node:async_hooks';

/** The brands somebody is held to, and whether shared work is added. */
export type BrandLimit = {
  readonly brandIds: readonly string[];
  /**
   * The organization whose shared characters and Library elements may be read
   * and used as well. Not set for work a limited API key saved before keys
   * could use those: it keeps to its brands to the end.
   */
  readonly sharedCharactersIn?: string;
  /** Pictures of shared characters this execution was allowed to use. */
  readonly admittedImageIds?: ReadonlySet<string>;
  /** The user it was read for, to read it again when queued work starts. */
  readonly heldByUserId?: string;
};

type BoundBrandLimit = BrandLimit & { readonly admittedImageIds: Set<string> };

/**
 * What the current execution is limited to (an API key limited to some brands,
 * #9130, or a member with some brands). Undefined for everybody else.
 */
const storage = new AsyncLocalStorage<BoundBrandLimit>();

/** Set while a raw statement that handles the limit itself runs. */
const handledRawSql = new AsyncLocalStorage<RawSqlLimit>();

/**
 * How a raw statement on brand-owned tables is held to the limit: the records
 * it names were checked first, its SQL filters on the brands, or what it reads
 * belongs to the organization as a whole.
 */
export type RawSqlLimit =
  | 'brand-filtered'
  | 'checked-records'
  | 'organization-wide';

/**
 * Runs raw SQL that is held to the limit some other way. Without this, a raw
 * statement naming a brand-owned table is refused for a limited execution.
 */
export function runHandledRawSql<T>(
  limit: RawSqlLimit,
  work: () => PromiseLike<T>,
): Promise<T> {
  // Prisma runs a query when it is awaited, so await inside the context.
  return handledRawSql.run(limit, async () => await work());
}

export function isRawSqlHandled(): boolean {
  return handledRawSql.getStore() !== undefined;
}

/**
 * Runs a lookup that has to see every brand of the organization to be right,
 * such as an organization-wide cap. It must not return rows to the caller.
 */
export function runAcrossBrands<T>(work: () => PromiseLike<T>): Promise<T> {
  return storage.exit(async () => await work());
}

export function runWithBrandLimit<T>(
  brandIds: readonly string[],
  work: () => T,
  sharedCharactersIn?: string,
): T {
  return runUnderBrandLimit({ brandIds, sharedCharactersIn }, work);
}

/** Runs the work under a whole limit, or as it is when there is none. */
export function runUnderBrandLimit<T>(
  limit: BrandLimit | undefined,
  work: () => T,
): T {
  return limit
    ? storage.run(
        {
          ...limit,
          admittedImageIds: new Set(),
          brandIds: Object.freeze([...limit.brandIds]),
        },
        work,
      )
    : work();
}

export function getBrandLimit(): readonly string[] | undefined {
  return storage.getStore()?.brandIds;
}

/** {@link getBrandLimit} with what may be read on top of those brands. */
export function getFullBrandLimit(): BrandLimit | undefined {
  return storage.getStore();
}

/**
 * What every one of the given limits allows; undefined when none limits. Shared
 * characters are added only when no limit among them rules them out.
 */
export function narrowestLimit(
  limits: ReadonlyArray<BrandLimit | undefined>,
): BrandLimit | undefined {
  const [first, ...others] = limits.filter((limit) => limit !== undefined);
  if (!first) {
    return undefined;
  }
  const { sharedCharactersIn } = first;
  const heldByUserId = [first, ...others].find(
    (limit) => limit.heldByUserId,
  )?.heldByUserId;
  return {
    brandIds: first.brandIds.filter((id) =>
      others.every((limit) => limit.brandIds.includes(id)),
    ),
    ...(sharedCharactersIn &&
    others.every((limit) => limit.sharedCharactersIn === sharedCharactersIn)
      ? { sharedCharactersIn }
      : {}),
    ...(heldByUserId ? { heldByUserId } : {}),
  };
}

/**
 * Runs a check on shared characters that is wrong when it misses a brand: is
 * the handle free, whose picture is this. It must answer yes or no, or refuse,
 * without another brand's rows or names. A limit without shared characters stays.
 */
export function runSharedCharacterCheck<T>(
  work: () => PromiseLike<T>,
): Promise<T> {
  return storage.getStore()?.sharedCharactersIn
    ? runAcrossBrands(work)
    : (async () => await work())();
}

/** Lets the rest of this execution read pictures the character check allowed. */
export function admitSharedImages(imageIds: Iterable<string>): void {
  const limit = storage.getStore();
  if (!limit?.sharedCharactersIn) {
    return;
  }
  for (const id of imageIds) {
    limit.admittedImageIds.add(id);
  }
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
