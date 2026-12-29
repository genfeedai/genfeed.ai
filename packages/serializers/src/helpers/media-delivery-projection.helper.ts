import type {
  ClipperFrameProjection,
  ClipperFrameReference,
  MediaAssetProjection,
  MediaResourceProjection,
} from '@genfeedai/contracts/interfaces';

const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//i;

// ts-jsonapi names an included resource after the relationship key, not the
// configured type, so the many-valued ingredient relations (post and prompt
// `ingredients`, bookmark `extractedIngredients` / `generatedIngredients`)
// arrive under their own key and need listing here.
const INGREDIENT_TYPES = new Set([
  'ingredient',
  'ingredients',
  'extractedIngredients',
  'generatedIngredients',
  'image',
  'video',
  'voice',
  'music',
  'gif',
  'avatar',
]);
const INGREDIENT_CATEGORIES = new Set([
  'IMAGE',
  'VIDEO',
  'VOICE',
  'MUSIC',
  'GIF',
  'AVATAR',
  'AUDIO',
  'IMAGE_EDIT',
  'VIDEO_EDIT',
  'MODEL_3D',
  'DOCUMENT',
]);

const BRAND_ASSET_CATEGORIES = new Set(['LOGO', 'BANNER', 'REFERENCE']);

function isPlainObjectRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function ingredientIdentity(
  record: Record<string, unknown>,
): string | undefined {
  if (
    typeof record.type === 'string' &&
    INGREDIENT_TYPES.has(record.type) &&
    typeof record.id === 'string' &&
    isPlainObjectRecord(record.attributes)
  )
    return record.id;
  if (
    typeof record.id === 'string' &&
    typeof record.category === 'string' &&
    INGREDIENT_CATEGORIES.has(record.category) &&
    ('cdnUrl' in record || 's3Key' in record)
  )
    return record.id;
  if (
    record.type === 'content_preview_card' &&
    typeof record.assetId === 'string' &&
    ['image', 'video', 'voice', 'music', 'audio'].includes(
      String(record.assetKind),
    )
  )
    return record.assetId;
  if (
    typeof record.id === 'string' &&
    typeof record.status === 'string' &&
    typeof record.url === 'string'
  )
    return record.id;
  if (
    typeof record.ingredientId === 'string' &&
    ('url' in record || 'cdnUrl' in record || 'ingredientUrl' in record)
  )
    return record.ingredientId;
  return undefined;
}

function assetIdentity(record: Record<string, unknown>): string | undefined {
  if (
    record.type === 'asset' &&
    typeof record.id === 'string' &&
    isPlainObjectRecord(record.attributes)
  )
    return record.id;
  if (
    typeof record.id === 'string' &&
    ('parentType' in record ||
      'cloudObjectKey' in record ||
      (['LOGO', 'BANNER', 'REFERENCE'].includes(String(record.category)) &&
        'cdnUrl' in record))
  )
    return record.id;
  // A JSON:API resource included through a relationship is typed after the
  // relationship key (`logo`, `banner`, `references`), not `asset`, and keeps
  // its category inside `attributes`.
  if (
    typeof record.id === 'string' &&
    isPlainObjectRecord(record.attributes) &&
    BRAND_ASSET_CATEGORIES.has(String(record.attributes.category)) &&
    'cdnUrl' in record.attributes
  )
    return record.id;
  if (typeof record.assetId === 'string' && 'url' in record)
    return record.assetId;
  return undefined;
}

interface ClipperMediaReference {
  ingredientId: string;
  withUrl: (
    record: Record<string, unknown>,
    url: string,
  ) => Record<string, unknown>;
}

/**
 * Clipper sources and finished clips name their Library record in
 * `ingredientId` but carry the playable link in their own fields. Only that
 * record identity is used: stored URLs and storage keys are client-editable,
 * so they never decide what gets signed.
 */
function clipperMediaReference(
  record: Record<string, unknown>,
): ClipperMediaReference | undefined {
  const { ingredientId } = record;
  if (typeof ingredientId !== 'string') return undefined;
  if (
    isPlainObjectRecord(record.artifact) &&
    typeof record.artifact.mediaUrl === 'string'
  )
    return {
      ingredientId,
      withUrl: (source, url) => ({
        ...source,
        artifact: {
          ...(source.artifact as Record<string, unknown>),
          mediaUrl: url,
        },
      }),
    };
  if (typeof record.projectId !== 'string') return undefined;
  // The Library record holds the captioned cut when there is one.
  const field = ['captionedVideoUrl', 'videoUrl'].find(
    (key) => typeof record[key] === 'string' && record[key] !== '',
  );
  return field
    ? { ingredientId, withUrl: (clip, url) => ({ ...clip, [field]: url }) }
    : undefined;
}

const CLIPPER_FRAME_ID_PATTERN = /^frame-\d+-\d+$/;

/**
 * The still pictures a Clipper project offers. Only the project and frame ids
 * are used: the link and storage key stored with a frame are client-editable.
 */
function clipperFrameReferences(
  record: Record<string, unknown>,
): ClipperFrameReference[] {
  const { id: projectId } = record;
  const { referenceFrames } = isPlainObjectRecord(record.attributes)
    ? record.attributes
    : record;
  if (
    typeof projectId !== 'string' ||
    !isPlainObjectRecord(referenceFrames) ||
    !Array.isArray(referenceFrames.candidates)
  )
    return [];
  return referenceFrames.candidates.flatMap((frame: unknown) =>
    isPlainObjectRecord(frame) &&
    frame.status === 'available' &&
    typeof frame.id === 'string' &&
    CLIPPER_FRAME_ID_PATTERN.test(frame.id)
      ? [{ frameId: frame.id, projectId }]
      : [],
  );
}

function withClipperFrameUrls(
  record: Record<string, unknown>,
  urls: ReadonlyMap<string, string>,
): Record<string, unknown> {
  const isResource = isPlainObjectRecord(record.attributes);
  const fields = (isResource ? record.attributes : record) as Record<
    string,
    unknown
  >;
  const frames = fields.referenceFrames as Record<string, unknown>;
  const referenceFrames = {
    ...frames,
    candidates: (frames.candidates as unknown[]).map((frame) => {
      if (!isPlainObjectRecord(frame)) return frame;
      const url = urls.get(String(frame.id));
      return url ? { ...frame, url } : frame;
    }),
  };
  return isResource
    ? { ...record, attributes: { ...fields, referenceFrames } }
    : { ...record, referenceFrames };
}

function projectedAssetUrl(asset: unknown): string | null {
  if (!isPlainObjectRecord(asset)) return null;
  const attributes = isPlainObjectRecord(asset.attributes)
    ? asset.attributes
    : asset;
  return typeof attributes.cdnUrl === 'string' ? attributes.cdnUrl : null;
}

function walkRecords(
  value: unknown,
  visit: (record: Record<string, unknown>) => void,
): void {
  if (Array.isArray(value))
    value.forEach((entry) => {
      walkRecords(entry, visit);
    });
  else if (isPlainObjectRecord(value)) {
    visit(value);
    Object.values(value).forEach((entry) => {
      walkRecords(entry, visit);
    });
  }
}

function isBrandRecord(record: Record<string, unknown>): boolean {
  return (
    record.type === 'brand' ||
    (typeof record.slug === 'string' &&
      ('logo' in record || 'banner' in record))
  );
}

function isOrganizationSettingRecord(record: Record<string, unknown>): boolean {
  return (
    record.type === 'organization-setting' || 'defaultAvatarPhotoUrl' in record
  );
}

export interface MediaResponseInventory {
  assetIds: string[];
  clipperFrames: ClipperFrameReference[];
  /** The Library records of Clipper sources and clips, also in `ingredientIds`. */
  clipperIngredientIds: string[];
  hasMediaNodes: boolean;
  hasSocialAvatars: boolean;
  ingredientIds: string[];
}

/**
 * Single-pass inventory of a response payload: collects canonical ingredient
 * and asset identities and detects whether any media projection or social
 * avatar signing is needed so responses without media can fast-return with
 * zero allocations.
 */
export function inspectMediaResponse(
  value: unknown,
  isOrganizationView: boolean,
): MediaResponseInventory {
  const ingredientIds = new Set<string>();
  const clipperIngredientIds = new Set<string>();
  const assetIds = new Set<string>();
  const clipperFrames: ClipperFrameReference[] = [];
  let hasMediaNodes = false;
  let hasSocialAvatars = false;

  const walk = (current: unknown): void => {
    if (typeof current === 'string') {
      if (!hasSocialAvatars && isSocialAvatarUrl(current)) {
        hasSocialAvatars = true;
      }
      return;
    }
    if (Array.isArray(current)) {
      for (let i = 0; i < current.length; i++) {
        walk(current[i]);
      }
      return;
    }
    if (!isPlainObjectRecord(current)) return;

    const ingredientId = ingredientIdentity(current);
    if (ingredientId) {
      ingredientIds.add(ingredientId);
      hasMediaNodes = true;
    }
    const clipperMedia =
      isOrganizationView && !ingredientId
        ? clipperMediaReference(current)
        : undefined;
    if (clipperMedia) {
      ingredientIds.add(clipperMedia.ingredientId);
      clipperIngredientIds.add(clipperMedia.ingredientId);
      hasMediaNodes = true;
    }
    if (isOrganizationView && !ingredientId) {
      const frames = clipperFrameReferences(current);
      if (frames.length > 0) {
        clipperFrames.push(...frames);
        hasMediaNodes = true;
      }
    }
    const assetId = assetIdentity(current);
    if (assetId) {
      assetIds.add(assetId);
      hasMediaNodes = true;
    }
    if (
      !hasMediaNodes &&
      (current.type === 'metadata' ||
        (!isOrganizationView &&
          (isBrandRecord(current) || isOrganizationSettingRecord(current))))
    ) {
      hasMediaNodes = true;
    }

    for (const key in current) {
      if (Object.hasOwn(current, key)) {
        walk(current[key]);
      }
    }
  };

  walk(value);

  return {
    assetIds: [...assetIds],
    clipperFrames,
    clipperIngredientIds: [...clipperIngredientIds],
    hasMediaNodes,
    hasSocialAvatars,
    ingredientIds: [...ingredientIds],
  };
}

/** Inventory canonical record identities from known media response contracts. */
export function ingredientResponseIds(value: unknown): string[] {
  const ids = new Set<string>();
  walkRecords(value, (record) => {
    const id = ingredientIdentity(record);
    if (id) ids.add(id);
  });
  return [...ids];
}

export function assetResponseIds(value: unknown): string[] {
  const ids = new Set<string>();
  walkRecords(value, (record) => {
    const id = assetIdentity(record);
    if (id) ids.add(id);
  });
  return [...ids];
}

/**
 * Typed record projection, including nested JSON:API and bootstrap/import
 * contracts. No arbitrary string is parsed, rewritten or signed here. Uses
 * copy-on-write so cached inputs are never mutated while unchanged subtrees
 * keep their original references with zero allocations.
 */
export function projectMediaResponse(
  value: unknown,
  projections: readonly MediaResourceProjection[],
  isOrganizationView: boolean,
  assets: readonly MediaAssetProjection[] = [],
  /** Library records the member deleted; only Clipper media says so. */
  deletedIngredientIds: readonly string[] = [],
  clipperFrames: readonly ClipperFrameProjection[] = [],
): unknown {
  const frameUrls = new Map<string, Map<string, string>>();
  for (const { frameId, projectId, url } of clipperFrames) {
    const urls = frameUrls.get(projectId) ?? new Map<string, string>();
    frameUrls.set(projectId, urls.set(frameId, url));
  }
  const deleted = new Set(deletedIngredientIds);
  const ingredients = new Map(
    projections.map((projection) => [projection.ingredientId, projection]),
  );
  const metadata = new Map(
    projections
      .filter((projection) => projection.metadataId)
      .map((projection) => [projection.metadataId, projection]),
  );
  const assetUrls = new Map(assets.map((asset) => [asset.assetId, asset.url]));
  const project = (input: unknown): unknown => {
    if (Array.isArray(input)) {
      let output: unknown[] | undefined;
      for (let i = 0; i < input.length; i++) {
        const entry = input[i];
        const projected = project(entry);
        if (projected !== entry) {
          if (!output) {
            output = input.slice(0, i);
          }
          output.push(projected);
        } else if (output) {
          output.push(entry);
        }
      }
      return output ?? input;
    }
    if (!isPlainObjectRecord(input)) return input;

    let output: Record<string, unknown> | undefined;
    const keys = Object.keys(input);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const entry = input[key];
      const projected = project(entry);
      if (projected !== entry) {
        if (!output) {
          output = {};
          for (let j = 0; j < i; j++) {
            const prevKey = keys[j];
            output[prevKey] = input[prevKey];
          }
        }
        output[key] = projected;
      } else if (output) {
        output[key] = entry;
      }
    }

    const ingredientId = ingredientIdentity(input);
    const assetId = ingredientId ? undefined : assetIdentity(input);
    const isMetadata = !ingredientId && !assetId && input.type === 'metadata';
    const isPublicBrand =
      !ingredientId &&
      !assetId &&
      !isMetadata &&
      !isOrganizationView &&
      isBrandRecord(input);
    const isPublicOrgSetting =
      !ingredientId &&
      !assetId &&
      !isMetadata &&
      !isPublicBrand &&
      !isOrganizationView &&
      isOrganizationSettingRecord(input);

    if (
      !ingredientId &&
      !assetId &&
      !isMetadata &&
      !isPublicBrand &&
      !isPublicOrgSetting
    ) {
      const projectFrameUrls =
        isOrganizationView && typeof input.id === 'string'
          ? frameUrls.get(input.id)
          : undefined;
      if (projectFrameUrls && clipperFrameReferences(input).length > 0)
        return withClipperFrameUrls(output ?? input, projectFrameUrls);
      const clipperMedia = isOrganizationView
        ? clipperMediaReference(input)
        : undefined;
      const projection =
        clipperMedia && ingredients.get(clipperMedia.ingredientId);
      if (projection?.storageExpiredAt)
        return {
          ...(output ?? input),
          storageExpiredAt: projection.storageExpiredAt,
        };
      // A post that still uses the record keeps its grant, but the member
      // deleted it from the Library, so Clipper offers no player for it.
      if (clipperMedia && deleted.has(clipperMedia.ingredientId))
        return { ...(output ?? input), isDeletedFromLibrary: true };
      // Without a grant the stored link stays as it is, unsigned.
      return clipperMedia && projection?.grant.url
        ? clipperMedia.withUrl(output ?? input, projection.grant.url)
        : (output ?? input);
    }

    const clonedOutput = output ?? { ...input };
    const isResource =
      typeof input.type === 'string' &&
      typeof input.id === 'string' &&
      isPlainObjectRecord(input.attributes);
    const fields = isResource
      ? { ...(clonedOutput.attributes as Record<string, unknown>) }
      : clonedOutput;

    if (ingredientId) {
      projectIngredient(
        fields,
        ingredients.get(ingredientId),
        ingredientId,
        isOrganizationView,
      );
    } else if (assetId) {
      fields.cdnUrl = assetUrls.get(assetId) ?? null;
      for (const field of ['url', 'publicUrl'])
        if (field in fields) fields[field] = fields.cdnUrl;
      fields.cloudObjectKey = null;
      fields.origin = null;
    } else if (isMetadata) {
      fields.result = metadata.get(String(input.id))?.grant.url ?? null;
    } else if (isPublicBrand) {
      // The logo and banner are brand identity, not generated media: their
      // asset records were already projected above (signed for the brand's own
      // members, null when unavailable), so only the original reference images
      // stay withheld. The derived URL follows the projected logo.
      fields.references = null;
      fields.logoUrl = projectedAssetUrl(fields.logo);
      fields.bannerUrl = projectedAssetUrl(fields.banner);
    } else if (isPublicOrgSetting) {
      fields.defaultAvatarPhotoUrl = null;
    }

    return isResource ? { ...clonedOutput, attributes: fields } : fields;
  };
  return project(value);
}

function projectIngredient(
  fields: Record<string, unknown>,
  projection: MediaResourceProjection | undefined,
  id: string,
  isOrganizationView: boolean,
): void {
  fields.cdnUrl = projection?.grant.url ?? null;
  fields.s3Key = null;
  if ('thumbnailKey' in fields) fields.thumbnailKey = null;
  if (fields.type === 'content_preview_card') {
    for (const media of ['images', 'videos', 'audio'])
      if (Array.isArray(fields[media]))
        fields[media] = projection?.grant.url ? [projection.grant.url] : [];
  }
  fields.mediaDelivery = projection?.grant ?? {
    expiresAt: null,
    id,
    purpose: 'preview',
    state: 'UNSUPPORTED',
    url: null,
  };
  for (const field of [
    'url',
    'publicUrl',
    'ingredientUrl',
    'mediaUrl',
    'downloadUrl',
  ]) {
    if (field in fields) fields[field] = fields.cdnUrl;
  }
  if (isPlainObjectRecord(fields.metadata))
    fields.metadata = { ...fields.metadata, result: fields.cdnUrl };
  // Rows that reference an ingredient (analytics top content) have no
  // generated video thumbnail to sign; images prefer their signed thumbnail
  // when available and otherwise fall back to their signed image URL.
  if ('ingredientId' in fields && 'thumbnailUrl' in fields)
    fields.thumbnailUrl =
      fields.isVideo === true
        ? null
        : (projection?.grant.thumbnailUrl ?? fields.cdnUrl);
  else if ('thumbnailUrl' in fields || projection?.grant.thumbnailUrl)
    fields.thumbnailUrl = projection?.grant.thumbnailUrl ?? null;
  if (!isOrganizationView) {
    for (const field of [
      'generationHarness',
      'imageEdit',
      'reference',
      'endFrame',
      'sources',
      'references',
      'thumbnailUrl',
      'brandLogoUrl',
    ])
      if (field in fields) fields[field] = null;
  }
}

/**
 * Mirrored provider profile photos (`credentials.externalAvatar`) live under
 * this CDN prefix. They are persisted as plain CDN URLs, but a private CDN
 * returns 403 for an unsigned one, so every response re-signs them on read.
 */
const SOCIAL_AVATAR_PATH_PREFIX = '/ingredients/social-avatars/';

function isSocialAvatarUrl(value: string): boolean {
  if (
    !HTTP_PROTOCOL_PREFIX_PATTERN.test(value) ||
    !value.includes(SOCIAL_AVATAR_PATH_PREFIX)
  )
    return false;
  try {
    const { pathname } = new URL(value);
    return (
      pathname.startsWith(SOCIAL_AVATAR_PATH_PREFIX) &&
      pathname.length > SOCIAL_AVATAR_PATH_PREFIX.length
    );
  } catch {
    return false;
  }
}

/**
 * Re-signs mirrored social avatar URLs wherever a response carries them
 * (credential resources, post credentials, analytics accounts, timelines).
 * The prefix holds only copies of public provider profile photos, never
 * tenant media, so it is the one place a CDN URL may be signed without an
 * ingredient or asset record behind it. A URL that cannot be signed is
 * withheld (`null`) rather than left as an unsigned link. The input is never
 * mutated: cached responses stay intact.
 */
export function projectSocialAvatarUrls(
  value: unknown,
  signUrl: (url: string) => string,
): unknown {
  if (typeof value === 'string') {
    if (!isSocialAvatarUrl(value)) return value;
    try {
      return signUrl(value);
    } catch {
      return null;
    }
  }
  if (Array.isArray(value)) {
    let output: unknown[] | undefined;
    for (let i = 0; i < value.length; i++) {
      const entry = value[i];
      const projected = projectSocialAvatarUrls(entry, signUrl);
      if (projected !== entry) {
        if (!output) {
          output = value.slice(0, i);
        }
        output.push(projected);
      } else if (output) {
        output.push(entry);
      }
    }
    return output ?? value;
  }
  if (!isPlainObjectRecord(value)) return value;
  let output: Record<string, unknown> | undefined;
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const entry = value[key];
    const projected = projectSocialAvatarUrls(entry, signUrl);
    if (projected !== entry) {
      if (!output) {
        output = {};
        for (let j = 0; j < i; j++) {
          const prevKey = keys[j];
          output[prevKey] = value[prevKey];
        }
      }
      output[key] = projected;
    } else if (output) {
      output[key] = entry;
    }
  }
  return output ?? value;
}
