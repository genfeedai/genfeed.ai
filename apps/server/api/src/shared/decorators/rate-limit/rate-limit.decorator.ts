import { SetMetadata } from '@nestjs/common';

export interface RateLimitOptions {
  windowMs?: number; // Time window in milliseconds
  limit?: number; // Maximum number of requests
  /**
   * `global` counts every caller of the endpoint together, so it caps the
   * spend behind a public endpoint no matter how many IPs call it.
   */
  scope?: 'global' | 'ip' | 'organization' | 'user';
  /** Plain sentence the 429 answer carries instead of the retry hint. */
  message?: string;
  skipSuccessfulRequests?: boolean; // Skip counting successful requests
  skipFailedRequests?: boolean; // Skip counting failed requests
  keyGenerator?: string; // Custom key generator function name
  user?: string; // Custom user identifier for rate limiting
  /**
   * For a route the website reads from its server: count the reader it names
   * instead of the website's own address.
   */
  countsWebsiteVisitor?: boolean;
}

export const RATE_LIMIT_KEY = 'rateLimit';

/**
 * Custom rate limit decorator for per-endpoint rate limiting
 * @param options Rate limit configuration. A list is checked in order, and a
 * request refused by one window is not counted by the windows after it.
 */
export const RateLimit = (options: RateLimitOptions | RateLimitOptions[]) =>
  SetMetadata(RATE_LIMIT_KEY, options);

/**
 * Common rate limit presets
 */
function getEnvInt(key: string, fallback: number): number {
  // biome-ignore lint/style/noProcessEnv: preset limits are module-level constants evaluated at import time
  const raw = process.env[key];
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

export const RateLimitPresets = {
  // For authentication endpoints
  auth: {
    limit: getEnvInt('RATE_LIMIT_AUTH_LIMIT', 10),
    scope: 'ip' as const,
    skipSuccessfulRequests: false,
    windowMs: getEnvInt('RATE_LIMIT_AUTH_WINDOW_MS', 15 * 60 * 1000),
  },

  // For external API proxies
  external: {
    limit: getEnvInt('RATE_LIMIT_EXTERNAL_LIMIT', 30),
    scope: 'organization' as const,
    windowMs: getEnvInt('RATE_LIMIT_EXTERNAL_WINDOW_MS', 60 * 1000),
  },

  // Relaxed for read-heavy operations
  relaxed: {
    limit: getEnvInt('RATE_LIMIT_RELAXED_LIMIT', 200),
    scope: 'user' as const,
    windowMs: getEnvInt('RATE_LIMIT_RELAXED_WINDOW_MS', 60 * 1000),
  },

  // Standard rate limit for most endpoints
  standard: {
    limit: getEnvInt('RATE_LIMIT_STANDARD_LIMIT', 60),
    scope: 'user' as const,
    windowMs: getEnvInt('RATE_LIMIT_STANDARD_WINDOW_MS', 60 * 1000),
  },
  // Very restrictive for sensitive operations
  strict: {
    limit: getEnvInt('RATE_LIMIT_STRICT_LIMIT', 5),
    scope: 'ip' as const,
    windowMs: getEnvInt('RATE_LIMIT_STRICT_WINDOW_MS', 60 * 1_000),
  },

  // For single-file uploads and presigned upload requests
  upload: {
    limit: getEnvInt('RATE_LIMIT_UPLOAD_LIMIT', 60),
    scope: 'user' as const,
    windowMs: getEnvInt('RATE_LIMIT_UPLOAD_WINDOW_MS', 5 * 60 * 1000),
  },

  // For file uploads and heavy operations
  uploads: {
    limit: getEnvInt('RATE_LIMIT_UPLOADS_LIMIT', 10),
    scope: 'user' as const,
    windowMs: getEnvInt('RATE_LIMIT_UPLOADS_WINDOW_MS', 5 * 60 * 1000),
  },

  // Starts a paid generation or render
  generationStart: {
    limit: getEnvInt('RATE_LIMIT_GENERATION_START_LIMIT', 30),
    scope: 'user' as const,
    windowMs: getEnvInt('RATE_LIMIT_GENERATION_START_WINDOW_MS', 60 * 1000),
  },

  // Prices a generation without starting one
  quote: {
    limit: getEnvInt('RATE_LIMIT_QUOTE_LIMIT', 60),
    scope: 'organization' as const,
    windowMs: getEnvInt('RATE_LIMIT_QUOTE_WINDOW_MS', 60 * 1000),
  },

  // Opens a payment checkout session
  checkout: {
    limit: getEnvInt('RATE_LIMIT_CHECKOUT_LIMIT', 10),
    scope: 'user' as const,
    windowMs: getEnvInt('RATE_LIMIT_CHECKOUT_WINDOW_MS', 60 * 1000),
  },

  // For webhook endpoints
  webhook: {
    limit: getEnvInt('RATE_LIMIT_WEBHOOK_LIMIT', 100),
    scope: 'ip' as const,
    windowMs: getEnvInt('RATE_LIMIT_WEBHOOK_WINDOW_MS', 60 * 1000),
  },
};
