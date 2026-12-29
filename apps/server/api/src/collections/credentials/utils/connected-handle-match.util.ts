import {
  assertPlatformAvailable,
  withoutHiddenYoutube,
} from '@api/action-origin/youtube-app-only.policy';
import { equalsIgnoringCase } from '@api/helpers/utils/like-pattern/like-pattern.util';
import type { CredentialPlatform } from '@genfeedai/prisma';

const LEADING_AT_SIGN_PATTERN = /^@/;

/**
 * Filter for connected accounts whose whole handle is `handle`, ignoring case
 * and a leading `@`.
 */
export function connectedHandleWhere(handle: string) {
  const name = handle.trim().replace(LEADING_AT_SIGN_PATTERN, '');
  return {
    isConnected: true,
    OR: [name, `@${name}`].map((spelling) => ({
      externalHandle: equalsIgnoringCase(spelling),
    })),
  };
}

/**
 * Drops hidden YouTube channels. A handle held only by those is refused, not
 * reported missing.
 */
export function refuseHiddenOnlyMatch<
  T extends { platform: CredentialPlatform },
>(matches: T[]): T[] {
  const available = withoutHiddenYoutube(matches, (match) => match.platform);
  if (!available.length && matches[0]) {
    assertPlatformAvailable(matches[0].platform);
  }
  return available;
}
