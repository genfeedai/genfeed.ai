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

export function supportsPostEditOnPlatform(
  platform: string | null | undefined,
): boolean {
  return getPostEditCapability(platform) !== null;
}
