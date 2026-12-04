import { afterEach, describe, expect, it } from 'vitest';
import { writeCalendarPostId } from './calendar-selection-url';

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('writeCalendarPostId', () => {
  it('writes the open post and removes it again, keeping other parameters', () => {
    window.history.replaceState(null, '', '/calendar?brand=b1#top');

    writeCalendarPostId('rel-1');
    expect(window.location.search).toBe('?brand=b1&post=rel-1');
    expect(window.location.hash).toBe('#top');

    writeCalendarPostId(null);
    expect(window.location.search).toBe('?brand=b1');
  });

  it('adds no history entry', () => {
    const before = window.history.length;

    writeCalendarPostId('rel-1');

    expect(window.history.length).toBe(before);
  });
});
