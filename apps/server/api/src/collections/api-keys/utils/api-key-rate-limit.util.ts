/** Per-minute budgets of an API key that its plan's limit does not cover. */
export const FIXED_RATE_LIMITS = {
  // Desktop runs up to 8 local turns, each with a batch a second and a renewal
  // every 10 seconds: 528.
  'local-turn': 600,
  // Signed whoami requests reserve one identity check per startup message (6)
  // and ordinary request (1) at 60/minute.
  'mcp-identity': 420,
} as const;

/**
 * Result of a rate-limit check. `limit` is `null` when the caller has no
 * platform-enforced ceiling (Enterprise custom / non-cloud unlimited).
 * `retryAfterSeconds` is only meaningful when `allowed` is `false`.
 */
export interface ApiKeyRateLimitResult {
  allowed: boolean;
  limit: number | null;
  retryAfterSeconds: number;
}
