import { describe, expect, it } from 'vitest';
import { getRailSlotCount, getRailVisibleCount } from './app-rail.fit';

describe('getRailSlotCount', () => {
  it('counts 32px items with a 4px gap', () => {
    expect(getRailSlotCount(32)).toBe(1);
    expect(getRailSlotCount(67)).toBe(1);
    expect(getRailSlotCount(68)).toBe(2);
    expect(getRailSlotCount(356)).toBe(10);
  });

  it('is zero below one item', () => {
    expect(getRailSlotCount(0)).toBe(0);
    expect(getRailSlotCount(-40)).toBe(0);
  });
});

describe('getRailVisibleCount', () => {
  it('shows every app until the height is measured', () => {
    expect(
      getRailVisibleCount({
        availableHeight: null,
        hasMoreItems: false,
        total: 14,
      }),
    ).toBe(14);
    expect(
      getRailVisibleCount({
        availableHeight: 0,
        hasMoreItems: false,
        total: 14,
      }),
    ).toBe(14);
  });

  it('shows every app when they all fit', () => {
    expect(
      getRailVisibleCount({
        availableHeight: 14 * 36 - 4,
        hasMoreItems: false,
        total: 14,
      }),
    ).toBe(14);
  });

  it('gives the last slot to More when the apps do not fit', () => {
    // Ten slots: nine apps and the More button.
    expect(
      getRailVisibleCount({
        availableHeight: 356,
        hasMoreItems: false,
        total: 14,
      }),
    ).toBe(9);
  });

  it('keeps a slot for More when apps already wait in it', () => {
    expect(
      getRailVisibleCount({
        availableHeight: 14 * 36 - 4,
        hasMoreItems: true,
        total: 14,
      }),
    ).toBe(13);
  });

  it('never shows more apps than there are, and never fewer than none', () => {
    expect(
      getRailVisibleCount({
        availableHeight: 2000,
        hasMoreItems: true,
        total: 3,
      }),
    ).toBe(3);
    expect(
      getRailVisibleCount({
        availableHeight: 20,
        hasMoreItems: false,
        total: 3,
      }),
    ).toBe(0);
  });
});
