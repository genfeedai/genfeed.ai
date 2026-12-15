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

export function filmCutoff(slug: string): number {
  return Date.parse(filmConfig(slug).cutoff);
}
