import type { EvenMasonryItem } from '@genfeedai/contracts/interfaces/components/masonry-grid.interface';
import { describe, expect, it } from 'vitest';
import { arrangeEvenMasonry, layoutEvenMasonry } from './even-masonry.util';

const GAP = 8;
const WIDE = [16 / 9, 2] as const;
const TALL = [4 / 5, 1] as const;
const STORY = [9 / 16, 1] as const;
const SQUARE = [1, 1] as const;

function wall(
  ...shapes: readonly (readonly [number, number])[]
): EvenMasonryItem[] {
  return shapes.map(([aspectRatio, span], index) => ({
    aspectRatio,
    id: `tile-${index}`,
    span,
  }));
}

const MIXES: Record<string, EvenMasonryItem[]> = {
  'eight mixed': wall(WIDE, TALL, STORY, WIDE, SQUARE, TALL, WIDE, STORY),
  'many mixed': wall(
    ...[WIDE, TALL, STORY, WIDE, SQUARE, TALL, WIDE, STORY],
    ...[SQUARE, TALL, WIDE, TALL],
  ),
  'one tile': wall(TALL),
  'only tall': wall(TALL, TALL, TALL, TALL, TALL, TALL, TALL),
  'only wide': wall(WIDE, WIDE, WIDE, WIDE, WIDE),
  'six samples': wall(TALL, WIDE, TALL, TALL, TALL, WIDE),
};

function layOut(items: EvenMasonryItem[], columnCount: number, width: number) {
  return layoutEvenMasonry(
    items,
    arrangeEvenMasonry(items, columnCount, GAP, 8),
    width,
    GAP,
  );
}

describe('even masonry', () => {
  for (const [name, items] of Object.entries(MIXES)) {
    for (const columnCount of [1, 2, 3, 4, 5]) {
      it(`leaves no hole with ${name} on ${columnCount} columns`, () => {
        const layout = layOut(items, columnCount, columnCount * 250);
        const { itemWidth, positions, totalHeight } = layout;

        // Every column is covered from the top line to the bottom line.
        for (let column = 0; column < layout.columnCount; column++) {
          const x = column * (itemWidth + GAP) + itemWidth / 2;
          const tiles = positions
            .filter((tile) => tile.x < x && x < tile.x + tile.width)
            .sort((a, b) => a.y - b.y);
          let y = 0;
          for (const tile of tiles) {
            expect(tile.y).toBeCloseTo(y, 3);
            y = tile.y + tile.height + GAP;
          }
          expect(y - GAP).toBeCloseTo(totalHeight, 3);
        }
      });
    }
  }

  it('changes only the last tile of a column, and only slightly', () => {
    const items = MIXES['many mixed'];
    const { positions, totalHeight } = layOut(items, 4, 1100);

    for (const { height, index, width, y } of positions) {
      const own = width / items[index].aspectRatio;
      if (y + height < totalHeight - 1) {
        expect(height).toBeCloseTo(own, 3);
      } else {
        expect(Math.abs(height - own) / own).toBeLessThan(0.15);
      }
    }
  });

  it('hardly grows a tile, which would cut the sides of its picture', () => {
    for (const items of Object.values(MIXES)) {
      for (const columnCount of [2, 3, 4, 5]) {
        const { positions } = layOut(items, columnCount, columnCount * 250);
        for (const { height, index, width } of positions) {
          expect(height * items[index].aspectRatio).toBeLessThan(width * 1.051);
        }
      }
    }
  });

  it('brings in spare tiles only where they close a hole', () => {
    const items = wall(TALL, TALL, TALL, TALL, TALL, TALL);
    const show = (columnCount: number) =>
      layoutEvenMasonry(
        items,
        arrangeEvenMasonry(items, columnCount, GAP, 5),
        1000,
        GAP,
      ).positions.length;

    expect(show(1)).toBe(5);
    expect(show(3)).toBe(6);
  });

  it('gives positions in reading order', () => {
    const { positions } = layOut(MIXES['many mixed'], 4, 1100);

    for (let i = 1; i < positions.length; i++) {
      const [before, after] = [positions[i - 1], positions[i]];
      const isBelow = Math.round(after.y) > Math.round(before.y);
      const isRight =
        Math.round(after.y) === Math.round(before.y) && after.x > before.x;
      expect(isBelow || isRight).toBe(true);
    }
  });
});
