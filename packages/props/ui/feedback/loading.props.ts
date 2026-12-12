import type { ComponentSize } from '@genfeedai/contracts';

/**
 * Base loading component props
 */
export interface LoadingProps {
  /** Shorthand for the `page` (default) and `region` layouts. */
  isFullSize?: boolean;
  /**
   * `page` fills the space the parent gives it, `region` keeps a compact height
   * of its own, `block` is centred with no height of its own (the caller adds
   * `py-*` or `min-h-*`), `inline` is a spinner and message on one row.
   */
  layout?: 'block' | 'inline' | 'page' | 'region';
  message?: string;
  /** Names the spinner when there is no visible message. */
  ariaLabel?: string;
  size?: ComponentSize | '2xl' | '3xl';
  tone?: 'current' | 'foreground' | 'muted' | 'primary';
  /** Layout classes only. */
  className?: string;
  'data-testid'?: string;
}
