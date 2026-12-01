import type { AppContext } from '@genfeedai/contracts/interfaces';

export interface TopbarProps {
  showMountCheck?: boolean;
  onMenuToggle?: () => void;
  isMenuOpen?: boolean;
  /** Product app context for breadcrumb fallback labels (not switcher active state). */
  currentApp?: AppContext;
  /** Organization slug for tenant-scoped topbar controls */
  orgSlug?: string;
  /** Brand slug for tenant-scoped topbar controls */
  brandSlug?: string;
  /**
   * Receives the element where pages render their controls (from `md` up).
   * The shell passes it only when the top bar holds the page's controls.
   */
  pageControlsRef?: (element: HTMLElement | null) => void;
}

export interface TopbarLogoProps {
  logoHref: string;
  size?: 'compact' | 'default';
}
