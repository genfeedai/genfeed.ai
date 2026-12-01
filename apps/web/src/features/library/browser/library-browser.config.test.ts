import { IngredientCategory } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import {
  LIBRARY_SORT_OPTIONS,
  LIBRARY_TYPE_CHIPS,
  LIBRARY_TYPE_PRESETS,
} from './library-browser.config';

describe('LIBRARY_TYPE_CHIPS', () => {
  it('never lists the same category twice', () => {
    const all = LIBRARY_TYPE_CHIPS.flatMap((chip) => [...chip.categories]);

    expect(all).toEqual(Array.from(new Set(all)));
  });

  it('only names real ingredient categories', () => {
    const known = new Set<string>(Object.values(IngredientCategory));

    for (const chip of LIBRARY_TYPE_CHIPS) {
      for (const category of chip.categories) {
        expect(known.has(category)).toBe(true);
      }
    }
  });

  it('keeps filter labels singular so they match table pills', () => {
    expect(LIBRARY_TYPE_CHIPS.map((chip) => chip.label)).toEqual([
      'Image',
      'Video',
      'GIF',
      'Avatar',
      'Audio',
      'Voice',
      'Text',
      '3D model',
    ]);
  });
});

describe('LIBRARY_TYPE_PRESETS', () => {
  it.each([
    ['audio', 'Music'],
    ['avatar', 'Avatars'],
    ['gif', 'GIFs'],
    ['image', 'Images'],
    ['video', 'Videos'],
  ] as const)('names ?type=%s like the chip with that id', (key, label) => {
    const chip = LIBRARY_TYPE_CHIPS.find((entry) => entry.id === key);

    // A preset that spans half a chip would render its own chip as inactive
    // the moment the page loads.
    expect(LIBRARY_TYPE_PRESETS[key]).toEqual({
      categories: chip?.categories,
      label,
    });
  });
});

describe('LIBRARY_SORT_OPTIONS', () => {
  it('uses the API `field: direction` contract', () => {
    for (const option of LIBRARY_SORT_OPTIONS) {
      expect(option.value).toMatch(/^[a-zA-Z]+: (-1|1)$/);
    }
  });
});
