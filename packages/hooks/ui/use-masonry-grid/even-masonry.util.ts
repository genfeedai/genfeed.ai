import type {
  EvenMasonryArrangement,
  EvenMasonryItem,
} from '@genfeedai/contracts/interfaces/components/masonry-grid.interface';
import {
  clampMasonrySpan,
  getSpannedWidth,
  type PackedMasonryLayout,
  type PositionedMasonryItem,
} from './masonry-windowing.util';

/**
 * A short, fixed wall whose columns all end on one line.
 *
 * Two-column tiles stand at the top of a pair of columns, where nothing can
 * leave a hole above them, and single tiles run down below. The last tile of
 * each column then takes up what is left at the bottom.
 */

const EXTRA_ITEM_COST = 0.004;
const FEWER_COLUMNS_COST = 0.25;
const NARROWED_ITEM_COST = 0.08;
/** Beyond this share a crop is seen, and it costs more. */
const SLIGHT_CROP = 0.12;
const VISIBLE_CROP_WEIGHT = 3;
/** An empty or half-covered column: worse than any crop. */
const BROKEN_COLUMN_COST = 100;
const MAX_SEARCH_ROUNDS = 40;
/** Arranged at one width, so resizing a panel never reshuffles its tiles. */
const REFERENCE_ITEM_WIDTH = 280;
const MIN_TILE_HEIGHT = 1;
/**
 * A taller tile loses the sides of its picture, where words get cut. A shorter
 * one loses its bottom, which the title covers. So tiles hardly grow.
 */
const MAX_GROWTH = 0.05;

interface ColumnEnd {
  bottom: number;
  height: number;
}

interface ArrangeParams {
  columnCount: number;
  gap: number;
  items: readonly EvenMasonryItem[];
  /** Two-column tiles shown one column wide, counted from the last. */
  narrowedCount: number;
  /** Pairs of columns that start with a two-column tile. */
  pairCount: number;
}

function getTileHeight(
  { aspectRatio }: EvenMasonryItem,
  itemWidth: number,
  gap: number,
  span: number,
): number {
  return getSpannedWidth(itemWidth, gap, span) / aspectRatio;
}

/** The bottom line that asks the least of the last tiles, mostly shortening. */
function resolveBottom(ends: readonly ColumnEnd[]): number {
  let weighted = 0;
  let weights = 0;
  let highest = Number.POSITIVE_INFINITY;
  for (const { bottom, height } of ends) {
    weighted += bottom / height ** 2;
    weights += 1 / height ** 2;
    highest = Math.min(highest, bottom + height * MAX_GROWTH);
  }
  return weights > 0 ? Math.min(weighted / weights, highest) : 0;
}

function getCropCost(crop: number): number {
  return crop + Math.max(0, crop - SLIGHT_CROP) * VISIBLE_CROP_WEIGHT;
}

function indexOfLowest(values: readonly number[]): number {
  return values.indexOf(Math.min(...values));
}

/** Deals the tallest first, each to the column that is shortest by then. */
function deal(
  indices: readonly number[],
  heightOf: (index: number) => number,
  tops: readonly number[],
  gap: number,
): number[][] {
  const bottoms = [...tops];
  const dealt = tops.map<number[]>(() => []);
  for (const index of indices.toSorted((a, b) => heightOf(b) - heightOf(a))) {
    const column = indexOfLowest(bottoms);
    dealt[column].push(index);
    bottoms[column] += heightOf(index) + gap;
  }
  return dealt;
}

function arrange({
  columnCount,
  gap,
  items,
  narrowedCount,
  pairCount,
}: ArrangeParams): EvenMasonryArrangement {
  const allWide = items.flatMap(({ span }, index) =>
    clampMasonrySpan(span, columnCount) > 1 ? [index] : [],
  );
  const wide = allWide.slice(0, allWide.length - narrowedCount);
  const isWide = new Set(wide);
  const heights = items.map((item, index) =>
    getTileHeight(item, REFERENCE_ITEM_WIDTH, gap, isWide.has(index) ? 2 : 1),
  );
  const heightOf = (index: number) => heights[index];
  const wideByPair = deal(
    wide,
    heightOf,
    new Array<number>(pairCount).fill(0),
    gap,
  ).map((pair) => pair.toSorted((a, b) => a - b));
  const wideByColumn = Array.from(
    { length: columnCount },
    (_, column) => wideByPair[Math.floor(column / 2)] ?? [],
  );
  const tops = wideByColumn.map((column) =>
    column.reduce((sum, index) => sum + heights[index] + gap, 0),
  );
  const singles = deal(
    items.flatMap((_, index) => (isWide.has(index) ? [] : [index])),
    heightOf,
    tops,
    gap,
  );

  const measure = () => {
    const ends: ColumnEnd[] = [];
    let broken = 0;
    for (let column = 0; column < columnCount; column++) {
      const own = singles[column];
      if (own.length > 0) {
        ends.push({
          bottom:
            own.reduce((sum, index) => sum + heights[index] + gap, 0) +
            tops[column] -
            gap,
          height: heights[Math.max(...own)],
        });
        continue;
      }
      const lastWide = wideByColumn[column].at(-1);
      const isPairOpen = singles[column % 2 ? column - 1 : column + 1];
      if (lastWide === undefined || isPairOpen?.length > 0) {
        broken += 1;
      } else if (column % 2 === 0) {
        ends.push({ bottom: tops[column] - gap, height: heights[lastWide] });
      }
    }
    const bottom = resolveBottom(ends);
    const crops = ends.map((end) => Math.abs(bottom - end.bottom) / end.height);
    return {
      crop: Math.max(0, ...crops) + broken * BROKEN_COLUMN_COST,
      spread:
        crops.reduce((sum, crop) => sum + crop ** 2, 0) +
        broken * BROKEN_COLUMN_COST,
    };
  };

  // Moves or swaps single tiles for as long as that evens the columns.
  let best = measure();
  for (let round = 0; round < MAX_SEARCH_ROUNDS; round++) {
    let next: { apply: () => void; measured: typeof best } | null = null;
    const attempt = (apply: () => void, undo: () => void) => {
      apply();
      const measured = measure();
      undo();
      if (measured.spread < (next?.measured ?? best).spread - 1e-9) {
        next = { apply, measured };
      }
    };
    for (let from = 0; from < columnCount; from++) {
      for (let to = 0; to < columnCount; to++) {
        if (from === to) {
          continue;
        }
        for (let slot = 0; slot < singles[from].length; slot++) {
          attempt(
            () => singles[to].push(...singles[from].splice(slot, 1)),
            () => singles[from].splice(slot, 0, singles[to].pop() as number),
          );
          for (
            let other = 0;
            from < to && other < singles[to].length;
            other++
          ) {
            const swap = () => {
              const held = singles[from][slot];
              singles[from][slot] = singles[to][other];
              singles[to][other] = held;
            };
            attempt(swap, swap);
          }
        }
      }
    }
    const chosen = next as { apply: () => void; measured: typeof best } | null;
    if (!chosen) {
      break;
    }
    chosen.apply();
    best = chosen.measured;
  }

  return {
    columns: wideByColumn.map((column, index) => [
      ...column,
      ...singles[index].toSorted((a, b) => a - b),
    ]),
    crop: best.crop,
  };
}

/**
 * Chooses how many items to show, and where, so that the columns end as evenly
 * as possible. At least `minItems` are shown (all of them when there are
 * fewer); the ones after that only come in where they close a hole.
 */
export function arrangeEvenMasonry(
  items: readonly EvenMasonryItem[],
  maxColumnCount: number,
  gap: number,
  minItems: number,
): EvenMasonryArrangement {
  let best: EvenMasonryArrangement = { columns: [], crop: 0 };
  let bestCost = Number.POSITIVE_INFINITY;
  const fewest = Math.max(1, Math.min(minItems, items.length));

  for (let count = fewest; count <= items.length; count++) {
    const shown = items.slice(0, count);
    for (let columnCount = maxColumnCount; columnCount >= 1; columnCount--) {
      const wideCount = shown.filter(
        ({ span }) => clampMasonrySpan(span, columnCount) > 1,
      ).length;
      for (let narrowed = 0; narrowed <= wideCount; narrowed++) {
        const fixedCost =
          (count - fewest) * EXTRA_ITEM_COST +
          (maxColumnCount - columnCount) * FEWER_COLUMNS_COST +
          narrowed * NARROWED_ITEM_COST;
        if (fixedCost >= bestCost) {
          break;
        }
        const wideShown = wideCount - narrowed;
        const mostPairs = Math.min(wideShown, Math.floor(columnCount / 2));
        for (
          let pairCount = Math.min(1, wideShown);
          pairCount <= mostPairs;
          pairCount++
        ) {
          const candidate = arrange({
            columnCount,
            gap,
            items: shown,
            narrowedCount: narrowed,
            pairCount,
          });
          const cost = getCropCost(candidate.crop) + fixedCost;
          if (cost < bestCost) {
            best = candidate;
            bestCost = cost;
          }
        }
      }
    }
  }
  return best;
}

/**
 * Lays an arrangement out at a real width. Positions come in reading order, so
 * the keyboard follows the eye.
 */
export function layoutEvenMasonry(
  items: readonly EvenMasonryItem[],
  { columns }: EvenMasonryArrangement,
  containerWidth: number,
  gap: number,
): PackedMasonryLayout {
  const columnCount = Math.max(1, columns.length);
  const itemWidth = (containerWidth - (columnCount - 1) * gap) / columnCount;
  const placed = new Map<number, PositionedMasonryItem>();
  const ends = new Map<number, ColumnEnd>();

  columns.forEach((indices, column) => {
    let y = 0;
    indices.forEach((index, row) => {
      const span = columns[column + 1]?.includes(index) ? 2 : 1;
      const existing = placed.get(index);
      const height =
        existing?.height ?? getTileHeight(items[index], itemWidth, gap, span);
      if (!existing) {
        placed.set(index, {
          aspectRatioKey: String(items[index].aspectRatio),
          column,
          height,
          id: items[index].id,
          index,
          width: getSpannedWidth(itemWidth, gap, span),
          x: column * (itemWidth + gap),
          y,
        });
      }
      if (row === indices.length - 1) {
        ends.set(index, { bottom: y + height, height });
      }
      y += height + gap;
    });
  });

  const totalHeight = resolveBottom([...ends.values()]);
  for (const index of ends.keys()) {
    const tile = placed.get(index) as PositionedMasonryItem;
    placed.set(index, {
      ...tile,
      height: Math.max(MIN_TILE_HEIGHT, totalHeight - tile.y),
    });
  }

  return {
    columnCount,
    itemWidth,
    positions: [...placed.values()].sort(
      (a, b) => Math.round(a.y) - Math.round(b.y) || a.x - b.x,
    ),
    totalHeight,
    width: containerWidth,
  };
}
