import type { ReactNode } from 'react';

type ListRowDensity = 'compact' | 'comfortable';

interface ListRowBaseProps {
  /** Optional leading slot — state dot, icon, or PlatformBadge. Centered on the row, so it needs no margin of its own. */
  leading?: ReactNode;
  /** Primary row label. Always truncated to one line. */
  title: ReactNode;
  /** Secondary copy under the title, clamped to two lines. */
  description?: ReactNode;
  /** Small metadata line under the title/description (timestamp, counts). */
  meta?: ReactNode;
  /** Trailing slot — badges, actions. Centered on the row, always shrink-0. */
  trailing?: ReactNode;
  className?: string;
  /** `compact` = px-4 py-2.5 (matches a flush surface frame, hover spans border to border), `comfortable` (default) = p-4. */
  density?: ListRowDensity;
  'data-testid'?: string;
}

interface ListRowButtonProps extends ListRowBaseProps {
  onClick: () => void;
  ariaLabel: string;
  href?: undefined;
}

interface ListRowLinkProps extends ListRowBaseProps {
  href: string;
  onClick?: undefined;
  ariaLabel?: string;
}

interface ListRowStaticProps extends ListRowBaseProps {
  onClick?: undefined;
  href?: undefined;
  ariaLabel?: string;
}

export type ListRowProps =
  | ListRowButtonProps
  | ListRowLinkProps
  | ListRowStaticProps;

export interface ListRowsSkeletonProps {
  rows?: number;
  /**
   * `single` matches rows that are a title alone (or one beside a small
   * avatar), `tall` rows that carry a name, handle and facts line, `media` rows that lead with a thumbnail.
   */
  size?: 'default' | 'media' | 'single' | 'tall';
  'data-testid'?: string;
}

export interface ListRowFrameProps {
  children: ReactNode;
  'data-testid'?: string;
}
