import type { ITurboRunItem } from '@genfeedai/contracts/interfaces';
import { isReadyToReview } from './review-state';

export function isPastDate(date: string | null | undefined): boolean {
  return Boolean(date) && Date.parse(date ?? '') <= Date.now();
}

/** A waiting draft whose planned time has passed: it needs a new one. */
export function isLateDraft(
  item: ITurboRunItem,
  plannedDate = item.scheduledDate,
): boolean {
  return isReadyToReview(item) && isPastDate(plannedDate);
}

/** The next time the clock shows the planned hour, as a first suggestion. */
export function getNextSameTime(plannedDate: string): Date {
  const next = new Date(plannedDate);
  const now = new Date();
  next.setFullYear(now.getFullYear(), now.getMonth(), now.getDate());
  if (next <= now) next.setDate(next.getDate() + 1);
  return next;
}
