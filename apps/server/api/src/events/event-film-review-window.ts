import { filmCutoff } from '@api/events/event-film-config';

const HOUR = 3600_000;
const WINDOW = 12 * HOUR;
const LATE_WINDOW = 2 * HOUR;

/** When a paid story that is ready for review at `now` is approved automatically. */
export function filmReviewUntil(slug: string, paidAt: Date, now: Date): Date {
  const cutoff = filmCutoff(slug);
  const ready = now.getTime();
  // From 12 hours before the cutoff on, the long window no longer fits before the event.
  if (paidAt.getTime() < cutoff - WINDOW) return new Date(ready + WINDOW);
  const end = ready + LATE_WINDOW;
  // Orders paid after the cutoff carry no arrival promise, so they keep their window.
  if (paidAt.getTime() > cutoff) return new Date(end);
  // Latest automatic approval that still delivers the film within a few hours, on the day.
  const approveBy = cutoff + LATE_WINDOW;
  return new Date(Math.min(end, Math.max(ready, approveBy)));
}
