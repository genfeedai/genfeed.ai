const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** 1970-01-01 was a Thursday; this is the first Monday after it. */
const FIRST_MONDAY_MS = 4 * DAY_MS;

export interface AdminRecapWindows {
  /** The week before `weekStart`, for the comparison. */
  previousStart: Date;
  weekEnd: Date;
  weekStart: Date;
}

/** The most recent complete Monday-to-Monday UTC week as of `reference`. */
export function completedUtcWeek(reference: Date): AdminRecapWindows {
  const sinceFirstMonday = reference.getTime() - FIRST_MONDAY_MS;
  const currentMonday =
    FIRST_MONDAY_MS + Math.floor(sinceFirstMonday / WEEK_MS) * WEEK_MS;
  return {
    previousStart: new Date(currentMonday - 2 * WEEK_MS),
    weekEnd: new Date(currentMonday),
    weekStart: new Date(currentMonday - WEEK_MS),
  };
}
