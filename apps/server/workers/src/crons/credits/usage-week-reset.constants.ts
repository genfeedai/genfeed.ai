/**
 * New usage weeks of the subscriptions on a weekly limit. The limit shows a
 * reset time, so the sweep runs often enough to land within minutes of it.
 */
const USAGE_WEEK_RESET_INTERVAL_MINUTES = 5;
export const USAGE_WEEK_RESET_SCHEDULE = '*/5 * * * *';

/** Held for less than one interval so a crashed sweep never skips two ticks. */
export const USAGE_WEEK_RESET_LOCK_KEY = 'usage-week-reset:sweep';
export const USAGE_WEEK_RESET_LOCK_TTL_SECONDS =
  USAGE_WEEK_RESET_INTERVAL_MINUTES * 60 - 60;

/** Subscriptions read per page while discovering weeks that are over. */
export const USAGE_WEEK_RESET_PAGE_SIZE = 100;
