import type { ReactNode } from 'react';

export interface PostDetailCardFrameProps {
  children: ReactNode;
  /** Actions on the card's bottom edge. */
  footer?: ReactNode;
  isFocused?: boolean;
  /** Position in the thread; a single post has no number. */
  position?: number;
}
