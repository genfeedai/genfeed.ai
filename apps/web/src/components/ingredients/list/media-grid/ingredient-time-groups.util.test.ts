import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { createIngredientFixture } from '@genfeedai/helpers/testing/entity-fixtures';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getIsChronologicalDescending,
  groupIngredientsByTime,
} from './ingredient-time-groups.util';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Local noon, so a minute or a day earlier never lands on another bucket. */
const NOW = new Date(2026, 9, 14, 12);

function createIngredient(id: string, createdAt: Date): IIngredient {
  return createIngredientFixture({ createdAt: createdAt.toISOString(), id });
}

describe('groupIngredientsByTime', () => {
  beforeEach(() => {
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('buckets a newest-first list into Today and Yesterday', () => {
    const groups = groupIngredientsByTime([
      createIngredient('a', NOW),
      createIngredient('b', new Date(NOW.getTime() - DAY_MS)),
    ]);

    expect(groups?.map((group) => group.label)).toEqual(['Today', 'Yesterday']);
    expect(groups?.[0].items).toHaveLength(1);
  });

  it('keeps same-bucket assets together in one group', () => {
    const groups = groupIngredientsByTime([
      createIngredient('a', NOW),
      createIngredient('b', new Date(NOW.getTime() - 60_000)),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups?.[0].items).toHaveLength(2);
  });

  it('labels older assets by month and year', () => {
    const groups = groupIngredientsByTime([
      createIngredient('a', new Date('2024-03-14T10:00:00.000Z')),
    ]);

    expect(groups?.[0].label).toBe('March 2024');
  });

  it('suppresses grouping when the list is not sorted newest-first', () => {
    expect(
      groupIngredientsByTime([
        createIngredient('a', new Date(NOW.getTime() - DAY_MS)),
        createIngredient('b', NOW),
      ]),
    ).toBeNull();
  });

  it('suppresses grouping when an asset has no creation timestamp', () => {
    expect(getIsChronologicalDescending([{ id: 'a' } as IIngredient])).toBe(
      false,
    );
  });

  it('treats an empty list as chronological', () => {
    expect(groupIngredientsByTime([])).toEqual([]);
  });
});
