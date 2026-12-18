import {
  canInterpolateMasonryLayouts,
  getMeasuredHeightCacheKey,
  getMediaMasonrySpan,
  interpolateMasonryLayout,
  packMasonryItems,
  parseAspectRatio,
  placeMasonryTiles,
  resolveMasonryColumnCount,
  resolveSpannedColumnCount,
  selectVisibleMasonryItems,
} from '@hooks/ui/use-masonry-grid/masonry-windowing.util';
import { describe, expect, it } from 'vitest';

interface TestTile {
  aspectRatio?: number | string;
  id: string;
}

describe('masonry-windowing.util', () => {
  describe('parseAspectRatio', () => {
    it('parses numbers, slash pairs, colon pairs, and numeric strings', () => {
      expect(parseAspectRatio(1.5)).toBe(1.5);
      expect(parseAspectRatio('1080 / 1920')).toBeCloseTo(1080 / 1920);
      expect(parseAspectRatio('16:9')).toBeCloseTo(16 / 9);
      expect(parseAspectRatio('0.75')).toBe(0.75);
    });

    it('rejects empty, zero, negative, and non-finite inputs', () => {
      expect(parseAspectRatio(undefined)).toBeNull();
      expect(parseAspectRatio(null)).toBeNull();
      expect(parseAspectRatio('')).toBeNull();
      expect(parseAspectRatio(0)).toBeNull();
      expect(parseAspectRatio(-1)).toBeNull();
      expect(parseAspectRatio(Number.NaN)).toBeNull();
      expect(parseAspectRatio('0 / 100')).toBeNull();
      expect(parseAspectRatio('auto')).toBeNull();
    });
  });

  describe('resolveMasonryColumnCount', () => {
    const columns = { desktop: 5, mobile: 1, tablet: 3 };

    it('derives column count from minColumnWidth capped at desktop', () => {
      expect(resolveMasonryColumnCount(1200, 8, columns, 240)).toBe(4);
      expect(resolveMasonryColumnCount(2000, 8, columns, 240)).toBe(5);
      expect(resolveMasonryColumnCount(200, 8, columns, 240)).toBe(1);
    });

    it('uses responsive viewport breakpoints when minColumnWidth is omitted', () => {
      expect(resolveMasonryColumnCount(1200, 8, columns, undefined, 1280)).toBe(
        5,
      );
      expect(resolveMasonryColumnCount(800, 8, columns, undefined, 768)).toBe(
        3,
      );
      expect(resolveMasonryColumnCount(400, 8, columns, undefined, 375)).toBe(
        1,
      );
    });
  });

  describe('packMasonryItems', () => {
    it('packs 600 mixed-ratio items deterministically into balanced columns', () => {
      const ratios = ['9 / 16', '16 / 9', '1 / 1', '4 / 5', '3 / 2'];
      const items: TestTile[] = Array.from({ length: 600 }, (_, index) => ({
        aspectRatio: ratios[index % ratios.length],
        id: `tile-${index}`,
      }));

      const layout = packMasonryItems({
        columnCount: 4,
        containerWidth: 1200,
        gap: 8,
        getAspectRatio: (item) => item.aspectRatio,
        getItemId: (item) => item.id,
        items,
      });

      // (1200 - 3 * 8) / 4 = 294px per column
      expect(layout.itemWidth).toBe(294);
      expect(layout.positions).toHaveLength(600);
      expect(layout.totalHeight).toBeGreaterThan(30_000);

      // First row stays in left-to-right source order at y = 0
      expect(layout.positions.slice(0, 4).map((p) => p.column)).toEqual([
        0, 1, 2, 3,
      ]);
      expect(layout.positions.slice(0, 4).every((p) => p.y === 0)).toBe(true);

      // Every column's items stack strictly monotonically without overlap
      const columnLastBottom = new Array<number>(4).fill(-8);
      for (const pos of layout.positions) {
        expect(pos.aspectRatioKey).not.toBe('none');
        expect(pos.y).toBeCloseTo(columnLastBottom[pos.column] + 8, 5);
        columnLastBottom[pos.column] = pos.y + pos.height;
      }

      // Tallest column bottom equals totalHeight
      expect(Math.max(...columnLastBottom)).toBeCloseTo(layout.totalHeight, 5);
    });

    it('uses cached measured heights for unsized items and invalidates on column-width or aspect-ratio change', () => {
      const items: TestTile[] = [
        { id: 'unsized-1' },
        { aspectRatio: '1 / 1', id: 'sized-2' },
        { id: 'unsized-3' },
      ];

      // At width 608, 2 columns with gap 8 -> itemWidth = 300
      const cache = new Map<string, number>([
        [getMeasuredHeightCacheKey('unsized-1', 300, 'none'), 140],
      ]);

      const layoutAt300 = packMasonryItems({
        columnCount: 2,
        containerWidth: 608,
        gap: 8,
        getAspectRatio: (item) => item.aspectRatio,
        getItemId: (item) => item.id,
        items,
        measuredHeights: cache,
      });

      expect(layoutAt300.positions[0].height).toBe(140);
      expect(layoutAt300.positions[0].aspectRatioKey).toBe('none');
      expect(layoutAt300.positions[1].height).toBe(300);
      expect(layoutAt300.positions[1].aspectRatioKey).toBe('1.0000');
      // Unsized-3 falls back to default 4/5 estimate: 300 / 0.8 = 375
      expect(layoutAt300.positions[2].height).toBe(375);
      // Packs under shorter column 0 (140 + 8 = 148)
      expect(layoutAt300.positions[2].column).toBe(0);
      expect(layoutAt300.positions[2].y).toBe(148);

      // When unsized-1 later receives a 1:1 aspect ratio, stale 'none' height (140) is invalidated
      const itemsWithResolvedRatio: TestTile[] = [
        { aspectRatio: '1 / 1', id: 'unsized-1' },
        { aspectRatio: '1 / 1', id: 'sized-2' },
        { id: 'unsized-3' },
      ];
      const layoutAfterRatioUpdate = packMasonryItems({
        columnCount: 2,
        containerWidth: 608,
        gap: 8,
        getAspectRatio: (item) => item.aspectRatio,
        getItemId: (item) => item.id,
        items: itemsWithResolvedRatio,
        measuredHeights: cache,
      });
      expect(layoutAfterRatioUpdate.positions[0].height).toBe(300);
      expect(layoutAfterRatioUpdate.positions[0].aspectRatioKey).toBe('1.0000');
      expect(layoutAfterRatioUpdate.positions[2].y).toBe(308);

      // Column width changes to 400 (containerWidth = 808) -> cache key at 300 misses!
      const layoutAt400 = packMasonryItems({
        columnCount: 2,
        containerWidth: 808,
        gap: 8,
        getAspectRatio: (item) => item.aspectRatio,
        getItemId: (item) => item.id,
        items,
        measuredHeights: cache,
      });

      // Stale 140px height from 300px width is NOT reused; falls back to 400 / 0.8 = 500
      expect(layoutAt400.positions[0].height).toBe(500);
    });

    it('returns an empty layout when items are empty or containerWidth is zero', () => {
      const empty = packMasonryItems({
        columnCount: 4,
        containerWidth: 1200,
        gap: 8,
        getItemId: (item: TestTile) => item.id,
        items: [],
      });
      expect(empty.positions).toEqual([]);
      expect(empty.totalHeight).toBe(0);

      const zeroWidth = packMasonryItems({
        columnCount: 4,
        containerWidth: 0,
        gap: 8,
        getItemId: (item: TestTile) => item.id,
        items: [{ id: 'a' }],
      });
      expect(zeroWidth.positions).toEqual([]);
      expect(zeroWidth.totalHeight).toBe(0);
    });
  });

  describe('landscape video span', () => {
    const single = (height: number) => ({ height, span: 1 });
    const landscape = (height: number) => ({ height, span: 2 });

    it('gives two columns to a landscape video only', () => {
      expect(getMediaMasonrySpan(true, '16 / 9')).toBe(2);
      expect(getMediaMasonrySpan(true, 1.5)).toBe(2);
      expect(getMediaMasonrySpan(true, '9 / 16')).toBe(1);
      expect(getMediaMasonrySpan(true, '1 / 1')).toBe(1);
      expect(getMediaMasonrySpan(true, undefined)).toBe(1);
      expect(getMediaMasonrySpan(false, '16 / 9')).toBe(1);
    });

    it('adds a column to an odd wall only when single tiles cannot fill it', () => {
      expect(resolveSpannedColumnCount(5, [2, 2, 2, 2])).toBe(6);
      expect(resolveSpannedColumnCount(5, [2, 2, 1])).toBe(5);
      expect(resolveSpannedColumnCount(4, [2, 2, 2])).toBe(4);
      expect(resolveSpannedColumnCount(1, [2, 2, 2])).toBe(1);
      expect(resolveSpannedColumnCount(5, [1, 1, 1])).toBe(5);
    });

    it('places a landscape tile across two level columns', () => {
      const { height, placements } = placeMasonryTiles({
        columnCount: 4,
        gap: 10,
        itemWidth: 100,
        tiles: [landscape(120), single(150), single(90), single(50)],
      });

      expect(placements).toEqual([
        { column: 0, y: 0 },
        { column: 2, y: 0 },
        { column: 3, y: 0 },
        { column: 3, y: 100 },
      ]);
      expect(height).toBe(150);
    });

    it('holds a landscape tile until the columns under it are level', () => {
      const { placements } = placeMasonryTiles({
        columnCount: 2,
        gap: 0,
        itemWidth: 100,
        tiles: [single(200), single(50), landscape(120), single(140)],
      });

      // Placing it at once would leave a 150px hole in the second column.
      expect(placements[3]).toEqual({ column: 1, y: 50 });
      expect(placements[2]).toEqual({ column: 0, y: 200 });
    });

    it('never overlaps tiles or drops one in a mixed wall', () => {
      const ratios = ['9 / 16', '16 / 9', '1 / 1', '16 / 9', '4 / 5'];
      const items: TestTile[] = Array.from({ length: 100 }, (_, index) => ({
        aspectRatio: ratios[index % ratios.length],
        id: `tile-${index}`,
      }));
      const layout = packMasonryItems({
        columnCount: 5,
        containerWidth: 1232,
        gap: 8,
        getAspectRatio: (item) => item.aspectRatio,
        getItemId: (item) => item.id,
        getSpan: (item) => getMediaMasonrySpan(true, item.aspectRatio),
        items,
      });

      expect(layout.positions).toHaveLength(100);
      expect(layout.positions[1].width).toBe(layout.itemWidth * 2 + 8);
      expect(layout.positions[1].height).toBeCloseTo(
        (layout.positions[1].width * 9) / 16,
      );
      for (const a of layout.positions) {
        expect(a.x + a.width).toBeLessThanOrEqual(1232.01);
        for (const b of layout.positions) {
          const isOverlapping =
            a.index < b.index &&
            a.x < b.x + b.width - 0.01 &&
            b.x < a.x + a.width - 0.01 &&
            a.y < b.y + b.height - 0.01 &&
            b.y < a.y + a.height - 0.01;
          expect(isOverlapping).toBe(false);
        }
      }
    });

    it('keeps a landscape tile at one column on a one-column wall', () => {
      const layout = packMasonryItems({
        columnCount: 1,
        containerWidth: 300,
        gap: 8,
        getAspectRatio: () => '16 / 9',
        getItemId: (item) => item.id,
        getSpan: () => 2,
        items: [{ id: 'only' }],
      });

      expect(layout.positions[0].width).toBe(300);
    });
  });

  describe('selectVisibleMasonryItems', () => {
    const items: TestTile[] = Array.from({ length: 100 }, (_, index) => ({
      aspectRatio: '1 / 1',
      id: `item-${index}`,
    }));

    // 4 columns at 1200px width (gap 8) -> each item is 294x294; row stride = 302px; 25 rows -> totalHeight = 7542px
    const layout = packMasonryItems({
      columnCount: 4,
      containerWidth: 1200,
      gap: 8,
      getAspectRatio: (item) => item.aspectRatio,
      getItemId: (item) => item.id,
      items,
    });

    it('selects only tiles intersecting [viewportTop - overscan, viewportBottom + overscan]', () => {
      // Viewport [3000, 3800] with overscan 300 -> window [2700, 4100]
      const visible = selectVisibleMasonryItems(
        layout.positions,
        3000,
        3800,
        300,
      );

      expect(visible.length).toBeGreaterThan(0);
      expect(visible.length).toBeLessThan(30);
      for (const pos of visible) {
        expect(pos.y + pos.height).toBeGreaterThanOrEqual(2700);
        expect(pos.y).toBeLessThanOrEqual(4100);
      }
      // Preserves source/index order
      for (let i = 1; i < visible.length; i++) {
        expect(visible[i].index).toBeGreaterThan(visible[i - 1].index);
      }
    });

    it('returns zero items for an off-screen section below or above the fold while preserving totalHeight', () => {
      // Section starts 3000px below viewport bottom (viewport relative to container is [-3800, -3000])
      expect(
        selectVisibleMasonryItems(layout.positions, -3800, -3000, 800),
      ).toEqual([]);

      // Section ended 3000px above viewport top
      expect(
        selectVisibleMasonryItems(layout.positions, 11_000, 11_800, 800),
      ).toEqual([]);

      expect(layout.totalHeight).toBe(25 * 294 + 24 * 8);
    });

    it('keeps a pinned/focused item mounted even when outside the viewport and overscan', () => {
      const visible = selectVisibleMasonryItems(
        layout.positions,
        4000,
        4800,
        200,
        new Set(['item-0', 'item-99']),
      );

      expect(visible[0].id).toBe('item-0');
      expect(visible[visible.length - 1].id).toBe('item-99');
    });
  });

  describe('interpolateMasonryLayout', () => {
    it('interpolates tile geometry and totalHeight linearly when column assignments stay stable', () => {
      const items: TestTile[] = [
        { aspectRatio: '1 / 1', id: 'a' },
        { aspectRatio: '1 / 1', id: 'b' },
      ];
      const from = packMasonryItems({
        columnCount: 2,
        containerWidth: 1008,
        gap: 8,
        getAspectRatio: (item) => item.aspectRatio,
        getItemId: (item) => item.id,
        items,
      });
      const to = packMasonryItems({
        columnCount: 2,
        containerWidth: 608,
        gap: 8,
        getAspectRatio: (item) => item.aspectRatio,
        getItemId: (item) => item.id,
        items,
      });

      expect(canInterpolateMasonryLayouts(from, to)).toBe(true);
      const mid = interpolateMasonryLayout(from, to, 808);
      expect(mid.itemWidth).toBe(400);
      expect(mid.totalHeight).toBe(400);
      expect(mid.positions[1].x).toBe(408);
    });

    it('refuses cross-column interpolation when a width sweep changes column count', () => {
      const items: TestTile[] = [
        { aspectRatio: '1 / 1', id: 'a' },
        { aspectRatio: '1 / 1', id: 'b' },
      ];
      const twoCols = packMasonryItems({
        columnCount: 2,
        containerWidth: 608,
        gap: 8,
        getAspectRatio: (item) => item.aspectRatio,
        getItemId: (item) => item.id,
        items,
      });
      const oneCol = packMasonryItems({
        columnCount: 1,
        containerWidth: 300,
        gap: 8,
        getAspectRatio: (item) => item.aspectRatio,
        getItemId: (item) => item.id,
        items,
      });

      expect(canInterpolateMasonryLayouts(twoCols, oneCol)).toBe(false);
      // Direct fallback produces non-overlapping rects from destination pack
      const result = interpolateMasonryLayout(twoCols, oneCol, 450);
      expect(result.positions[1].y).toBeGreaterThanOrEqual(
        result.positions[0].y + result.positions[0].height,
      );
    });
  });
});
