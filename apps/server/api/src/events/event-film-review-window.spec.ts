import { filmReviewUntil } from '@api/events/event-film-review-window';
import { describe, expect, it } from 'vitest';

const at = (iso: string) => new Date(iso);
const window = (paidAt: string, readyAt = paidAt) =>
  filmReviewUntil(at(paidAt), at(readyAt)).toISOString();

describe('filmReviewUntil', () => {
  it('gives orders paid before 23 December 00:00 CET twelve hours', () => {
    expect(window('2026-12-01T10:00:00.000Z')).toBe('2026-12-01T22:00:00.000Z');
    expect(window('2026-12-22T22:59:59.999Z')).toBe('2026-12-23T10:59:59.999Z');
  });

  it('gives late orders six hours', () => {
    expect(window('2026-12-22T23:00:00.000Z')).toBe('2026-12-23T05:00:00.000Z');
    expect(window('2026-12-23T09:00:00.000Z')).toBe('2026-12-23T15:00:00.000Z');
  });

  it('approves a late order no later than 23 December 18:00 CET', () => {
    expect(window('2026-12-23T10:59:00.000Z', '2026-12-23T12:00:00.000Z')).toBe(
      '2026-12-23T17:00:00.000Z',
    );
  });

  it('approves at once when the story is ready after that time', () => {
    expect(window('2026-12-23T10:00:00.000Z', '2026-12-23T18:00:00.000Z')).toBe(
      '2026-12-23T18:00:00.000Z',
    );
  });

  it('keeps six hours for orders paid after the Christmas Eve cutoff', () => {
    expect(window('2026-12-24T09:00:00.000Z')).toBe('2026-12-24T15:00:00.000Z');
  });
});
