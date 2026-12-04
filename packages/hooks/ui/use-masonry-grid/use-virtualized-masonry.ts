'use client';

import type { IMasonryGridOptions } from '@genfeedai/contracts/interfaces/components/masonry-grid.interface';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import {
  createMasonryViewportStore,
  SERVER_VIEWPORT_SNAPSHOT,
} from './masonry-viewport-store';
import {
  interpolateMasonryLayout,
  type MasonryColumnConfig,
  type PackedMasonryLayout,
  type PositionedMasonryItem,
  packMasonryItems,
  resolveMasonryColumnCount,
  selectVisibleMasonryItems,
} from './masonry-windowing.util';

const DEFAULT_GAP = 16;
const DEFAULT_OVERSCAN_PX = 800;
const DEFAULT_VIRTUALIZE_THRESHOLD = 24;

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

interface UseVirtualizedMasonryOptions<T> extends IMasonryGridOptions {
  defaultAspectRatio?: number;
  getAspectRatio?: (
    item: T,
    index: number,
  ) => number | string | null | undefined;
  getItemId: (item: T, index: number) => string;
  items: readonly T[];
  overscanPx?: number;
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
  isClient: boolean;
  isLayoutReady: boolean;
  isTransitioning: boolean;
  isVirtualized: boolean;
  tileMeasureRef: (node: HTMLDivElement | null) => (() => void) | undefined;
  visibleItems: VirtualizedMasonryEntry<T>[];
}

interface PackConfig<T> {
  columns: MasonryColumnConfig;
  defaultAspectRatio?: number;
  gap: number;
  getAspectRatio?: (
    item: T,
    index: number,
  ) => number | string | null | undefined;
  getItemId: (item: T, index: number) => string;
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
  return packMasonryItems({
    columnCount,
    containerWidth: width,
    defaultAspectRatio: config.defaultAspectRatio,
    gap: config.gap,
    getAspectRatio: config.getAspectRatio,
    getItemId: config.getItemId,
    items: config.items,
    measuredHeights: config.measuredHeights,
  });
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
): VirtualizedMasonryEntry<T>[] {
  if (!layout) {
    return items.map((item, index) => ({
      id: getItemId(item, index),
      index,
      item,
      position: null,
    }));
  }

  const pinnedIds = focusedId ? new Set([focusedId]) : undefined;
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
 * overscanPx]` (plus any focused tile), while reserving exact scroll height.
 * Falls back to rendering all items before client hydration, when the
 * container has zero width (SSR / unmeasured tests), or when `items.length`
 * does not exceed `virtualizeThreshold`.
 */
export function useVirtualizedMasonry<T>({
  columns,
  defaultAspectRatio,
  gap = DEFAULT_GAP,
  getAspectRatio,
  getItemId,
  items,
  minColumnWidth,
  overscanPx = DEFAULT_OVERSCAN_PX,
  virtualizeThreshold = DEFAULT_VIRTUALIZE_THRESHOLD,
}: UseVirtualizedMasonryOptions<T>): UseVirtualizedMasonryResult<T> {
  const [store] = useState(() => createMasonryViewportStore(overscanPx));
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

  const containerRef = useCallback(
    (node: HTMLDivElement | null) =>
      node ? store.attachContainer(node) : undefined,
    [store],
  );

  const tileMeasureRef = useCallback(
    (node: HTMLDivElement | null) => {
      const id = node?.dataset.masonryItem;
      return node && id ? store.observeItem(id, node) : undefined;
    },
    [store],
  );

  const transitionFromWidth = snapshot.transition?.fromWidth ?? null;
  const transitionSettledWidth = snapshot.transition?.settledWidth ?? null;
  const canPack = isClient && snapshot.containerWidth > 0 && items.length > 0;

  const packConfig = useMemo<PackConfig<T>>(
    () => ({
      columns: columnConfig,
      defaultAspectRatio,
      gap,
      getAspectRatio,
      getItemId,
      items,
      measuredHeights: store.getMeasuredHeights(snapshot.measurementVersion),
      minColumnWidth,
      viewportWidth: snapshot.viewportWidth,
    }),
    [
      columnConfig,
      defaultAspectRatio,
      gap,
      getAspectRatio,
      getItemId,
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
      transitionSettledWidth === null
    ) {
      return null;
    }
    return {
      from: packAtWidth(transitionFromWidth, packConfig),
      to: packAtWidth(transitionSettledWidth, packConfig),
    };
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

  const isVirtualized = layout !== null && items.length > virtualizeThreshold;

  const visibleItems = useMemo(
    () =>
      buildVisibleEntries(
        items,
        getItemId,
        layout,
        isVirtualized,
        snapshot.viewportTop,
        snapshot.viewportBottom,
        overscanPx,
        snapshot.focusedId,
      ),
    [
      getItemId,
      isVirtualized,
      items,
      layout,
      overscanPx,
      snapshot.focusedId,
      snapshot.viewportBottom,
      snapshot.viewportTop,
    ],
  );

  return {
    containerHeight: layout ? layout.totalHeight : 0,
    containerRef,
    isClient,
    isLayoutReady: layout !== null,
    isTransitioning: snapshot.transition !== null,
    isVirtualized,
    tileMeasureRef,
    visibleItems,
  };
}
