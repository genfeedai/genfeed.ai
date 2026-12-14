import type { Platform } from '@genfeedai/contracts';

/**
 * Emitted, not awaited, each time a collection finds a recent breakout on a post the
 * member can open (#13088). It repeats on every collection inside the offer window, so
 * a listener must be idempotent; a repeat is also how work that was not ready on the
 * first collection, such as a video still being copied, gets a second chance.
 */
export const BREAKOUT_WINNER_DETECTED_EVENT = 'breakout.winner.detected';

/** Exactly one of `postId` (published from Genfeed) or `sourcePostId` (native) is set. */
export interface BreakoutWinnerDetectedEvent {
  brandId: string;
  offer?: { id: string; value: string; currentValue?: string | null };
  organizationId: string;
  platform: Platform;
  postId: string | null;
  responseId: string;
  sourcePostId: string | null;
  userId: string;
}
