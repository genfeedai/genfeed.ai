'use client';

import Masonry from '@ui/display/masonry/Masonry';
import { Children } from 'react';

interface CreatorPostGridProps {
  children: React.ReactNode;
  /** The full list adds columns on a wide screen. */
  isWide?: boolean;
}

/**
 * A creator's posts on the shared masonry: each tile keeps its media's own
 * frame, so a 9:16 clip is as tall as it is and sits beside a square picture
 * without being cropped. Two across on a phone, three on the profile and up to
 * five on the full list.
 *
 * A few posts get wider tiles instead of leaving columns empty: two share the
 * row, and a lone post takes half the profile (the whole width on a phone) so a
 * single clip is big enough to watch.
 */
export default function CreatorPostGrid({
  children,
  isWide = false,
}: CreatorPostGridProps): React.ReactElement {
  const count = Children.count(children);
  const maxColumns = count === 1 ? 2 : Math.min(isWide ? 5 : 3, count);

  return (
    <Masonry maxColumns={maxColumns} minColumnWidth={count === 1 ? 240 : 160}>
      {children}
    </Masonry>
  );
}
