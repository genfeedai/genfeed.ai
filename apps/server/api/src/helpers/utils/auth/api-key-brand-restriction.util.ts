import { normalizeRequestBody } from '@api/helpers/utils/request/normalize-request-body.util';
import { isEntityId } from '@genfeedai/contracts/api-types';

/** Request fields that name a brand directly, by id. */
const BRAND_ID_FIELDS = ['brandId', 'brandIds', 'brand'] as const;

/**
 * Request fields that can name a post or an ingredient by id. A field may be
 * listed even when it often names something else: the lookup only matches posts
 * and ingredients.
 */
const RECORD_ID_FIELDS: ReadonlySet<string> = new Set([
  'audioReferences',
  'avatar',
  'avatarIngredientId',
  'characterIngredientIds',
  'ctaIngredientId',
  'defaultAvatarIngredientId',
  'endFrame',
  'endImageId',
  'environmentIngredientIds',
  'gifId',
  'ids',
  'imageId',
  'ingredient',
  'ingredientId',
  'ingredientIds',
  'ingredients',
  'music',
  'musicId',
  'parent',
  'parentId',
  'post',
  'postId',
  'postIds',
  'productIngredientIds',
  'referenceId',
  'referenceIngredientIds',
  'references',
  'sourceAsset',
  'sourceContentId',
  'sourceId',
  'sourceIds',
  'sourcePostId',
  'sourceReferenceId',
  'sourceReferenceIds',
  'sourceVideoId',
  'startImageId',
  'videoId',
  'videoReferences',
  'voice',
  'voiceIngredientId',
]);

/** Post and ingredient routes that name the record `id`. */
const RECORD_ID_ROUTE_PATTERN =
  /(?:^|\/)(?:avatars|gifs|images|ingredients|musics|posts|videos|voices)\/:id(?:\/|$)/;

/** Deeper than any request body that names a record. */
const RECORD_ID_SEARCH_DEPTH = 6;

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

/** An id, a list of ids, or `{ id }` objects, as a record field carries them. */
function readRecordValue(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(readRecordValue);
  }
  if (value && typeof value === 'object') {
    return readIds((value as Record<string, unknown>).id);
  }
  return readIds(value);
}

function readRecordFields(source: unknown, depth = 0): string[] {
  if (!source || typeof source !== 'object') {
    return [];
  }
  if (depth > RECORD_ID_SEARCH_DEPTH) {
    return [];
  }
  return Object.entries(source).flatMap(([field, value]) => [
    ...(RECORD_ID_FIELDS.has(field) ? readRecordValue(value) : []),
    ...readRecordFields(value, depth + 1),
  ]);
}

/**
 * Every id a request names in its path, query or JSON body that can be a post
 * or an ingredient, so the key guard can hold a brand-restricted key to the
 * brands of the records themselves.
 */
export function collectRequestedRecordIds(
  request: BrandNamingRequest,
): string[] {
  const routePath =
    typeof request.route?.path === 'string' ? request.route.path : '';
  const pathIds = RECORD_ID_ROUTE_PATTERN.test(routePath)
    ? readIds(request.params?.id)
    : [];

  return [
    ...new Set([
      ...pathIds,
      ...readRecordFields(request.params),
      ...readRecordFields(request.query),
      ...readRecordFields(request.body),
    ]),
  ];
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
