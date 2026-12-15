import { isAccountAvatarOrigin } from '@mcp/ui/avatar-origins';

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
export function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
function parseSafeUrl(value: unknown): URL | undefined {
  try {
    const url = new URL(text(value));
    return ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url
      : undefined;
  } catch {
    return undefined;
  }
}
export function safeUrl(value: unknown): string | undefined {
  return parseSafeUrl(value)?.href;
}
export function mediaUrl(
  value: unknown,
  origins: readonly string[],
): string | undefined {
  const url = parseSafeUrl(value);
  return url && origins.includes(url.origin) ? url.href : undefined;
}
/**
 * A safe picture on a bridge media origin or on a platform's own image CDN: an
 * account avatar, or the cover of a post Genfeed links to and never re-hosts.
 */
export function trustedImageUrl(
  value: unknown,
  origins: readonly string[],
): string | undefined {
  const url = parseSafeUrl(value);
  return url && (origins.includes(url.origin) || isAccountAvatarOrigin(url))
    ? url.href
    : undefined;
}
/** A picture on the platform's own CDN rather than on a Genfeed media origin. */
export function isPlatformCover(
  media: { kind: string; url?: string },
  origins: readonly string[],
): boolean {
  return (
    media.kind === 'image' &&
    !mediaUrl(media.url, origins) &&
    Boolean(trustedImageUrl(media.url, origins))
  );
}
