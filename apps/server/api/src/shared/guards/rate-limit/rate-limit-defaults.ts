import type { RateLimitOptions } from '@api/shared/decorators/rate-limit/rate-limit.decorator';

const ONE_MINUTE_MS = 60 * 1000;

/** Requests per minute from one address, across every route. */
const GLOBAL_IP_LIMIT_PER_MINUTE = {
  development: 100_000,
  production: 1_000,
} as const;

export function resolveGlobalIpLimit(nodeEnv: unknown): number {
  return nodeEnv === 'production'
    ? GLOBAL_IP_LIMIT_PER_MINUTE.production
    : GLOBAL_IP_LIMIT_PER_MINUTE.development;
}

/**
 * Applied to a signed-in request whose route carries no `@RateLimit` of its
 * own, so a route added without one is still bounded per user and per
 * organization.
 */
export const DEFAULT_AUTHENTICATED_RATE_LIMITS: readonly RateLimitOptions[] = [
  { limit: 600, scope: 'user', windowMs: ONE_MINUTE_MS },
  { limit: 3_000, scope: 'organization', windowMs: ONE_MINUTE_MS },
];
