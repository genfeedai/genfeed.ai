import { markSecurityEvent } from '@libs/logger/wide-event/wide-event.security';
import { isBlockedLiteralHost } from '@libs/security/destination-guard';
import { BadRequestException } from '@nestjs/common';

/**
 * Reject a hostname that spells out a local, private or reserved target.
 * Spelling check only, with no DNS lookup: a caller that fetches the host must
 * still use `safeFetch` or a pinned agent. Throws BadRequestException.
 */
export function assertHostNotPrivate(hostname: string): void {
  if (isBlockedLiteralHost(hostname)) {
    markSecurityEvent('outbound_destination_blocked');
    throw new BadRequestException('URL points to a blocked address');
  }
}

/**
 * Parse a URL and validate its hostname. Throws BadRequestException for
 * unparseable URLs or SSRF targets.
 */
export function assertUrlNotPrivate(url: string): void {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    throw new BadRequestException('Invalid URL');
  }

  assertHostNotPrivate(parsed.hostname);
}
