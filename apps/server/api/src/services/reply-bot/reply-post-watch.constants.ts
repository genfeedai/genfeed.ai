/**
 * Delayed watch schedule for one owned post (minutes after publish).
 * Last attempt at 24h; no long-lived worker.
 */
export const REPLY_POST_WATCH_DELAYS_MINUTES = [
  2, 10, 30, 120, 360, 720, 1440,
] as const;

export const REPLY_POST_WATCH_MAX_ATTEMPTS =
  REPLY_POST_WATCH_DELAYS_MINUTES.length;

/** How long X reads pause for a brand after X answers that credits are gone. */
export const REPLY_POST_WATCH_BACKOFF_FALLBACK_MS = 60 * 60 * 1000;
export const REPLY_POST_WATCH_BACKOFF_MAX_MS = 6 * 60 * 60 * 1000;

export const replyPostWatchBackoffKey = (
  organizationId: string,
  brandId: string,
): string => `reply-post-watch:x-backoff:${organizationId}:${brandId}`;
