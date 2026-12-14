import { CHRISTMAS_FILM, EVENT_PAGES } from '@genfeedai/contracts/constants';

const DAY_MS = 86_400_000;
/** Inside this window before the cutoff the timer turns orange. */
const CLOSING_MS = 14 * DAY_MS;
/** Inside this window before the cutoff the timer turns red and shows seconds. */
const LAST_CALL_MS = 48 * 3_600_000;
/** After an event ends, it counts to next year's for this long. */
const NEXT_EDITION_MS = 60 * DAY_MS;

/**
 * An event that comes back on the same date each year. `cutoff` is one
 * ISO instant; only its month, day and UTC time are reused each year.
 */
export interface DatedEvent {
  cutoff: string;
  date: { day: number; month: number };
  href: string;
  label: string;
  slug: string;
}

export const CHRISTMAS_EVENT: DatedEvent = {
  cutoff: CHRISTMAS_FILM.cutoff,
  date: { day: 25, month: 12 },
  href: '/christmas',
  label: EVENT_PAGES.christmas.label,
  slug: EVENT_PAGES.christmas.slug,
};

/** Every event with a date. Each landing page counts to the soonest. */
export const DATED_EVENTS: readonly DatedEvent[] = [CHRISTMAS_EVENT];

/**
 * open, closing, lastCall: counting to the order cutoff.
 * late: the cutoff passed; counting to the day itself.
 * next: the event ended; counting to next year's.
 * live: the day itself; no timer.
 */
export type CountdownPhase =
  | 'closing'
  | 'lastCall'
  | 'late'
  | 'live'
  | 'next'
  | 'open';

export interface CountdownState {
  event: DatedEvent;
  msLeft: number;
  phase: CountdownPhase;
  /** The year of the edition counted to. */
  year: number;
}

function eventStart(event: DatedEvent, year: number): number {
  return Date.UTC(year, event.date.month - 1, event.date.day);
}

function cutoffFor(event: DatedEvent, year: number): number {
  const base = new Date(event.cutoff);
  return Date.UTC(
    year,
    base.getUTCMonth(),
    base.getUTCDate(),
    base.getUTCHours(),
    base.getUTCMinutes(),
  );
}

export function resolveCountdown(
  event: DatedEvent,
  now: number,
): CountdownState {
  const thisYear = new Date(now).getUTCFullYear();
  for (const year of [thisYear, thisYear + 1]) {
    const start = eventStart(event, year);
    if (now >= start + DAY_MS) continue;

    const state = (phase: CountdownPhase, target: number): CountdownState => ({
      event,
      msLeft: Math.max(0, target - now),
      phase,
      year,
    });
    if (now >= start) return state('live', start);
    if (now - (eventStart(event, year - 1) + DAY_MS) < NEXT_EDITION_MS) {
      return state('next', start);
    }
    const cutoff = cutoffFor(event, year);
    if (now >= cutoff) return state('late', start);
    const left = cutoff - now;
    if (left < LAST_CALL_MS) return state('lastCall', cutoff);
    if (left < CLOSING_MS) return state('closing', cutoff);
    return state('open', cutoff);
  }
  throw new Error('An annual event always falls within two years');
}

const ORDERING: ReadonlySet<CountdownPhase> = new Set([
  'closing',
  'lastCall',
  'open',
]);

/** The soonest order cutoff within `withinMs`, for the other landing pages. */
export function nearestOpenCutoff(
  now: number,
  withinMs = 30 * DAY_MS,
  events: readonly DatedEvent[] = DATED_EVENTS,
): CountdownState | null {
  return (
    events
      .map((event) => resolveCountdown(event, now))
      .filter((state) => ORDERING.has(state.phase) && state.msLeft <= withinMs)
      .sort((a, b) => a.msLeft - b.msLeft)[0] ?? null
  );
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

export function countdownParts(ms: number): CountdownParts {
  const total = Math.max(0, Math.floor(ms / 1000));
  return {
    days: Math.floor(total / 86_400),
    hours: Math.floor(total / 3600) % 24,
    minutes: Math.floor(total / 60) % 60,
    seconds: total % 60,
  };
}
