import type { CredentialPlatform } from '@genfeedai/contracts';
import {
  getCaptionCeiling,
  getChannelCapability,
  hasOpenCaptionLength,
} from '@genfeedai/contracts/api-types/contracts';

/**
 * Caption limit shown when a channel has no entry in the capability catalog.
 * The catalog is the single source of truth for known channels — this only
 * keeps an unmapped channel from rendering a counter with no ceiling.
 */
export const DEFAULT_CHAR_LIMIT = 5000;

/**
 * The longest caption one channel takes, read from `CHANNEL_CAPABILITIES` so
 * the composer and the publish path validate against the same number.
 */
export function resolvePlatformCharLimit(
  platform: CredentialPlatform | string | undefined | null,
): number {
  const caption = platform
    ? getChannelCapability(platform)?.caption
    : undefined;

  return caption ? getCaptionCeiling(caption) : DEFAULT_CHAR_LIMIT;
}

/**
 * True when an editor shows the character count alone, as information: the
 * channel has no length target (X) and the text is within its ceiling. Past the
 * ceiling, and on every other channel, the limit is named.
 */
export function isCharacterCountOnly(
  platform: CredentialPlatform | string | undefined | null,
  used: number,
): boolean {
  const caption = platform
    ? getChannelCapability(platform)?.caption
    : undefined;

  return Boolean(
    caption &&
      hasOpenCaptionLength(caption) &&
      used <= getCaptionCeiling(caption),
  );
}

/**
 * Human channel name for composer chrome, e.g. `LinkedIn` for `linkedin`.
 * Falls back to the raw platform value for channels outside the catalog.
 */
export function resolvePlatformLabel(
  platform: CredentialPlatform | string | undefined | null,
): string {
  if (!platform) {
    return '';
  }

  return getChannelCapability(platform)?.label ?? String(platform);
}
