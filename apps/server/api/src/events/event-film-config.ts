import {
  EVENT_PAGES,
  type EventFilmConfig,
  isEventSlug,
} from '@genfeedai/contracts/constants';

/** What the order's event sells, and when its films must be paid to arrive in time. */
export function filmConfig(slug: string): EventFilmConfig {
  if (!isEventSlug(slug)) throw new Error('Unknown film event');
  return EVENT_PAGES[slug].film;
}

/** Infinity when the event never promises an arrival date, so no order is ever late. */
export function filmCutoff(slug: string): number {
  const { cutoff } = filmConfig(slug);
  return cutoff ? Date.parse(cutoff) : Number.POSITIVE_INFINITY;
}
