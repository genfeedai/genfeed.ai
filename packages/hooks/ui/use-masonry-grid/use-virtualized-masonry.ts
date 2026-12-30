'use client';

import type {
  EvenMasonryArrangement,
  EvenMasonryItem,
  IMasonryGridOptions,
} from '@genfeedai/contracts/interfaces/components/masonry-grid.interface';
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { arrangeEvenMasonry, layoutEvenMasonry } from './even-masonry.util';
import {
  createMasonryViewportStore,
  type MasonryTileRefCallback,
  SERVER_VIEWPORT_SNAPSHOT,
} from './masonry-viewport-store';
import {
  canInterpolateMasonryLayouts,
  interpolateMasonryLayout,
  type MasonryColumnConfig,
  type PackedMasonryLayout,
  type PositionedMasonryItem,
  packMasonryItems,
  parseAspectRatio,
  resolveMasonryColumnCount,
  selectVisibleMasonryItems,
} from './masonry-windowing.util';

const DEFAULT_GAP = 16;
const DEFAULT_OVERSCAN_PX = 800;
const DEFAULT_VIRTUALIZE_THRESHOLD = 24;
/** An item of an even wall that has no shape of its own. */
const EVEN_FALLBACK_ASPECT_RATIO = 1;

function subscribeNever(): () => void {
  return () => {};
}

function getClientSnapshot(): boolean {
  return true;
}

function getServerSnapshot(): boolean {
  return false;
}

function getServerViewportSnapshot() {
  return SERVER_VIEWPORT_SNAPSHOT;
}

const useCommitEffect =
  typeof window !== 'undefined' ? useLayoutEffect : () => {};

interface UseVirtualizedMasonryOptions<T> extends IMasonryGridOptions {
  defaultAspectRatio?: number;
  /** Ends every column on one line; see `VirtualizedMasonryProps`. */
  evenEndMinItems?: number;
  getAspectRatio?: (
    item: T,
    index: number,
  ) => number | string | null | undefined;
  getItemId: (item: T, index: number) => string;
  getSpan?: (item: T, index: number) => number;
  items: readonly T[];
  overscanPx?: number;
  pinnedKeys?: ReadonlySet<string>;
  virtualizeThreshold?: number;
}

interface VirtualizedMasonryEntry<T> {
  id: string;
  index: number;
  item: T;
  position: PositionedMasonryItem | null;
}

interface UseVirtualizedMasonryResult<T> {
  containerHeight: number;
  containerRef: (node: HTMLDivElement | null) => (() => void) | undefined;
  getTileMeasureRef: (id: string) => MasonryTileRefCallback;
  isClient: boolean;
  isLayoutReady: boolean;
  isTransitioning: boolean;
  isVirtualized: boolean;
  pinKey: (key: string) => () => void;
  visibleItems: VirtualizedMasonryEntry<T>[];
}

type EvenPacker = (width: number, columnCount: number) => PackedMasonryLayout;

interface PackConfig<T> {
  columns: MasonryColumnConfig;
  defaultAspectRatio?: number;
  evenPacker: EvenPacker | null;
  gap: number;
  getAspectRatio?: (
    item: T,
    index: number,
  ) => number | string | null | undefined;
  getItemId: (item: T, index: number) => string;
  getSpan?: (item: T, index: number) => number;
  items: readonly T[];
  measuredHeights: ReadonlyMap<string, number>;
  minColumnWidth?: number;
  viewportWidth: number;
}

function packAtWidth<T>(
  width: number,
  config: PackConfig<T>,
): PackedMasonryLayout {
  const columnCount = resolveMasonryColumnCount(
    width,
    config.gap,
    config.columns,
    config.minColumnWidth,
    config.viewportWidth,
  );
  if (config.evenPacker) {
    return config.evenPacker(width, columnCount);
  }
  return packMasonryItems({
    columnCount,
    containerWidth: width,
    defaultAspectRatio: config.defaultAspectRatio,
    gap: config.gap,
    getAspectRatio: config.getAspectRatio,
    getItemId: config.getItemId,
    getSpan: config.getSpan,
    items: config.items,
    measuredHeights: config.measuredHeights,
  });
}

/** Arranges once per column count, then only scales with the width. */
function createEvenPacker(
  items: readonly EvenMasonryItem[],
  gap: number,
  minItems: number,
): EvenPacker {
  const arrangements = new Map<number, EvenMasonryArrangement>();
  return (width, columnCount) => {
    let arrangement = arrangements.get(columnCount);
    if (!arrangement) {
      arrangement = arrangeEvenMasonry(items, columnCount, gap, minItems);
      arrangements.set(columnCount, arrangement);
    }
    return layoutEvenMasonry(items, arrangement, width, gap);
  };
}

function collectPinnedIds(
  positions: readonly PositionedMasonryItem[],
  focusedId: string | null,
  storePinnedKeys: ReadonlySet<string>,
  externalPinnedKeys?: ReadonlySet<string>,
): Set<string> | undefined {
  if (
    !focusedId &&
    storePinnedKeys.size === 0 &&
    (!externalPinnedKeys || externalPinnedKeys.size === 0)
  ) {
    return undefined;
  }

  const pinned = new Set<string>();
  if (focusedId) {
    pinned.add(focusedId);
    const focusedIndex = positions.findIndex((pos) => pos.id === focusedId);
    if (focusedIndex > 0) {
      pinned.add(positions[focusedIndex - 1].id);
    }
    if (focusedIndex >= 0 && focusedIndex + 1 < positions.length) {
      pinned.add(positions[focusedIndex + 1].id);
    }
  }
  for (const key of storePinnedKeys) {
    pinned.add(key);
  }
  if (externalPinnedKeys) {
    for (const key of externalPinnedKeys) {
      pinned.add(key);
    }
  }
  return pinned;
}

function buildVisibleEntries<T>(
  items: readonly T[],
  getItemId: (item: T, index: number) => string,
  layout: PackedMasonryLayout | null,
  isVirtualized: boolean,
  viewportTop: number,
  viewportBottom: number,
  overscanPx: number,
  focusedId: string | null,
  storePinnedKeys: ReadonlySet<string>,
  externalPinnedKeys?: ReadonlySet<string>,
): VirtualizedMasonryEntry<T>[] {
  if (!layout) {
    return items.map((item, index) => ({
      id: getItemId(item, index),
      index,
      item,
      position: null,
    }));
  }

  const pinnedIds = collectPinnedIds(
    layout.positions,
    focusedId,
    storePinnedKeys,
    externalPinnedKeys,
  );
  const selectedPositions = isVirtualized
    ? selectVisibleMasonryItems(
        layout.positions,
        viewportTop,
        viewportBottom,
        overscanPx,
        pinnedIds,
      )
    : layout.positions;

  return selectedPositions.map((position) => ({
    id: position.id,
    index: position.index,
    item: items[position.index],
    position,
  }));
}

/**
 * Pure-TypeScript virtualized masonry layout and viewport windowing hook.
 *
 * Mounts only tiles intersecting `[viewportTop - overscanPx, viewportBottom +
 * overscanPx]` (plus any focused tile, its adjacent keyboard neighbors, and
 * any pinned keys), while reserving exact scroll height.
 */
export function useVirtualizedMasonry<T>({
  columns,
  defaultAspectRatio,
  evenEndMinItems,
  gap = DEFAULT_GAP,
  getAspectRatio,
  getItemId,
  getSpan,
  items,
  minColumnWidth,
  overscanPx = DEFAULT_OVERSCAN_PX,
  pinnedKeys,
  virtualizeThreshold = DEFAULT_VIRTUALIZE_THRESHOLD,
}: UseVirtualizedMasonryOptions<T>): UseVirtualizedMasonryResult<T> {
  const [store] = useState(() => createMasonryViewportStore(overscanPx));

  useCommitEffect(() => {
    store.setOverscanPx(overscanPx);
  }, [store, overscanPx]);

  const isClient = useSyncExternalStore(
    subscribeNever,
    getClientSnapshot,
    getServerSnapshot,
  );
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    getServerViewportSnapshot,
  );

  const columnConfig = useMemo<MasonryColumnConfig>(
    () => ({
      desktop: columns?.desktop ?? columns?.tablet ?? columns?.mobile ?? 1,
      mobile: columns?.mobile ?? 1,
      tablet: columns?.tablet ?? columns?.mobile ?? 1,
    }),
    [columns?.desktop, columns?.mobile, columns?.tablet],
  );

  const containerCleanupRef = useRef<(() => void) | null>(null);
  const containerRef = useCallback(
    (node: HTMLDivElement | null) => {
      containerCleanupRef.current?.();
      containerCleanupRef.current = null;
      if (!node) {
        return undefined;
      }
      const detach = store.attachContainer(node);
      let detached = false;
      const cleanup = () => {
        if (detached) {
          return;
        }
        detached = true;
        if (containerCleanupRef.current === cleanup) {
          containerCleanupRef.current = null;
        }
        detach();
      };
      containerCleanupRef.current = cleanup;
      return cleanup;
    },
    [store],
  );

  const transitionFromWidth = snapshot.transition?.fromWidth ?? null;
  const transitionSettledWidth = snapshot.transition?.settledWidth ?? null;
  const canPack = isClient && snapshot.containerWidth > 0 && items.length > 0;

  // Keyed by content: a caller may build its short list on every render.
  const evenItemsKey =
    evenEndMinItems === undefined
      ? null
      : JSON.stringify(
          items.map<EvenMasonryItem>((item, index) => ({
            aspectRatio:
              parseAspectRatio(getAspectRatio?.(item, index)) ??
              EVEN_FALLBACK_ASPECT_RATIO,
            id: getItemId(item, index),
            span: getSpan?.(item, index) ?? 1,
          })),
        );
  const evenPacker = useMemo(
    () =>
      evenItemsKey === null || evenEndMinItems === undefined
        ? null
        : createEvenPacker(JSON.parse(evenItemsKey), gap, evenEndMinItems),
    [evenEndMinItems, evenItemsKey, gap],
  );

  const packConfig = useMemo<PackConfig<T>>(
    () => ({
      columns: columnConfig,
      defaultAspectRatio,
      evenPacker,
      gap,
      getAspectRatio,
      getItemId,
      getSpan,
      items,
      measuredHeights: store.getMeasuredHeights(snapshot.measurementVersion),
      minColumnWidth,
      viewportWidth: snapshot.viewportWidth,
    }),
    [
      columnConfig,
      defaultAspectRatio,
      evenPacker,
      gap,
      getAspectRatio,
      getItemId,
      getSpan,
      items,
      minColumnWidth,
      snapshot.measurementVersion,
      snapshot.viewportWidth,
      store,
    ],
  );

  const transitionBounds = useMemo(() => {
    if (
      !canPack ||
      transitionFromWidth === null ||
      transitionSettledWidth === null ||
      transitionSettledWidth <= 0
    ) {
      return null;
    }
    const from = packAtWidth(transitionFromWidth, packConfig);
    const to = packAtWidth(transitionSettledWidth, packConfig);
    return canInterpolateMasonryLayouts(from, to) ? { from, to } : null;
  }, [canPack, packConfig, transitionFromWidth, transitionSettledWidth]);

  const layout = useMemo<PackedMasonryLayout | null>(() => {
    if (!canPack) {
      return null;
    }
    if (transitionBounds) {
      return interpolateMasonryLayout(
        transitionBounds.from,
        transitionBounds.to,
        snapshot.containerWidth,
      );
    }
    return packAtWidth(snapshot.containerWidth, packConfig);
  }, [canPack, packConfig, snapshot.containerWidth, transitionBounds]);

  const isVirtualized =
    layout !== null && !evenPacker && items.length > virtualizeThreshold;
  const storePinnedKeys = store.getPinnedKeys(snapshot.pinnedVersion);

  const visibleItems = useMemo(
    () =>
      buildVisibleEntries(
        // Before the layout is known, the spare items stay out.
        layout ? items : items.slice(0, evenEndMinItems),
        getItemId,
        layout,
        isVirtualized,
        snapshot.viewportTop,
        snapshot.viewportBottom,
        overscanPx,
        snapshot.focusedId,
        storePinnedKeys,
        pinnedKeys,
      ),
    [
      evenEndMinItems,
      getItemId,
      isVirtualized,
      items,
      layout,
      overscanPx,
      pinnedKeys,
      snapshot.focusedId,
      snapshot.viewportBottom,
      snapshot.viewportTop,
      storePinnedKeys,
    ],
  );

  return {
    containerHeight: layout ? layout.totalHeight : 0,
    containerRef,
    getTileMeasureRef: store.getItemRef,
    isClient,
    isLayoutReady: layout !== null,
    isTransitioning: transitionBounds !== null,
    isVirtualized,
    pinKey: store.pinKey,
    visibleItems,
  };
}
