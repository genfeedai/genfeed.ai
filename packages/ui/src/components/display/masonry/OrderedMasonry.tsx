'use client';

import { useMasonryGrid } from '@genfeedai/hooks/ui/use-masonry-grid/use-masonry-grid';
import type { OrderedMasonryProps } from '@genfeedai/props/content/masonry.props';
import { Children, isValidElement, useMemo } from 'react';

const TILE_WIDTH = 240;
const TILE_GAP = 8;
const COLUMNS = { desktop: 5, mobile: 1, tablet: 3 };

/** Keep source and keyboard order while packing mixed native media heights. */
export default function OrderedMasonry({
  children,
  className,
  minColumnWidth = TILE_WIDTH,
  maxColumns = COLUMNS.desktop,
  gap = TILE_GAP,
}: OrderedMasonryProps): React.ReactElement {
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

  // Before the layout is measured (the server render, the first paint) the
  // tiles sit in a plain grid. It never shows more than `maxColumns` columns,
  // so a capped masonry does not paint wide and then jump.
  return (
    <div
      ref={containerRef}
      className={className}
      data-masonry-layout="ordered"
      style={{
        display: isLayoutReady ? 'block' : 'grid',
        gap,
        gridTemplateColumns: `repeat(auto-fill, minmax(max(min(100%, ${minColumnWidth}px), calc((100% - ${(maxColumns - 1) * gap}px) / ${maxColumns})), 1fr))`,
        height: isLayoutReady ? containerHeight : undefined,
        position: 'relative',
        width: '100%',
      }}
    >
      {tiles.map(({ child, id }) => (
        <div key={id} className="masonry-item min-w-0" data-masonry-item={id}>
          {child}
        </div>
      ))}
    </div>
  );
}
