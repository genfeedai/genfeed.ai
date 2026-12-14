import { CHRISTMAS_FILM } from '@genfeedai/contracts/constants';

const HOUR = 3600_000;
const WINDOW = 12 * HOUR;
const LATE_WINDOW = 2 * HOUR;
const cutoff = Date.parse(CHRISTMAS_FILM.cutoff);
/** From this payment time on, a 12 hour window no longer fits before Christmas Eve. */
const lateFrom = cutoff - WINDOW;
/** Latest automatic approval that still delivers the film within a few hours, on 24 December. */
const approveBy = cutoff + LATE_WINDOW;

/** When a paid story that is ready for review at `now` is approved automatically. */
export function filmReviewUntil(paidAt: Date, now: Date): Date {
  const ready = now.getTime();
  if (paidAt.getTime() < lateFrom) return new Date(ready + WINDOW);
  const end = ready + LATE_WINDOW;
  // Orders paid after the cutoff carry no Christmas Eve promise, so they keep their window.
  if (paidAt.getTime() > cutoff) return new Date(end);
  return new Date(Math.min(end, Math.max(ready, approveBy)));
}
