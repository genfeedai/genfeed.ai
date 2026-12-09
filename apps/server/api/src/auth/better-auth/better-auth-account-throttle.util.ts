import { createHash } from 'node:crypto';
import { traced } from '@libs/tracing/traced';
import { APIError } from 'better-auth';
import type { IBetterAuthRateLimitStore } from './better-auth.types';

/** Email sign-in attempts one account takes from every address together. */
export const ACCOUNT_SIGN_IN_MAX_ATTEMPTS = 10;
const ACCOUNT_SIGN_IN_WINDOW_SECONDS = 10 * 60;

/**
 * Better Auth's own sign-in limit is per client address, so guesses spread over
 * many addresses were never counted against the account they target. This adds
 * a second counter keyed by the mailbox. It fails open like the address limit:
 * an unavailable counter costs the throttle, never the sign-in.
 */
export const assertAccountSignInAllowed = traced(
  'assertAccountSignInAllowed',
  async (store: IBetterAuthRateLimitStore, email: unknown): Promise<void> => {
    if (typeof email !== 'string' || email.trim().length === 0) {
      return;
    }

    const identity = `signin-account:${createHash('sha256')
      .update(email.trim().toLowerCase())
      .digest('hex')}`;

    // One counter per window, so attempts spread thinly over a long time are
    // not added together (the shared counter only resets after a quiet window).
    const now = Date.now();
    const windowMs = ACCOUNT_SIGN_IN_WINDOW_SECONDS * 1_000;
    const bucket = Math.floor(now / windowMs);

    let decision: Awaited<ReturnType<IBetterAuthRateLimitStore['consume']>>;
    try {
      decision = await store.consume(`ba:ratelimit:${identity}:${bucket}`, {
        identity,
        max: ACCOUNT_SIGN_IN_MAX_ATTEMPTS,
        now,
        ttlSeconds: ACCOUNT_SIGN_IN_WINDOW_SECONDS * 2,
        windowMs,
      });
    } catch {
      return;
    }

    if (decision && !decision.allowed) {
      throw APIError.from('TOO_MANY_REQUESTS', {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many sign-in attempts. Try again later.',
      });
    }
  },
);
