import { requireStoredMediaKey } from '@api/services/media-urls/media-delivery-policy.util';

/** Copies of public provider profile photos (`credentials.externalAvatar`). */
const SOCIAL_AVATAR_STORAGE_PREFIX = 'ingredients/social-avatars/';
/** A self-hosted URL is `/local/<key>`, with or without a host. */
const STORED_PATH_PREFIX_PATTERN = /^\/(?:local\/)?/;

/**
 * The object key of a mirrored profile picture. Only the key is kept from the
 * stored URL, so it always names our own copy and never another host's file.
 */
export function socialAvatarStorageKey(
  avatarUrl: string | null | undefined,
): string | null {
  if (!avatarUrl) return null;
  try {
    const key = requireStoredMediaKey({
      s3Key: decodeURIComponent(
        new URL(avatarUrl, 'http://localhost').pathname,
      ).replace(STORED_PATH_PREFIX_PATTERN, ''),
    });
    return key.startsWith(SOCIAL_AVATAR_STORAGE_PREFIX) ? key : null;
  } catch {
    return null;
  }
}
