import { filmReviewUntil } from '@api/events/event-film-review-window';
import { describe, expect, it } from 'vitest';

const at = (iso: string) => new Date(iso);
const window = (paidAt: string, readyAt = paidAt) =>
  filmReviewUntil('christmas', at(paidAt), at(readyAt)).toISOString();

describe('filmReviewUntil', () => {
  it('gives orders paid before 23 December 22:00 CET twelve hours', () => {
    expect(window('2026-12-01T10:00:00.000Z')).toBe('2026-12-01T22:00:00.000Z');
    expect(window('2026-12-23T20:59:59.999Z')).toBe('2026-12-24T08:59:59.999Z');
  });

  it('gives late orders two hours', () => {
    expect(window('2026-12-23T21:00:00.000Z')).toBe('2026-12-23T23:00:00.000Z');
    expect(window('2026-12-24T07:00:00.000Z')).toBe('2026-12-24T09:00:00.000Z');
  });

  it('approves a late order no later than 24 December 12:00 CET', () => {
    expect(window('2026-12-24T08:59:00.000Z', '2026-12-24T10:00:00.000Z')).toBe(
      '2026-12-24T11:00:00.000Z',
    );
  });

  it('approves at once when the story is ready after that time', () => {
    expect(window('2026-12-24T08:00:00.000Z', '2026-12-24T12:00:00.000Z')).toBe(
      '2026-12-24T12:00:00.000Z',
    );
  });

  it('keeps two hours for orders paid after the Christmas Eve cutoff', () => {
    expect(window('2026-12-24T10:00:00.000Z')).toBe('2026-12-24T12:00:00.000Z');
  });
});
