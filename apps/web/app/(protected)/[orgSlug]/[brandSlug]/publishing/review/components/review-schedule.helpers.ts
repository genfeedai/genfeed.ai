import type { ITurboRunItem } from '@genfeedai/contracts/interfaces';
import {
  formatDateInTimezone,
  getBrowserTimezone,
} from '@helpers/formatting/timezone/timezone.helper';
import { isReadyToReview } from './review-state';

const HALF_YEAR_MS = 183 * 24 * 60 * 60 * 1000;

/** A moment by the reviewer's own clock; the year only when it is far off. */
export function formatReviewDate(date: string): string {
  const isNear = Math.abs(Date.parse(date) - Date.now()) < HALF_YEAR_MS;
  return formatDateInTimezone(
    date,
    getBrowserTimezone(),
    isNear ? 'short' : 'full',
  );
}

export function isPastDate(date: string | null | undefined): boolean {
  return Boolean(date) && Date.parse(date ?? '') <= Date.now();
}

/** A waiting draft whose planned time has passed: it needs a new one. */
export function isLateDraft(
  item: ITurboRunItem,
  plannedDate = item.postScheduledDate ?? item.scheduledDate,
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
