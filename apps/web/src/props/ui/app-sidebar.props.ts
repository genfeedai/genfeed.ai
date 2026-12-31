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
  /** Always in the sidebar: it cannot be unpinned. */
  isFixed?: boolean;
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

interface AppSidebarBack {
  label: string;
  onOpen: () => void;
}

export interface AppSidebarFrameProps {
  /**
   * Set while the open page's own menu is shown. That menu then takes the place
   * of the whole main menu, with this row on top.
   */
  back?: AppSidebarBack;
  /** What fills the rest of the height: the threads, or a page's own menu. */
  children?: ReactNode;
  /** Shown in place of the pages and More while the person arranges them. */
  customize?: ReactNode;
  footer?: ReactNode;
  /** Accessible name of the navigation. */
  label: string;
  /** The "More" entry, under the pages. */
  more?: ReactNode;
  /** Moves a page's row to More. Leave out where the rows are fixed. */
  onUnpinPage?: (pageId: string) => void;
  pages: readonly (AppSidebarPage | AppSidebarPendingPage)[];
  /** Shown first, for the phone drawer's search row. */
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
  /** Opens the arranging of the pages. Leave out where they are fixed. */
  onCustomize?: () => void;
  /** Leave out where nothing can be pinned, e.g. signed out. */
  onKeepChange?: (pageId: string, isKept: boolean) => void;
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
  isAdminRoute: boolean;
  /** The open page's own menu. It takes the place of the main menu. */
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
