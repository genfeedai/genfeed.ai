import type { HTMLAttributes, ReactNode } from 'react';

export interface MetaLineProps
  extends Omit<HTMLAttributes<HTMLElement>, 'children' | 'color'> {
  /** The parts of the line, in order. Empty values are left out. */
  items: readonly ReactNode[];
  /** Element to render. Defaults to `span`. */
  as?: 'div' | 'p' | 'span';
  /** Defaults to `xs`, or the parent's size when `isInline`. */
  size?: '2xs' | 'xs' | 'sm';
  /** Defaults to `muted`, or `inherit` when `isInline`. */
  color?: 'muted' | 'inherit' | 'default' | 'destructive';
  /**
   * The line sits inside something that already sets the type, such as a
   * button, badge, option or definition: take its size and colour.
   */
  isInline?: boolean;
  /** One line with an ellipsis. Lines wrap by default. */
  isTruncated?: boolean;
}
