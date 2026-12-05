'use client';

import { useMasonryGrid } from '@genfeedai/hooks/ui/use-masonry-grid/use-masonry-grid';
import { useVirtualizedMasonry } from '@genfeedai/hooks/ui/use-masonry-grid/use-virtualized-masonry';
import type {
  MasonryChildrenProps,
  MasonryProps,
  VirtualizedMasonryProps,
} from '@genfeedai/props/content/masonry.props';
import { Children, isValidElement, useMemo } from 'react';
import { MasonryPinContext } from './MasonryPinContext';

const TILE_WIDTH = 240;
const TILE_GAP = 8;
const COLUMNS = { desktop: 5, mobile: 1, tablet: 3 };

function getFallbackColumnWidth(
  minColumnWidth: number,
  maxColumns: number,
  gap: number,
): string {
  // Server-rendered fallback: never wider than maxColumns, so the grid does not
  // flash extra columns before the measured layout takes over.
  return `max(min(100%, ${minColumnWidth}px), calc((100% - ${(maxColumns - 1) * gap}px) / ${maxColumns}))`;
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
  overscanPx,
  pinnedKeys,
  virtualizeThreshold,
}: VirtualizedMasonryProps<T>): React.ReactElement {
  const columns = useMemo(
    () => ({ ...COLUMNS, desktop: maxColumns }),
    [maxColumns],
  );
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
    gap,
    getAspectRatio: getItemAspectRatio,
    getItemId: getItemKey,
    items,
    minColumnWidth,
    overscanPx,
    pinnedKeys,
    virtualizeThreshold,
  });

  const fallbackColumnWidth = getFallbackColumnWidth(
    minColumnWidth,
    maxColumns,
    gap,
  );

  return (
    <MasonryPinContext.Provider value={pinKey}>
      <div
        ref={containerRef}
        className={className}
        data-masonry-layout="ordered"
        data-masonry-virtualized={isVirtualized ? 'true' : undefined}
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
            ref={position ? getTileMeasureRef(id) : undefined}
            className="masonry-item min-w-0"
            data-masonry-item={id}
            data-masonry-packed-height={position ? position.height : undefined}
            data-masonry-ratio-key={
              position ? position.aspectRatioKey : undefined
            }
            role={isList ? 'listitem' : undefined}
            style={
              position
                ? {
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
