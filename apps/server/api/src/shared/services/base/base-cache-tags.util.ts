import {
  GLOBAL_PAGINATED_QUERY_CACHE_TAG,
  paginatedQueryCacheTag,
} from '@api/shared/utils/query-cache/query-cache.util';

/** The tenant named by a document or a Prisma `where`, if it names one. */
export function extractOrganizationId(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const candidate = (value as Record<string, unknown>).organizationId;
  if (typeof candidate === 'string' && candidate.length > 0) {
    return candidate;
  }
  if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
    const equals = (candidate as Record<string, unknown>).equals;
    if (typeof equals === 'string' && equals.length > 0) {
      return equals;
    }
  }
  return undefined;
}

export function buildReadCacheTags(
  collectionName: string,
  organizationId?: string,
): string[] {
  if (organizationId) {
    return [
      `collection:${collectionName}:org:${organizationId}`,
      `query:${collectionName}:org:${organizationId}`,
      `${paginatedQueryCacheTag(collectionName)}:org:${organizationId}`,
      GLOBAL_PAGINATED_QUERY_CACHE_TAG,
    ];
  }
  return [
    `collection:${collectionName}`,
    `query:${collectionName}`,
    paginatedQueryCacheTag(collectionName),
    GLOBAL_PAGINATED_QUERY_CACHE_TAG,
  ];
}

export function buildWriteCacheTags(
  collectionName: string,
  organizationId?: string,
): string[] {
  // Reads and response caches that name no organization register under the
  // bare tags, so every write clears them; only the org-suffixed tags are
  // tenant-specific, which keeps one tenant's write off another tenant's reads.
  const bareTags = [
    collectionName,
    `collection:${collectionName}`,
    `query:${collectionName}`,
    paginatedQueryCacheTag(collectionName),
  ];
  if (organizationId) {
    return [
      ...bareTags,
      `collection:${collectionName}:org:${organizationId}`,
      `query:${collectionName}:org:${organizationId}`,
      `${paginatedQueryCacheTag(collectionName)}:org:${organizationId}`,
    ];
  }
  return bareTags;
}
