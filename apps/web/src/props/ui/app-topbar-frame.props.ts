import type { TopbarProps } from '@props/navigation/topbar.props';
import type { ReactNode } from 'react';

export interface AppTopbarFrameProps
  extends Pick<TopbarProps, 'isBesideMenu' | 'isMenuOpen' | 'onMenuToggle'> {
  breadcrumb?: ReactNode;
  /** Follows the breadcrumb: where a conversation page puts its title. */
  breadcrumbSlotRef?: (element: HTMLElement | null) => void;
  /** Phones hide the breadcrumb unless the page has no other name on screen. */
  isBreadcrumbOnPhone?: boolean;
  /** The side panel has the whole page area, so the page's own row is gone. */
  isPageCovered?: boolean;
  /** The side panel's own controls, over that panel's header row. */
  panel?: ReactNode;
  /** Where the member works. The open menu shows it instead of the bar. */
  scope?: ReactNode;
  trailing?: ReactNode;
}
