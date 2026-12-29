// The weekly credit window resets at a fixed UTC boundary so it does not move
// with the host timezone. The daily one follows each strategy's own timezone.
export function getNextWeeklyReset(now: Date = new Date()): Date {
  const next = new Date(now);
  const dayOfWeek = next.getUTCDay();
  const daysUntilMonday = dayOfWeek === 0 ? 1 : 8 - dayOfWeek;
  next.setUTCDate(next.getUTCDate() + daysUntilMonday);
  next.setUTCHours(0, 0, 0, 0);
  return next;
}
