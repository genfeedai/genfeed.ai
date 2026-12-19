import { AgentRunFrequency } from '@genfeedai/contracts';
import { CronExpressionParser } from 'cron-parser';

interface OccurrenceWindow {
  /** Inclusive. */
  from: Date;
  /** Exclusive. */
  to: Date;
  /** Stops here, so a per-minute schedule cannot flood the caller. */
  limit: number;
}

const MINUTE_IN_MS = 60_000;

/** How long an agent waits between two runs; an unset frequency is daily. */
export function getAgentRunIntervalMinutes(
  frequency: AgentRunFrequency | undefined,
): number {
  switch (frequency) {
    case AgentRunFrequency.EVERY_6_HOURS:
      return 6 * 60;
    case AgentRunFrequency.TWICE_DAILY:
      return 12 * 60;
    default:
      return 24 * 60;
  }
}

/**
 * When a cron schedule fires inside the window. BullMQ plans its job
 * schedulers with this same parser and version, so a projected time is the
 * time the job will really start, clock changes included. An expression or
 * timezone the scheduler would refuse never fires.
 */
export function projectCronOccurrences(
  cron: string,
  timezone: string,
  { from, limit, to }: OccurrenceWindow,
): Date[] {
  const occurrences: Date[] = [];
  try {
    const interval = CronExpressionParser.parse(cron, {
      // `next()` is strictly after the current date; the window includes `from`.
      currentDate: new Date(from.getTime() - 1),
      tz: timezone,
    });
    while (occurrences.length < limit) {
      const occurrence = interval.next().toDate();
      if (occurrence >= to) {
        break;
      }
      occurrences.push(occurrence);
    }
  } catch {
    // Unparsable, or no further run exists: what was found so far stands.
  }
  return occurrences;
}

/**
 * When an agent is expected to run inside the window: its stored next run, then
 * one interval after another. Each real run re-plans from the moment it ends,
 * so later times are an estimate.
 */
export function projectIntervalOccurrences(
  nextRunAt: Date,
  intervalMinutes: number,
  { from, limit, to }: OccurrenceWindow,
): Date[] {
  const step = intervalMinutes * MINUTE_IN_MS;
  const start = nextRunAt.getTime();
  if (Number.isNaN(start) || !(step > 0)) {
    return [];
  }
  const skipped = Math.max(0, Math.ceil((from.getTime() - start) / step));
  const occurrences: Date[] = [];
  for (
    let time = start + skipped * step;
    time < to.getTime() && occurrences.length < limit;
    time += step
  ) {
    occurrences.push(new Date(time));
  }
  return occurrences;
}
