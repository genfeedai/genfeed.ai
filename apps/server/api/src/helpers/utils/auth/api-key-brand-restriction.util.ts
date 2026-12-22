import { normalizeRequestBody } from '@api/helpers/utils/request/normalize-request-body.util';
import { isEntityId } from '@genfeedai/contracts/api-types';

/** Request fields that name a brand directly, by id. */
const BRAND_ID_FIELDS = ['brandId', 'brandIds', 'brand'] as const;

/** `brands/:id/...` routes name the brand `id` rather than `brandId`. */
const BRAND_ID_ROUTE_PATTERN = /(?:^|\/)brands\/:id(?:\/|$)/;

export interface BrandNamingRequest {
  body?: unknown;
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  route?: { path?: unknown };
}

export interface BrandRestrictedCaller {
  allowedBrandIds?: readonly string[];
}

function readIds(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(readIds);
  }
  if (typeof value !== 'string') {
    return [];
  }
  return value
    .split(',')
    .map((candidate) => candidate.trim())
    .filter((candidate) => isEntityId(candidate));
}

function readFields(source: unknown): string[] {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return [];
  }
  const record = source as Record<string, unknown>;
  return BRAND_ID_FIELDS.flatMap((field) => readIds(record[field]));
}

/**
 * Every brand id a request names in its path, query or JSON body (#9130),
 * whether the body is flat or a JSON:API document.
 * The key guard 404s a brand-restricted key when any of them is outside its
 * list. Ids that are not entity ids (slugs, names) are not brand ids and are
 * left to the handler.
 */
export function collectRequestedBrandIds(
  request: BrandNamingRequest,
): string[] {
  const routePath =
    typeof request.route?.path === 'string' ? request.route.path : '';
  const pathBrandIds = BRAND_ID_ROUTE_PATTERN.test(routePath)
    ? readIds(request.params?.id)
    : [];

  return [
    ...new Set([
      ...pathBrandIds,
      ...readFields(request.params),
      ...readFields(request.query),
      ...readFields(request.body),
      ...readFields(normalizeRequestBody(request.body)),
    ]),
  ];
}

/**
 * Every entity id a request carries in its path, query or JSON body, under any
 * field name and at any depth, so the key guard can hold a brand-restricted
 * key to the brands of the posts and ingredients among them. Object keys count
 * too: some bodies are maps keyed by id.
 */
export function collectRequestedRecordIds(
  request: BrandNamingRequest,
): string[] {
  const ids = new Set<string>();
  // A stack rather than recursion: a deeply nested body must not overflow.
  const pending: unknown[] = [request.params, request.query, request.body];

  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === 'string') {
      for (const id of readIds(value)) {
        ids.add(id);
      }
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        pending.push(key, child);
      }
    }
  }

  return [...ids];
}

/**
 * Prisma filter narrowing brand-owned rows to a restricted key's brands; an
 * empty object for every other caller.
 */
export function brandRestrictionWhere(
  caller: BrandRestrictedCaller | undefined,
): { brandId?: { in: string[] } } {
  return caller?.allowedBrandIds
    ? { brandId: { in: [...caller.allowedBrandIds] } }
    : {};
}

/**
 * {@link brandRestrictionWhere} for rows that may belong to no brand, such as
 * platform defaults and shared voices: those stay listed. Spread into an `AND`;
 * empty for every caller without a brand limit.
 */
export function brandOrUnbrandedClauses(
  caller: BrandRestrictedCaller | undefined,
): Array<{ OR: Array<{ brandId: null | { in: string[] } }> }> {
  return caller?.allowedBrandIds
    ? [
        {
          OR: [
            { brandId: null },
            { brandId: { in: [...caller.allowedBrandIds] } },
          ],
        },
      ]
    : [];
}
