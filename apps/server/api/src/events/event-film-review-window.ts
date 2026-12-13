import { CHRISTMAS_FILM } from '@genfeedai/contracts/constants';

const HOUR = 3600_000;
const WINDOW = 12 * HOUR;
const LATE_WINDOW = 6 * HOUR;
const cutoff = Date.parse(CHRISTMAS_FILM.cutoff);
/** From this payment time on, a 12 hour window no longer fits before Christmas Eve. */
const lateFrom = cutoff - WINDOW;
/** Latest automatic approval that still delivers the film within 24 hours, on 24 December. */
const approveBy = cutoff + LATE_WINDOW;

/** When a paid story that is ready for review at `now` is approved automatically. */
export function filmReviewUntil(paidAt: Date, now: Date): Date {
  const ready = now.getTime();
  if (paidAt.getTime() < lateFrom) return new Date(ready + WINDOW);
  const end = ready + LATE_WINDOW;
  if (ready < approveBy) return new Date(Math.min(end, approveBy));
  // Orders paid after the cutoff carry no Christmas Eve promise, so they keep their window.
  return new Date(paidAt.getTime() > cutoff ? end : ready);
}
