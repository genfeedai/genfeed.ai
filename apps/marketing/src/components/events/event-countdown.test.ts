import { describe, expect, it } from 'vitest';
import {
  CHRISTMAS_EVENT,
  countdownParts,
  type DatedEvent,
  nearestOpenCutoff,
  resolveCountdown,
} from './event-countdown';

const at = (iso: string) => Date.parse(iso);
const HOUR = 3_600_000;

describe('resolveCountdown', () => {
  it('counts to the order cutoff while orders are open', () => {
    const state = resolveCountdown(CHRISTMAS_EVENT, at('2026-11-01T00:00:00Z'));
    expect(state.phase).toBe('open');
    expect(state.year).toBe(2026);
    expect(state.msLeft).toBe(
      at('2026-12-23T11:00:00Z') - at('2026-11-01T00:00:00Z'),
    );
  });

  it('turns to closing inside the last 14 days', () => {
    expect(
      resolveCountdown(CHRISTMAS_EVENT, at('2026-12-09T11:00:01Z')).phase,
    ).toBe('closing');
    expect(
      resolveCountdown(CHRISTMAS_EVENT, at('2026-12-09T11:00:00Z')).phase,
    ).toBe('open');
  });

  it('turns to last call inside the last 48 hours', () => {
    const state = resolveCountdown(CHRISTMAS_EVENT, at('2026-12-22T19:00:00Z'));
    expect(state.phase).toBe('lastCall');
    expect(state.msLeft).toBe(16 * HOUR);
  });

  it('counts to the day itself once the cutoff has passed', () => {
    const state = resolveCountdown(CHRISTMAS_EVENT, at('2026-12-23T11:00:00Z'));
    expect(state.phase).toBe('late');
    expect(state.msLeft).toBe(
      at('2026-12-25T00:00:00Z') - at('2026-12-23T11:00:00Z'),
    );
  });

  it('shows no timer on the day', () => {
    expect(
      resolveCountdown(CHRISTMAS_EVENT, at('2026-12-25T15:00:00Z')).phase,
    ).toBe('live');
  });

  it('counts to next year once the event is over', () => {
    const state = resolveCountdown(CHRISTMAS_EVENT, at('2026-12-27T09:00:00Z'));
    expect(state.phase).toBe('next');
    expect(state.year).toBe(2027);
    expect(state.msLeft).toBe(
      at('2027-12-25T00:00:00Z') - at('2026-12-27T09:00:00Z'),
    );
  });

  it('reuses the cutoff date and time in later years', () => {
    const state = resolveCountdown(CHRISTMAS_EVENT, at('2027-12-22T12:00:00Z'));
    expect(state.phase).toBe('lastCall');
    expect(state.msLeft).toBe(
      at('2027-12-23T11:00:00Z') - at('2027-12-22T12:00:00Z'),
    );
  });

  it('opens next year’s orders 60 days after the event', () => {
    expect(
      resolveCountdown(CHRISTMAS_EVENT, at('2027-02-23T00:00:00Z')).phase,
    ).toBe('next');
    expect(
      resolveCountdown(CHRISTMAS_EVENT, at('2027-02-24T00:00:00Z')).phase,
    ).toBe('open');
  });
});

describe('nearestOpenCutoff', () => {
  const valentines: DatedEvent = {
    cutoff: '2027-02-12T11:00:00Z',
    date: { day: 14, month: 2 },
    href: '/valentines',
    label: 'Valentine’s Day',
    slug: 'valentines',
  };

  it('is the Christmas cutoff in its last 30 days', () => {
    expect(nearestOpenCutoff(at('2026-12-14T10:00:00Z'))?.event.slug).toBe(
      'christmas',
    );
  });

  it('is nothing more than 30 days before a cutoff', () => {
    expect(nearestOpenCutoff(at('2026-11-20T00:00:00Z'))).toBeNull();
  });

  it('is nothing after the cutoff', () => {
    expect(nearestOpenCutoff(at('2026-12-23T12:00:00Z'))).toBeNull();
  });

  it('picks the soonest of several events', () => {
    expect(
      nearestOpenCutoff(at('2027-01-20T00:00:00Z'), undefined, [
        CHRISTMAS_EVENT,
        valentines,
      ])?.event.slug,
    ).toBe('valentines');
  });
});

describe('countdownParts', () => {
  it('splits milliseconds into days, hours, minutes and seconds', () => {
    expect(
      countdownParts(((2 * 24 + 3) * 3600 + 4 * 60 + 5) * 1000 + 999),
    ).toEqual({
      days: 2,
      hours: 3,
      minutes: 4,
      seconds: 5,
    });
    expect(countdownParts(-1)).toEqual({
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
    });
  });
});
