import { CredentialPlatform } from '..';

/**
 * What Genfeed can change on a post that is already published on its network.
 * `title` is true where the network keeps a title next to the body.
 */
export interface PlatformPostEditCapability {
  title: boolean;
}

/**
 * Platforms where Genfeed edits a published post on the network itself. Each
 * one has a documented provider edit call that the connect scopes already
 * cover. Networks without an edit API (X, Instagram captions, Threads, TikTok,
 * Bluesky, Medium) are absent on purpose: the caller is told so up front
 * instead of Genfeed pretending the network copy changed.
 */
export const PLATFORMS_WITH_POST_EDIT: Readonly<
  Partial<Record<CredentialPlatform, PlatformPostEditCapability>>
> = {
  [CredentialPlatform.BEEHIIV]: { title: true },
  [CredentialPlatform.DEV_TO]: { title: true },
  [CredentialPlatform.DISCORD]: { title: false },
  [CredentialPlatform.FACEBOOK]: { title: false },
  [CredentialPlatform.GHOST]: { title: true },
  [CredentialPlatform.GOOGLE_BUSINESS]: { title: false },
  [CredentialPlatform.LINKEDIN]: { title: false },
  [CredentialPlatform.MASTODON]: { title: false },
  [CredentialPlatform.REDDIT]: { title: false },
  [CredentialPlatform.SHOPIFY]: { title: true },
  [CredentialPlatform.SLACK]: { title: false },
  [CredentialPlatform.TELEGRAM]: { title: false },
  [CredentialPlatform.WORDPRESS]: { title: true },
  [CredentialPlatform.YOUTUBE]: { title: true },
};

export function getPostEditCapability(
  platform: string | null | undefined,
): PlatformPostEditCapability | null {
  if (typeof platform !== 'string') return null;
  const capabilities: Readonly<Record<string, PlatformPostEditCapability>> =
    PLATFORMS_WITH_POST_EDIT as Readonly<
      Record<string, PlatformPostEditCapability>
    >;
  return capabilities[platform.toLowerCase()] ?? null;
}

/** Meta names a Page post `{page-id}_{post-id}`; a video or photo is one number. */
const FACEBOOK_PAGE_POST_ID_PATTERN = /^\d+_\d+$/;

/**
 * Whether the network can change the text of this kind of post. Facebook edits
 * Page posts only: a video is published under its video id, and Meta documents
 * no edit for it. Callers say so up front instead of sending a doomed edit.
 */
export function isPostTextEditableOnPlatform(
  platform: string | null | undefined,
  externalId: string | null | undefined,
): boolean {
  if (!supportsPostEditOnPlatform(platform)) return false;
  if (platform?.toLowerCase() !== CredentialPlatform.FACEBOOK) return true;
  return FACEBOOK_PAGE_POST_ID_PATTERN.test(externalId ?? '');
}

export function supportsPostEditOnPlatform(
  platform: string | null | undefined,
): boolean {
  return getPostEditCapability(platform) !== null;
}
