import type { IconComponent } from '@genfeedai/contracts/types/icon';
import type { MouseEvent, ReactNode } from 'react';
import type { UseAppRailNavigationOptions } from './app-rail.props';

/** An unread count on one page, e.g. Messages. */
export interface AppSidebarBadge {
  count: number;
  kind?: 'count' | 'dot';
  /** Accessible description of the count, already localized. */
  label: string;
}

export interface AppSidebarPage {
  badge?: AppSidebarBadge;
  href: string;
  icon: IconComponent;
  id: string;
  isActive?: boolean;
  /** Spoken reason the page is locked. The row shows a lock while it is set. */
  lockedLabel?: string;
  label: string;
  onOpen?: () => void;
}

/** Holds a page's place until it is known whether the person has the page. */
export interface AppSidebarPendingPage {
  id: string;
  isPending: true;
}

export interface AppSidebarFrameProps {
  /** The menu beside the rail: the open page's own, or the threads. */
  children?: ReactNode;
  /** The account, at the foot of the rail. */
  footer?: ReactNode;
  /** On top of the menu: the brand and organization switcher. */
  header?: ReactNode;
  /** The menu is closed and only the rail shows. */
  isMenuClosed?: boolean;
  /** Accessible name of the rail. */
  label: string;
  /** Names the menu when it navigates a page. Leave out for the threads. */
  menuLabel?: string;
  /** The "More" entry, under the pages. */
  more?: ReactNode;
  pages: readonly (AppSidebarPage | AppSidebarPendingPage)[];
  /** On top of the menu, for the phone drawer's search row. */
  search?: ReactNode;
}

/** The account row of someone who is not signed in. */
export interface SignedOutAccount {
  signInHref: string;
  /** Leave out in the desktop app, where accounts start in the browser. */
  signUpHref?: string;
}

/** Admin, as an entry of the account menu. Its click can be stopped, to open it
 * in the browser from the desktop app. */
export interface AccountAdminLink {
  href: string;
  label: string;
  onOpen?: (event: MouseEvent<HTMLElement>) => void;
}

export interface AppSidebarMorePage extends AppSidebarPage {
  isKept: boolean;
}

export interface AppSidebarMoreProps {
  /** Leave out where nothing can be pinned, e.g. signed out. */
  onKeepChange?: AppSidebarCustomizeProps['onKeepChange'];
  /** Leave out where the pages are fixed. */
  onOrderChange?: AppSidebarCustomizeProps['onOrderChange'];
  pages: readonly AppSidebarMorePage[];
}

export interface AppSidebarCustomizeProps {
  onDone: () => void;
  onKeepChange: (pageId: string, isKept: boolean) => void;
  onOrderChange: (pageIds: readonly string[]) => void;
  /** Every page the person has, in sidebar order. */
  pages: readonly AppSidebarMorePage[];
}

export type AppSidebarCommandsProps = Pick<
  UseAppRailNavigationOptions,
  'items' | 'navigate' | 'surface'
>;

export interface AppProtectedSidebarProps {
  brandSlug?: string;
  /** Read by AppLayout: the width this column folds to. */
  collapsedSidebarWidth?: number;
  /** Set by AppLayout while the menu is open: what goes on top of it. */
  header?: ReactNode;
  isAdminRoute: boolean;
  /** Set by AppLayout: the menu is closed and only the rail shows. */
  isCollapsed?: boolean;
  /** The open page's own menu, beside the rail in place of the threads. */
  moduleMenu?: ReactNode;
  /** Set by AppLayout in the phone drawer only. */
  onClose?: () => void;
  /** Set by AppLayout outside the drawer only. Closes a drawer that is open. */
  onCloseDrawer?: AppProtectedSidebarProps['onClose'];
  orgSlug: string;
}

export interface SidebarBootRecordOptions {
  brandAwareSlug?: string;
  brandSlug?: string;
  isAdminRoute: boolean;
  organizationSlug?: string;
  showAdmin: boolean;
}

/** A place in the sidebar the open page draws its own list into. */
export interface WorkspaceNavPanelPortalTarget {
  element: HTMLElement;
  /** Closes the phone drawer the place is in; absent on desktop. */
  onClose?: VoidFunction;
}
