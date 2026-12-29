/** A private link token: 32 random bytes as base64url. */
export const CONTENT_PREVIEW_TOKEN_SEGMENT = '[A-Za-z0-9_-]{43}';
export const CONTENT_PREVIEW_TOKEN_PATTERN = new RegExp(
  `^${CONTENT_PREVIEW_TOKEN_SEGMENT}$`,
);

/** Drafts one private link can show. */
export const MAX_CONTENT_PREVIEW_ITEMS = 6;
export const DEFAULT_CONTENT_PREVIEW_DAYS = 14;
export const MAX_CONTENT_PREVIEW_DAYS = 90;

/**
 * The website's server reads a private link, so the API would count every
 * reader as that one address. The website names the reader in these headers and
 * proves itself with the secret the two already share.
 */
export const WEBSITE_TOKEN_HEADER = 'x-genfeed-website-token';
export const WEBSITE_VISITOR_IP_HEADER = 'x-genfeed-visitor-ip';
