import {
  buildThreadsSearchUrl,
  buildXListUrl,
  parseSocialPostUrl,
  parseXListId,
  SocialSourcePlatform,
  SocialSourceType,
} from '@genfeedai/contracts';
import { BadRequestException } from '@nestjs/common';

const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//i;
const WWW_PREFIX_PATTERN = /^www\./;
const LEADING_AT_SIGN_PATTERN = /^@/;
const LEADING_SLASHES_PATTERN = /^\/+/;
const WHITESPACE_PATTERN = /\s+/g;

const YOUTUBE_CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;

const SOCIAL_SOURCE_PLATFORMS = new Set<string>(
  Object.values(SocialSourcePlatform),
);

/**
 * Profile-URL path prefixes that sit in front of the handle on platforms
 * whose profile URLs are not `/{handle}`.
 */
const PROFILE_PATH_PREFIXES: Readonly<Record<string, ReadonlySet<string>>> = {
  [SocialSourcePlatform.LINKEDIN]: new Set(['in', 'company', 'school']),
};

/**
 * Non-throwing platform mapper: credential platforms share their wire value
 * with {@link SocialSourcePlatform}; every other platform has no source
 * collector and maps to `undefined`.
 */
export function toSocialSourcePlatform(
  platform: string | null | undefined,
): SocialSourcePlatform | undefined {
  const normalized = platform?.trim().toLowerCase();
  return normalized && SOCIAL_SOURCE_PLATFORMS.has(normalized)
    ? (normalized as SocialSourcePlatform)
    : undefined;
}

export function normalizePlatform(platform: string): SocialSourcePlatform {
  const resolved = toSocialSourcePlatform(platform);
  if (!resolved) {
    throw new BadRequestException(`Unsupported source platform: ${platform}`);
  }
  return resolved;
}

/**
 * The list id when the input follows an X List: a pasted list link, or a bare
 * id sent together with `sourceType: list`. Null for every other source.
 */
export function resolveXListId(
  platform: string,
  input: string,
  sourceType?: SocialSourceType,
): string | null {
  const isListRequested = sourceType === SocialSourceType.LIST;
  const linked = parseXListId(input);
  const listId =
    linked ??
    (isListRequested ? parseXListId(buildXListUrl(input.trim())) : null);
  if (listId && platform === SocialSourcePlatform.TWITTER) {
    return listId;
  }
  if (isListRequested) {
    throw new BadRequestException(
      'An X List link must look like https://x.com/i/lists/1234567890',
    );
  }
  return null;
}

/**
 * The type a source is stored with. A Threads source is always a keyword
 * search, because Threads shows no account timeline but the connected one's.
 */
export function resolveSourceType(
  platform: SocialSourcePlatform,
  sourceType?: SocialSourceType,
): SocialSourceType {
  const isSearch = sourceType === SocialSourceType.SEARCH;
  if (platform !== SocialSourcePlatform.THREADS) {
    if (isSearch) {
      throw new BadRequestException('Only Threads can be followed by keyword');
    }
    return sourceType ?? SocialSourceType.ACCOUNT;
  }
  if (sourceType && !isSearch) {
    throw new BadRequestException(
      'Threads is followed by keyword, not by account',
    );
  }
  return SocialSourceType.SEARCH;
}

/** One spelling per phrase, so the same search is never followed twice. */
function normalizeSearchPhrase(input: string): string {
  const phrase = input.trim().replace(WHITESPACE_PATTERN, ' ').toLowerCase();
  if (!phrase) {
    throw new BadRequestException('A search phrase is required');
  }
  if (HTTP_PROTOCOL_PREFIX_PATTERN.test(phrase)) {
    throw new BadRequestException(
      'Enter the words to search Threads for, not a link',
    );
  }
  return phrase;
}

export function normalizeHandle(platform: string, input: string): string {
  if (platform === SocialSourcePlatform.THREADS) {
    return normalizeSearchPhrase(input);
  }
  const trimmed = input.trim();
  try {
    if (HTTP_PROTOCOL_PREFIX_PATTERN.test(trimmed)) {
      // Regression guard (#2660): a URL with a post identifier must never
      // silently degrade into following the whole account.
      if (parseSocialPostUrl(trimmed)) {
        throw new BadRequestException(
          'This link points to a specific post — use "Import post" instead, or enter the account handle to follow the account',
        );
      }
      if (parseXListId(trimmed)) {
        throw new BadRequestException(
          'This link points to an X List, not to an account',
        );
      }
      const url = new URL(trimmed);
      const hostname = url.hostname
        .toLowerCase()
        .replace(WWW_PREFIX_PATTERN, '');
      const allowedHosts = getPlatformHosts(platform);
      if (!allowedHosts.includes(hostname)) {
        throw new BadRequestException(
          `Profile URL must use ${allowedHosts.join(' or ')}`,
        );
      }
      const segments = url.pathname.split('/').filter(Boolean);
      if (platform === SocialSourcePlatform.YOUTUBE) {
        if (segments.length === 2 && segments[0] === 'channel') {
          const channelId = segments[1];
          if (!channelId || !YOUTUBE_CHANNEL_ID.test(channelId)) {
            throw new BadRequestException(
              'YouTube profile URL must include a valid channel ID',
            );
          }
          return channelId;
        }
        if (
          segments.length === 1 &&
          segments[0]?.startsWith('@') &&
          segments[0] !== '@'
        ) {
          return normalizeHandle(platform, segments[0]);
        }
        throw new BadRequestException(
          'YouTube profile URL must use /@handle or /channel/channelId',
        );
      }
      const prefixes = PROFILE_PATH_PREFIXES[platform];
      const path =
        prefixes && segments[0] && prefixes.has(segments[0].toLowerCase())
          ? segments[1]
          : segments[0];
      if (!path || path === '@') {
        throw new BadRequestException('Profile URL must include a handle');
      }
      return normalizeHandle(platform, path);
    }
  } catch (error: unknown) {
    if (error instanceof BadRequestException) {
      throw error;
    }
    throw new BadRequestException('Profile URL is invalid');
  }

  if (
    platform === SocialSourcePlatform.YOUTUBE &&
    YOUTUBE_CHANNEL_ID.test(trimmed)
  ) {
    return trimmed;
  }

  const handle = trimmed
    .replace(LEADING_AT_SIGN_PATTERN, '')
    .replace(LEADING_SLASHES_PATTERN, '')
    .trim()
    .toLowerCase();
  if (!handle) {
    throw new BadRequestException('Social source handle is required');
  }
  return handle;
}

function getPlatformHosts(platform: string): string[] {
  switch (platform) {
    case SocialSourcePlatform.INSTAGRAM:
      return ['instagram.com'];
    case SocialSourcePlatform.TIKTOK:
      return ['tiktok.com'];
    case SocialSourcePlatform.TWITTER:
      return ['x.com', 'twitter.com'];
    case SocialSourcePlatform.YOUTUBE:
      return ['youtube.com', 'm.youtube.com'];
    case SocialSourcePlatform.LINKEDIN:
      return ['linkedin.com'];
    default:
      throw new BadRequestException(`Unsupported source platform: ${platform}`);
  }
}

export function buildProfileUrl(platform: string, handle: string): string {
  const cleanHandle = normalizeHandle(platform, handle);
  switch (platform) {
    case SocialSourcePlatform.INSTAGRAM:
      return `https://www.instagram.com/${cleanHandle}`;
    case SocialSourcePlatform.TIKTOK:
      return `https://www.tiktok.com/@${cleanHandle}`;
    case SocialSourcePlatform.YOUTUBE:
      return YOUTUBE_CHANNEL_ID.test(cleanHandle)
        ? `https://www.youtube.com/channel/${cleanHandle}`
        : `https://www.youtube.com/@${cleanHandle}`;
    case SocialSourcePlatform.LINKEDIN:
      return `https://www.linkedin.com/in/${cleanHandle}`;
    case SocialSourcePlatform.TWITTER:
      return `https://x.com/${cleanHandle}`;
    case SocialSourcePlatform.THREADS:
      return buildThreadsSearchUrl(cleanHandle);
    default:
      throw new BadRequestException(`Unsupported source platform: ${platform}`);
  }
}
