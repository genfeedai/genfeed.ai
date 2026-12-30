import { createHash } from 'node:crypto';
import { IngredientStatus } from '@genfeedai/contracts';
import type {
  MediaDeliveryGrant,
  MediaDeliveryScope,
  MediaDeliverySource,
} from '@genfeedai/contracts/interfaces';
import { ForbiddenException } from '@nestjs/common';

const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//i;

/**
 * Version 2: public copies carry no platform mark. A variant is keyed by this
 * number, so the version-1 copies (stamped "Genfeed.ai") are never served
 * again and each picture is copied clean the next time it is read.
 */
export const MEDIA_DELIVERY_POLICY_VERSION = 2;

export const MEDIA_DELIVERY_SOURCE_SELECT = {
  brandId: true,
  category: true,
  fileSize: true,
  generationCompletedAt: true,
  id: true,
  isPublic: true,
  metadataId: true,
  mimeType: true,
  organizationId: true,
  s3Key: true,
  scope: true,
  status: true,
  storageExpiredAt: true,
  thumbnailKey: true,
  userId: true,
  version: true,
} as const;

export function mediaSourceIdentity(source: MediaDeliverySource): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        source.s3Key,
        source.version,
        source.generationCompletedAt?.toISOString() ?? null,
        source.fileSize,
        source.mimeType,
      ]),
    )
    .digest('hex');
}

export function requireStoredMediaKey(
  source: Pick<MediaDeliverySource, 's3Key'>,
): string {
  if (!source.s3Key || HTTP_PROTOCOL_PREFIX_PATTERN.test(source.s3Key)) {
    throw new ForbiddenException('Media has no trusted storage identity');
  }
  // Return the original bytes: escaped sequences in a raw key are not decoded.
  const key = source.s3Key;
  if (
    key.startsWith('/') ||
    key.includes('\\') ||
    [...key].some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    ) ||
    key
      .split('/')
      .some((segment) => !segment || segment === '.' || segment === '..')
  ) {
    throw new ForbiddenException('Media has an invalid storage identity');
  }
  return key;
}

/**
 * A generation still rendering has no settled file yet, whatever its key
 * holds, so an unusable key reads as pending and not as a failed delivery.
 */
export function isPendingMediaSource(
  source: Pick<MediaDeliverySource, 's3Key' | 'status'>,
): boolean {
  if (source.status !== IngredientStatus.PROCESSING) return false;
  try {
    requireStoredMediaKey(source);
    return false;
  } catch {
    return true;
  }
}

/** The scope's own member, or a participant of the thread it views. */
export function isMediaScopeMember(
  scope: MediaDeliveryScope,
  userId: string | null,
): boolean {
  if (!userId) return false;
  return (
    userId === scope.userId ||
    scope.participantUserIds?.includes(userId) === true
  );
}

export function hasMediaRecordAccess(
  source: MediaDeliverySource,
  scope: MediaDeliveryScope,
): boolean {
  if (source.organizationId !== scope.organizationId) return false;
  if (isMediaScopeMember(scope, source.userId)) return true;
  switch (source.scope) {
    case 'ORGANIZATION':
    case 'PUBLIC':
      return true;
    case 'BRAND':
      return Boolean(scope.brandId && source.brandId === scope.brandId);
    default:
      return false;
  }
}

export function protectedPreviewCategory(
  source: MediaDeliverySource,
): 'images' | 'videos' | null {
  if (['IMAGE', 'IMAGE_EDIT'].includes(source.category)) return 'images';
  if (['VIDEO', 'VIDEO_EDIT'].includes(source.category)) return 'videos';
  return null;
}

/** A grant without a link: the client shows why instead of the media. */
export function unavailableGrant(
  id: string,
  purpose: MediaDeliveryGrant['purpose'],
  state: MediaDeliveryGrant['state'],
): MediaDeliveryGrant {
  return { expiresAt: null, id, purpose, state, url: null };
}
