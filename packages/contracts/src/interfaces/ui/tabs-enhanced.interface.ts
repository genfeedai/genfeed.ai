import type { ReactNode } from 'react';
import type { IconComponent } from '../../types/icon';
import type { NavigationTab } from './navigation.interface';

export type TabsMatchMode = 'exact' | 'prefix';

export interface TabItem {
  id: string;
  label: string;
  icon?: IconComponent;
  badge?: ReactNode;
  isDisabled?: boolean;
  testId?: string;
}

export interface RouteTabItem extends NavigationTab {
  id?: string;
  matchMode?: TabsMatchMode;
  matchPaths?: string[];
  /** `false` keeps the page where it is when the link navigates. */
  scroll?: boolean;
}

export type TabsItem = TabItem | RouteTabItem | string;

/**
 * A page header's navigation: links to pages when the items have an `href`, a
 * view switcher when they do not. `Container` draws it with `SegmentedControl`.
 */
export interface TabsProps {
  ariaLabel?: string;
  items?: TabsItem[];
  tabs?: TabsItem[];
  activeTab?: string;
  onTabChange?: (tabId: string) => void;
  className?: string;
  /** Layout of the bar itself, such as `mr-auto` or `self-start`. */
  listClassName?: string;
  testId?: string;
}

export type TabsEnhancedProps = TabsProps;

export interface PanelTabItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: IconComponent;
  readonly content: ReactNode;
  readonly isOpen: boolean;
  readonly keepMounted?: boolean;
  readonly testId?: string;
}
export interface PanelTabsProps {
  readonly activeTab: string | null;
  readonly ariaLabel: string;
  readonly className?: string;
  readonly emptyState?: ReactNode;
  readonly footer?: ReactNode;
  readonly items: readonly PanelTabItem[];
  readonly onTabChange: (id: string) => void;
  readonly testId?: string;
}
