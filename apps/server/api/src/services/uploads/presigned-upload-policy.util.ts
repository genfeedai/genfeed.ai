import { IngredientCategory, normalizeCategory } from '@genfeedai/contracts';
import {
  ACCEPTED_AUDIO_TYPES,
  ACCEPTED_IMAGE_TYPES,
  ACCEPTED_VIDEO_TYPES,
  MAX_FILE_SIZE,
} from '@genfeedai/contracts/constants';
import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

const MEGABYTE = 1024 * 1024;

/**
 * Library images also accept HEIC/HEIF declarations (#5850); conversion is
 * tracked separately in #5629, so the server only has to let them through.
 */
const IMAGE_CONTENT_TYPES: readonly string[] = [
  ...ACCEPTED_IMAGE_TYPES,
  'image/heic',
  'image/heif',
];

const VIDEO_CONTENT_TYPES: readonly string[] = [
  ...ACCEPTED_VIDEO_TYPES,
  'video/avi',
  'video/x-matroska',
  'video/x-msvideo',
];

const AUDIO_CONTENT_TYPES: readonly string[] = [
  ...ACCEPTED_AUDIO_TYPES,
  'audio/aac',
  'audio/flac',
  'audio/webm',
  'audio/x-wav',
];

const DOCUMENT_CONTENT_TYPES: readonly string[] = ['application/pdf'];

interface PresignedUploadPolicy {
  readonly allowedContentTypes: readonly string[];
  readonly maxBytes: number;
}

const IMAGE_POLICY: PresignedUploadPolicy = {
  allowedContentTypes: IMAGE_CONTENT_TYPES,
  maxBytes: 50 * MEGABYTE,
};

const VIDEO_POLICY: PresignedUploadPolicy = {
  allowedContentTypes: VIDEO_CONTENT_TYPES,
  maxBytes: MAX_FILE_SIZE,
};

const AUDIO_POLICY: PresignedUploadPolicy = {
  allowedContentTypes: AUDIO_CONTENT_TYPES,
  maxBytes: 50 * MEGABYTE,
};

const DOCUMENT_POLICY: PresignedUploadPolicy = {
  allowedContentTypes: DOCUMENT_CONTENT_TYPES,
  // LinkedIn, the only channel that publishes a document, takes up to 100 MB.
  maxBytes: 100 * MEGABYTE,
};

const POLICY_BY_CATEGORY: Readonly<
  Partial<Record<IngredientCategory, PresignedUploadPolicy>>
> = {
  [IngredientCategory.AUDIO]: AUDIO_POLICY,
  [IngredientCategory.AVATAR]: IMAGE_POLICY,
  [IngredientCategory.DOCUMENT]: DOCUMENT_POLICY,
  [IngredientCategory.GIF]: IMAGE_POLICY,
  [IngredientCategory.IMAGE]: IMAGE_POLICY,
  [IngredientCategory.IMAGE_EDIT]: IMAGE_POLICY,
  [IngredientCategory.MUSIC]: AUDIO_POLICY,
  [IngredientCategory.VIDEO]: VIDEO_POLICY,
  [IngredientCategory.VIDEO_EDIT]: VIDEO_POLICY,
  [IngredientCategory.VOICE]: AUDIO_POLICY,
};

/** Policy for a category, or `undefined` when it cannot be uploaded directly. */
function resolvePresignedUploadPolicy(
  category: IngredientCategory,
): PresignedUploadPolicy | undefined {
  return POLICY_BY_CATEGORY[category];
}

export function isImageOrVideoCategory(category: IngredientCategory): boolean {
  const policy = resolvePresignedUploadPolicy(category);
  return policy === IMAGE_POLICY || policy === VIDEO_POLICY;
}

export function isAudioCategory(category: IngredientCategory): boolean {
  return resolvePresignedUploadPolicy(category) === AUDIO_POLICY;
}

function normalizeUploadContentType(contentType: unknown): string {
  return typeof contentType === 'string'
    ? (contentType.split(';')[0]?.trim().toLowerCase() ?? '')
    : '';
}

/**
 * Media category for a file when the caller has no upload policy of its own.
 * `image/gif` is a GIF; every other image is an IMAGE.
 */
export function inferDirectUploadCategory(
  contentType: unknown,
): IngredientCategory | undefined {
  const normalized = normalizeUploadContentType(contentType);
  if (normalized === 'image/gif') {
    return IngredientCategory.GIF;
  }
  if (normalized.startsWith('image/')) {
    return IngredientCategory.IMAGE;
  }
  if (normalized.startsWith('video/')) {
    return IngredientCategory.VIDEO;
  }
  if (normalized.startsWith('audio/')) {
    return IngredientCategory.MUSIC;
  }
  if (DOCUMENT_CONTENT_TYPES.includes(normalized)) {
    return IngredientCategory.DOCUMENT;
  }
  return undefined;
}

/**
 * The library posts `INGREDIENT` when no category chip is selected. That label
 * has no upload policy, so the file type picks IMAGE, GIF, VIDEO, MUSIC, or
 * DOCUMENT.
 * An explicit category that already has a policy is left unchanged.
 */
export function resolveDirectUploadCategory(
  requested: IngredientCategory | string | undefined,
  contentType: unknown,
): IngredientCategory {
  const category = normalizeCategory(requested ?? IngredientCategory.IMAGE);
  if (resolvePresignedUploadPolicy(category)) {
    return category;
  }
  return inferDirectUploadCategory(contentType) ?? category;
}

function resolveMaxBytes(
  policy: PresignedUploadPolicy,
  maxBytesOverride?: number,
): number {
  return maxBytesOverride !== undefined && maxBytesOverride > 0
    ? maxBytesOverride
    : policy.maxBytes;
}

/**
 * Enforces the server-side content-type allowlist and size cap for a direct
 * upload before any grant or ingredient exists. Returns the normalized content
 * type that is signed into the upload URL.
 */
export function assertPresignedUploadAllowed(input: {
  category: IngredientCategory;
  contentType: unknown;
  maxBytesOverride?: number;
  sizeBytes?: number;
}): string {
  const policy = resolvePresignedUploadPolicy(input.category);
  if (!policy) {
    throw new BadRequestException(
      `Category "${String(input.category).toLowerCase()}" does not support direct uploads`,
    );
  }

  const contentType = normalizeUploadContentType(input.contentType);
  if (!policy.allowedContentTypes.includes(contentType)) {
    throw new UnsupportedMediaTypeException(
      `Content type "${contentType || 'unknown'}" is not allowed for ${String(input.category).toLowerCase()} uploads. Allowed types: ${policy.allowedContentTypes.join(', ')}`,
    );
  }

  const maxBytes = resolveMaxBytes(policy, input.maxBytesOverride);
  if (input.sizeBytes !== undefined) {
    if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes <= 0) {
      throw new BadRequestException('sizeBytes must be a positive integer');
    }
    if (input.sizeBytes > maxBytes) {
      throw new PayloadTooLargeException(
        `Upload of ${input.sizeBytes} bytes exceeds the ${maxBytes} byte limit for ${String(input.category).toLowerCase()} uploads`,
      );
    }
  }

  return contentType;
}

/** Cap applied when confirming an upload whose declared size was not signed. */
export function resolveUploadMaxBytes(
  category: IngredientCategory,
  maxBytesOverride?: number,
): number | undefined {
  const policy = resolvePresignedUploadPolicy(category);
  return policy ? resolveMaxBytes(policy, maxBytesOverride) : undefined;
}
