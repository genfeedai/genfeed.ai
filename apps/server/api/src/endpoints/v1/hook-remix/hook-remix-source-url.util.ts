import { assertUrlNotPrivate } from '@api/shared/utils/ssrf.util';
import { BadRequestException } from '@nestjs/common';

/** Hosts yt-dlp may be pointed at; it would fetch any other host it is given. */
export const HOOK_REMIX_SOURCE_HOSTS = [
  'youtu.be',
  'youtube.com',
  'm.youtube.com',
  'www.youtube.com',
];

/**
 * Throws unless the URL is an https link to a supported video host. The DTO
 * checks the same list for HTTP callers; this also covers any caller that
 * reaches the service without going through the DTO.
 */
export function assertHookRemixSourceUrl(url: string): void {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    throw new BadRequestException('Invalid video URL');
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    !HOOK_REMIX_SOURCE_HOSTS.includes(parsed.hostname.toLowerCase())
  ) {
    throw new BadRequestException('Only YouTube video URLs are supported');
  }

  assertUrlNotPrivate(url);
}
