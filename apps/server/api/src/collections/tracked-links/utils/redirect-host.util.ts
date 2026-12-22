import { isBlockedLiteralHost } from '@libs/security/destination-guard';

/** Whether a host is local, private or reserved, so no link may lead to it. */
export function isBlockedRedirectHost(hostname: string): boolean {
  return isBlockedLiteralHost(hostname);
}
