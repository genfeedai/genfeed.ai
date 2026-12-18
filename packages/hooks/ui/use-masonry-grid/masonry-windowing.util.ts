const ASPECT_RATIO_PAIR_PATTERN =
  /^\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*$/;

const DEFAULT_ESTIMATED_ASPECT_RATIO = 4 / 5;
const WIDTH_TOLERANCE_PX = 1.5;

/** Columns a landscape video takes, so it is not the smallest tile on the wall. */
export const LANDSCAPE_VIDEO_SPAN = 2;
/** Height step a spanned tile may bridge, as a share of one column's width. */
const SPAN_LEVEL_TOLERANCE = 0.4;
/** A spanned tile waits for level columns for this many tiles per column. */
const SPAN_MAX_WAIT_PER_COLUMN = 2;

export interface MasonryColumnConfig {
  desktop: number;
  mobile: number;
  tablet: number;
}

export interface PositionedMasonryItem {
  aspectRatioKey: string;
  column: number;
  height: number;
  id: string;
  index: number;
  width: number;
  x: number;
  y: number;
}

export interface PackedMasonryLayout {
  columnCount: number;
  itemWidth: number;
  positions: PositionedMasonryItem[];
  totalHeight: number;
  width: number;
}

interface MasonryTileSize {
  height: number;
  span: number;
}

interface MasonryTilePlacement {
  column: number;
  y: number;
}

interface PlaceMasonryTilesParams {
  columnCount: number;
  gap: number;
  itemWidth: number;
  tiles: readonly MasonryTileSize[];
}

interface MasonryPlacementResult {
  height: number;
  placements: MasonryTilePlacement[];
}

interface PackMasonryItemsParams<T> {
  columnCount: number;
  containerWidth: number;
  defaultAspectRatio?: number;
  gap: number;
  getAspectRatio?: (
    item: T,
    index: number,
  ) => number | string | null | undefined;
  getItemId: (item: T, index: number) => string;
  /** Columns an item takes; one when omitted. */
  getSpan?: (item: T, index: number) => number;
  items: readonly T[];
  measuredHeights?: ReadonlyMap<string, number>;
}

/**
 * Parses a positive aspect ratio from a number or CSS ratio string (`"16 / 9"`,
 * `"9:16"`, `"0.75"`). Returns `null` when absent or invalid.
 */
export function parseAspectRatio(
  raw: number | string | null | undefined,
): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }
  if (!raw) {
    return null;
  }
  const pair = ASPECT_RATIO_PAIR_PATTERN.exec(raw);
  if (pair) {
    const width = Number(pair[1]);
    const height = Number(pair[2]);
    if (
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      width > 0 &&
      height > 0
    ) {
      return width / height;
    }
    return null;
  }
  const numeric = Number(raw.trim());
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

/**
 * Resolves the column count for a masonry container width using the same rules
 * as `useMasonryGrid`: `minColumnWidth` fits as many columns as possible up to
 * `columns.desktop`; otherwise responsive breakpoints apply.
 */
export function resolveMasonryColumnCount(
  containerWidth: number,
  gap: number,
  columns: MasonryColumnConfig,
  minColumnWidth?: number,
  viewportWidth?: number,
): number {
  if (minColumnWidth && minColumnWidth > 0) {
    return Math.max(
      1,
      Math.min(
        columns.desktop,
        Math.floor((containerWidth + gap) / (minColumnWidth + gap)),
      ),
    );
  }

  if (viewportWidth !== undefined) {
    if (viewportWidth >= 1024) {
      return columns.desktop;
    }
    if (viewportWidth >= 640) {
      return columns.tablet;
    }
  }

  return Math.max(1, columns.mobile);
}

/**
 * Normalizes a parsed aspect ratio into a stable cache-key segment so gaining
 * or changing an item's aspect ratio invalidates stale DOM measurements.
 */
function formatAspectRatioKey(parsedRatio: number | null): string {
  return parsedRatio !== null ? parsedRatio.toFixed(4) : 'none';
}

/**
 * Builds the cache key for a tile's DOM-measured height at a specific column
 * width bucket and aspect-ratio key so width or ratio changes invalidate stale
 * heights automatically.
 */
export function getMeasuredHeightCacheKey(
  id: string,
  itemWidth: number,
  aspectRatioKey = 'none',
): string {
  return `${id}@${Math.round(itemWidth)}@${aspectRatioKey}`;
}

function findShortestColumn(columnHeights: readonly number[]): number {
  let shortestIndex = 0;
  let shortestHeight = columnHeights[0];
  for (let i = 1; i < columnHeights.length; i++) {
    if (columnHeights[i] < shortestHeight) {
      shortestHeight = columnHeights[i];
      shortestIndex = i;
    }
  }
  return shortestIndex;
}

/** Columns a media tile takes: landscape videos get two, everything else one. */
export function getMediaMasonrySpan(
  isVideo: boolean,
  aspectRatio: number | string | null | undefined,
): number {
  const ratio = parseAspectRatio(aspectRatio);
  return isVideo && ratio !== null && ratio > 1 ? LANDSCAPE_VIDEO_SPAN : 1;
}

/** Width of a tile that covers `span` columns and the gaps between them. */
export function getSpannedWidth(
  itemWidth: number,
  gap: number,
  span: number,
): number {
  return itemWidth * span + gap * (span - 1);
}

/** A tile never takes more columns than the wall has. */
export function clampMasonrySpan(span: number, columnCount: number): number {
  return columnCount >= LANDSCAPE_VIDEO_SPAN && span >= LANDSCAPE_VIDEO_SPAN
    ? LANDSCAPE_VIDEO_SPAN
    : 1;
}

/**
 * Two-column tiles leave one column of an odd wall empty unless single tiles
 * fill it. A wall with too few of them gets one more column.
 */
export function resolveSpannedColumnCount(
  columnCount: number,
  spans: readonly number[],
): number {
  if (columnCount < 3 || columnCount % 2 === 0) {
    return columnCount;
  }
  const spannedCount = spans.filter(
    (span) => span >= LANDSCAPE_VIDEO_SPAN,
  ).length;
  const singleCount = spans.length - spannedCount;
  return singleCount * 2 < spannedCount ? columnCount + 1 : columnCount;
}

/**
 * Places tiles in source order. The first row runs left to right, then each
 * tile goes to the shortest column (leftmost tie-break).
 *
 * A spanned tile goes to the highest two neighbouring columns that are close
 * to level. When none are, it waits while the next single tiles level them, so
 * it does not leave a hole above itself. The wait is bounded.
 */
export function placeMasonryTiles({
  columnCount,
  gap,
  itemWidth,
  tiles,
}: PlaceMasonryTilesParams): MasonryPlacementResult {
  const columnHeights = new Array<number>(columnCount).fill(0);
  const isColumnUsed = new Array<boolean>(columnCount).fill(false);
  const placements = new Array<MasonryTilePlacement>(tiles.length);
  const waiting: { index: number; skipped: number }[] = [];
  const tolerance = itemWidth * SPAN_LEVEL_TOLERANCE;
  const maxSkipped = columnCount * SPAN_MAX_WAIT_PER_COLUMN;

  const findColumnPair = (isForced: boolean): MasonryTilePlacement | null => {
    let best: MasonryTilePlacement | null = null;
    let bestStep = 0;
    for (let column = 0; column < columnCount - 1; column++) {
      const y = Math.max(columnHeights[column], columnHeights[column + 1]);
      const step = Math.abs(columnHeights[column] - columnHeights[column + 1]);
      if (!isForced && step > tolerance) {
        continue;
      }
      if (!best || y < best.y || (y === best.y && step < bestStep)) {
        best = { column, y };
        bestStep = step;
      }
    }
    return best;
  };

  const placeWaiting = (isForced: boolean): void => {
    while (waiting.length > 0) {
      const { index, skipped } = waiting[0];
      const pair = findColumnPair(isForced || skipped >= maxSkipped);
      if (!pair) {
        return;
      }
      waiting.shift();
      placements[index] = pair;
      const bottom = pair.y + tiles[index].height + gap;
      columnHeights[pair.column] = bottom;
      columnHeights[pair.column + 1] = bottom;
      isColumnUsed[pair.column] = true;
      isColumnUsed[pair.column + 1] = true;
    }
  };

  for (let index = 0; index < tiles.length; index++) {
    const tile = tiles[index];
    if (clampMasonrySpan(tile.span, columnCount) > 1) {
      waiting.push({ index, skipped: 0 });
      placeWaiting(false);
      continue;
    }

    const unusedColumn = isColumnUsed.indexOf(false);
    const column =
      unusedColumn === -1 ? findShortestColumn(columnHeights) : unusedColumn;
    placements[index] = { column, y: columnHeights[column] };
    columnHeights[column] += tile.height + gap;
    isColumnUsed[column] = true;
    for (const entry of waiting) {
      entry.skipped += 1;
    }
    placeWaiting(false);
  }
  placeWaiting(true);

  return {
    height: Math.max(Math.max(...columnHeights) - gap, 0),
    placements,
  };
}

/**
 * Deterministically packs masonry items into `(x, y, width, height)` positions
 * in O(N) time without touching the DOM.
 *
 * Placement is shared with `useMasonryGrid` through `placeMasonryTiles`.
 */
export function packMasonryItems<T>({
  columnCount,
  containerWidth,
  defaultAspectRatio = DEFAULT_ESTIMATED_ASPECT_RATIO,
  gap,
  getAspectRatio,
  getItemId,
  getSpan,
  items,
  measuredHeights,
}: PackMasonryItemsParams<T>): PackedMasonryLayout {
  const spans = items.map((item, index) => getSpan?.(item, index) ?? 1);
  const safeColumnCount = resolveSpannedColumnCount(
    Math.max(1, Math.floor(columnCount)),
    spans,
  );
  if (items.length === 0 || containerWidth <= 0) {
    return {
      columnCount: safeColumnCount,
      itemWidth: 0,
      positions: [],
      totalHeight: 0,
      width: Math.max(0, containerWidth),
    };
  }

  const rawItemWidth =
    (containerWidth - (safeColumnCount - 1) * gap) / safeColumnCount;
  const itemWidth =
    rawItemWidth > 0 ? rawItemWidth : containerWidth / safeColumnCount;
  const fallbackRatio =
    Number.isFinite(defaultAspectRatio) && defaultAspectRatio > 0
      ? defaultAspectRatio
      : DEFAULT_ESTIMATED_ASPECT_RATIO;

  const tiles = items.map((item, index) => {
    const span = clampMasonrySpan(spans[index], safeColumnCount);
    const width = getSpannedWidth(itemWidth, gap, span);
    const id = getItemId(item, index);
    const parsedRatio = parseAspectRatio(getAspectRatio?.(item, index));
    const aspectRatioKey = formatAspectRatioKey(parsedRatio);
    const measuredHeight = measuredHeights?.get(
      getMeasuredHeightCacheKey(id, width, aspectRatioKey),
    );

    let height: number;
    if (
      measuredHeight !== undefined &&
      Number.isFinite(measuredHeight) &&
      measuredHeight > 0
    ) {
      height = measuredHeight;
    } else if (parsedRatio !== null) {
      height = width / parsedRatio;
    } else {
      height = width / fallbackRatio;
    }

    return { aspectRatioKey, height, id, span, width };
  });

  const { height: totalHeight, placements } = placeMasonryTiles({
    columnCount: safeColumnCount,
    gap,
    itemWidth,
    tiles,
  });
  const positions = tiles.map<PositionedMasonryItem>(
    ({ aspectRatioKey, height, id, width }, index) => {
      const { column, y } = placements[index];
      return {
        aspectRatioKey,
        column,
        height,
        id,
        index,
        width,
        x: column * (itemWidth + gap),
        y,
      };
    },
  );

  return {
    columnCount: safeColumnCount,
    itemWidth,
    positions,
    totalHeight,
    width: containerWidth,
  };
}

/**
 * Selects the positioned masonry items intersecting `[viewportTop - overscanPx,
 * viewportBottom + overscanPx]` (relative to container top), plus any items
 * whose IDs are in `pinnedIds` (e.g. currently focused tile, its adjacent
 * keyboard neighbors, or tiles with in-flight actions). Preserves source order.
 */
export function selectVisibleMasonryItems(
  positions: readonly PositionedMasonryItem[],
  viewportTop: number,
  viewportBottom: number,
  overscanPx: number,
  pinnedIds?: ReadonlySet<string>,
): PositionedMasonryItem[] {
  if (positions.length === 0) {
    return [];
  }

  const windowStart = viewportTop - overscanPx;
  const windowEnd = viewportBottom + overscanPx;
  const hasPinned = pinnedIds !== undefined && pinnedIds.size > 0;

  if (windowEnd < 0 && !hasPinned) {
    return [];
  }

  const visible: PositionedMasonryItem[] = [];
  for (let i = 0; i < positions.length; i++) {
    const position = positions[i];
    const isPinned = hasPinned && pinnedIds.has(position.id);
    const isIntersecting =
      position.y + position.height >= windowStart && position.y <= windowEnd;
    if (isIntersecting || isPinned) {
      visible.push(position);
    }
  }

  return visible;
}

/**
 * Returns `true` only when `from` and `to` share the same column count, item
 * order, and per-item column assignment. When tiles move to different columns
 * across a width sweep, linear interpolation would cause mid-sweep overlaps.
 */
export function canInterpolateMasonryLayouts(
  from: PackedMasonryLayout,
  to: PackedMasonryLayout,
): boolean {
  if (
    from.columnCount !== to.columnCount ||
    from.positions.length !== to.positions.length ||
    from.positions.length === 0
  ) {
    return false;
  }
  for (let i = 0; i < from.positions.length; i++) {
    if (
      from.positions[i].id !== to.positions[i].id ||
      from.positions[i].column !== to.positions[i].column
    ) {
      return false;
    }
  }
  return true;
}

function lerp(from: number, to: number, progress: number): number {
  return from + (to - from) * progress;
}

/**
 * Interpolates between two packed masonry layouts during a CSS drawer or rail
 * width sweep so tiles scale smoothly when column assignments stay stable.
 */
export function interpolateMasonryLayout(
  from: PackedMasonryLayout,
  to: PackedMasonryLayout,
  currentWidth: number,
): PackedMasonryLayout {
  if (!canInterpolateMasonryLayouts(from, to)) {
    return to;
  }

  const span = to.width - from.width;
  const rawProgress =
    Math.abs(span) < WIDTH_TOLERANCE_PX
      ? 1
      : (currentWidth - from.width) / span;
  const progress = Math.min(1, Math.max(0, rawProgress));

  const positions = new Array<PositionedMasonryItem>(to.positions.length);
  for (let i = 0; i < to.positions.length; i++) {
    const start = from.positions[i];
    const end = to.positions[i];
    positions[i] = {
      aspectRatioKey: end.aspectRatioKey,
      column: end.column,
      height: lerp(start.height, end.height, progress),
      id: end.id,
      index: end.index,
      width: lerp(start.width, end.width, progress),
      x: lerp(start.x, end.x, progress),
      y: lerp(start.y, end.y, progress),
    };
  }

  return {
    columnCount: to.columnCount,
    itemWidth: lerp(from.itemWidth, to.itemWidth, progress),
    positions,
    totalHeight: lerp(from.totalHeight, to.totalHeight, progress),
    width: currentWidth,
  };
}
