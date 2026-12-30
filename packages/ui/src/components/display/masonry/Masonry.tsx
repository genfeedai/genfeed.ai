'use client';

import { useMasonryGrid } from '@genfeedai/hooks/ui/use-masonry-grid/use-masonry-grid';
import { useVirtualizedMasonry } from '@genfeedai/hooks/ui/use-masonry-grid/use-virtualized-masonry';
import type {
  MasonryChildrenProps,
  MasonryProps,
  VirtualizedMasonryProps,
} from '@genfeedai/props/content/masonry.props';
import {
  Children,
  isValidElement,
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { MasonryPinContext } from './MasonryPinContext';
import {
  findDirectTileIndex,
  findNextUnmountedIndex,
  focusOutsideContainer,
  queryFocusableElements,
} from './masonry-focus.util';

const TILE_WIDTH = 240;
const TILE_GAP = 8;
const COLUMNS = { desktop: 5, mobile: 1, tablet: 3 };

const useCommitEffect =
  typeof window !== 'undefined' ? useLayoutEffect : () => {};

interface FocusProbeState {
  direction: 1 | -1;
  index: number;
}

function getFallbackColumnWidth(
  minColumnWidth: number,
  maxColumns: number,
  gap: number,
): string {
  // Server-rendered fallback: never wider than maxColumns, so the grid does not
  // flash extra columns before the measured layout takes over.
  return `max(min(100%, ${minColumnWidth}px), calc((100% - ${(maxColumns - 1) * gap}px) / ${maxColumns}))`;
}

function useMasonryKeyboardProbe(
  containerNodeRef: RefObject<HTMLDivElement | null>,
  itemCount: number,
  isVirtualized: boolean,
  mountedIndices: ReadonlySet<number>,
  focusProbe: FocusProbeState | null,
  setFocusProbe: (next: FocusProbeState | null) => void,
) {
  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (
        !isVirtualized ||
        event.key !== 'Tab' ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }
      const container = containerNodeRef.current;
      if (!container) {
        return;
      }
      const focusables = queryFocusableElements(container);
      if (focusables.length === 0) {
        return;
      }
      const direction: 1 | -1 = event.shiftKey ? -1 : 1;
      const boundary =
        direction === 1 ? focusables[focusables.length - 1] : focusables[0];
      if (document.activeElement !== boundary) {
        return;
      }
      const activeIndex = findDirectTileIndex(
        document.activeElement,
        container,
      );
      if (activeIndex === null) {
        return;
      }
      const nextIndex = findNextUnmountedIndex(
        activeIndex,
        direction,
        itemCount,
        mountedIndices,
      );
      if (nextIndex === null) {
        return;
      }
      event.preventDefault();
      setFocusProbe({ direction, index: nextIndex });
    },
    [containerNodeRef, isVirtualized, itemCount, mountedIndices, setFocusProbe],
  );

  useCommitEffect(() => {
    if (!focusProbe) {
      return;
    }
    const container = containerNodeRef.current;
    if (!container || focusProbe.index < 0 || focusProbe.index >= itemCount) {
      setFocusProbe(null);
      return;
    }
    const probedTile = container.querySelector<HTMLElement>(
      `:scope > [data-masonry-index="${focusProbe.index}"]`,
    );
    if (!probedTile) {
      setFocusProbe(null);
      return;
    }
    const tileFocusables = queryFocusableElements(probedTile);
    if (tileFocusables.length > 0) {
      const target =
        focusProbe.direction === 1
          ? tileFocusables[0]
          : tileFocusables[tileFocusables.length - 1];
      target.focus();
      setFocusProbe(null);
      return;
    }
    const nextIndex = findNextUnmountedIndex(
      focusProbe.index,
      focusProbe.direction,
      itemCount,
      mountedIndices,
    );
    if (nextIndex !== null) {
      setFocusProbe({ direction: focusProbe.direction, index: nextIndex });
      return;
    }
    setFocusProbe(null);
    focusOutsideContainer(container, focusProbe.direction);
  }, [containerNodeRef, focusProbe, itemCount, mountedIndices, setFocusProbe]);

  return handleKeyDown;
}

function ChildrenMasonry({
  children,
  className,
  minColumnWidth = TILE_WIDTH,
  maxColumns = COLUMNS.desktop,
  gap = TILE_GAP,
  isList = false,
}: MasonryChildrenProps): React.ReactElement {
  const tiles = useMemo(
    () =>
      Children.toArray(children).map((child, index) => ({
        child,
        id:
          isValidElement(child) && child.key !== null
            ? child.key
            : String(index),
      })),
    [children],
  );
  const columns = useMemo(
    () => ({ ...COLUMNS, desktop: maxColumns }),
    [maxColumns],
  );
  const { containerHeight, containerRef, isLayoutReady } = useMasonryGrid(
    tiles,
    {
      columns,
      gap,
      minColumnWidth,
    },
  );

  const fallbackColumnWidth = getFallbackColumnWidth(
    minColumnWidth,
    maxColumns,
    gap,
  );

  return (
    <div
      ref={containerRef}
      className={className}
      data-masonry-layout="ordered"
      role={isList ? 'list' : undefined}
      style={{
        display: isLayoutReady ? 'block' : 'grid',
        gap,
        gridTemplateColumns: `repeat(auto-fill, minmax(${fallbackColumnWidth}, 1fr))`,
        height: isLayoutReady ? containerHeight : undefined,
        position: 'relative',
        width: '100%',
      }}
    >
      {tiles.map(({ child, id }) => (
        <div
          key={id}
          className="masonry-item min-w-0"
          data-masonry-item={id}
          role={isList ? 'listitem' : undefined}
        >
          {child}
        </div>
      ))}
    </div>
  );
}

function VirtualizedMasonry<T>({
  className,
  minColumnWidth = TILE_WIDTH,
  maxColumns = COLUMNS.desktop,
  gap = TILE_GAP,
  isList = false,
  items,
  getItemKey,
  renderItem,
  getItemAspectRatio,
  getItemSpan,
  evenEndMinItems,
  overscanPx,
  pinnedKeys,
  virtualizeThreshold,
}: VirtualizedMasonryProps<T>): React.ReactElement {
  const isEven = evenEndMinItems !== undefined;
  const containerNodeRef = useRef<HTMLDivElement | null>(null);
  const [focusProbe, setFocusProbe] = useState<FocusProbeState | null>(null);

  const columns = useMemo(
    () => ({ ...COLUMNS, desktop: maxColumns }),
    [maxColumns],
  );

  const mergedPinnedKeys = useMemo<ReadonlySet<string> | undefined>(() => {
    const probeKey =
      focusProbe && focusProbe.index >= 0 && focusProbe.index < items.length
        ? getItemKey(items[focusProbe.index], focusProbe.index)
        : null;
    if (!probeKey) {
      return pinnedKeys;
    }
    const merged = new Set(pinnedKeys);
    merged.add(probeKey);
    return merged;
  }, [focusProbe, getItemKey, items, pinnedKeys]);

  const {
    containerHeight,
    containerRef,
    getTileMeasureRef,
    isLayoutReady,
    isTransitioning,
    isVirtualized,
    pinKey,
    visibleItems,
  } = useVirtualizedMasonry({
    columns,
    evenEndMinItems,
    gap,
    getAspectRatio: getItemAspectRatio,
    getSpan: getItemSpan,
    getItemId: getItemKey,
    items,
    minColumnWidth,
    overscanPx,
    pinnedKeys: mergedPinnedKeys,
    virtualizeThreshold,
  });

  const mountedIndices = useMemo(
    () => new Set(visibleItems.map((entry) => entry.index)),
    [visibleItems],
  );
  const handleKeyDown = useMasonryKeyboardProbe(
    containerNodeRef,
    items.length,
    isVirtualized,
    mountedIndices,
    focusProbe,
    setFocusProbe,
  );

  const combinedContainerRef = useCallback(
    (node: HTMLDivElement | null) => {
      containerNodeRef.current = node;
      const detach = containerRef(node);
      if (!detach) {
        return undefined;
      }
      return () => {
        if (containerNodeRef.current === node) {
          containerNodeRef.current = null;
        }
        detach();
      };
    },
    [containerRef],
  );

  const fallbackColumnWidth = getFallbackColumnWidth(
    minColumnWidth,
    maxColumns,
    gap,
  );

  return (
    <MasonryPinContext.Provider value={pinKey}>
      <div
        ref={combinedContainerRef}
        className={className}
        data-masonry-layout="ordered"
        data-masonry-virtualized={isVirtualized ? 'true' : undefined}
        onKeyDown={handleKeyDown}
        role={isList ? 'list' : undefined}
        style={{
          display: isLayoutReady ? 'block' : 'grid',
          gap,
          gridTemplateColumns: `repeat(auto-fill, minmax(${fallbackColumnWidth}, 1fr))`,
          height: isLayoutReady ? containerHeight : undefined,
          position: 'relative',
          width: '100%',
        }}
      >
        {visibleItems.map(({ id, index, item, position }) => (
          <div
            key={id}
            ref={position && !isEven ? getTileMeasureRef(id) : undefined}
            className="masonry-item min-w-0"
            data-masonry-index={index}
            data-masonry-item={id}
            data-masonry-packed-height={position ? position.height : undefined}
            data-masonry-ratio-key={
              position ? position.aspectRatioKey : undefined
            }
            role={isList ? 'listitem' : undefined}
            style={
              position
                ? {
                    height: isEven ? position.height : undefined,
                    left: 0,
                    position: 'absolute',
                    top: 0,
                    transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
                    transition: isTransitioning ? 'none' : undefined,
                    width: position.width,
                  }
                : undefined
            }
          >
            {renderItem(item, index)}
          </div>
        ))}
      </div>
    </MasonryPinContext.Provider>
  );
}

/** Keep source and keyboard order while packing mixed native media heights. */
export default function Masonry<T = unknown>(
  props: MasonryProps<T>,
): React.ReactElement {
  if ('items' in props && props.items !== undefined) {
    return <VirtualizedMasonry {...props} />;
  }
  return <ChildrenMasonry {...props} />;
}
