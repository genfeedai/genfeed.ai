import type { AppContext } from '@genfeedai/contracts/interfaces';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import type { WorkspaceShellBreadcrumbMetadata } from '@genfeedai/contracts/interfaces/ui/workspace-shell.interface';
import type { TopbarProps } from '@props/navigation/topbar.props';
import type { ComponentType, ReactNode } from 'react';

export interface AppLayoutProps {
  children: ReactNode;
  bannerComponent?: ReactNode | null;
  menuComponent?: ReactNode | null;
  /**
   * Persistent app rail left of the sidebar. It stays visible when the sidebar
   * collapses; the mobile drawer receives a copy with `onNavigate` injected so
   * picking an app closes the drawer.
   */
  railComponent?: ReactNode | null;
  /**
   * Shown at the top of the open desktop menu (the organization and brand
   * switchers). The top bar shows them instead when the menu is closed.
   */
  sidebarHeader?: ReactNode;
  /**
   * Lays the menu, the page and the side panel out as full-height columns with
   * one shared header row. On by default when there is a rail.
   */
  hasShellChrome?: boolean;
  topbarComponent?: ComponentType<TopbarProps> | null;
  providers?: ReactNode;
  /** Menu items for SidebarNavigationProvider (breadcrumbs, nested nav) */
  menuItems?: MenuItemConfig[];
  /** Canonical route breadcrumb, independent of sidebar discovery coverage. */
  breadcrumb?: WorkspaceShellBreadcrumbMetadata;
  /** Product app context for shell chrome / breadcrumb fallbacks */
  currentApp?: AppContext;
  /** Organization slug for tenant-scoped shell chrome */
  orgSlug?: string;
  /** Brand slug for tenant-scoped shell chrome */
  brandSlug?: string;
  /** Enables geometry and landmarks scoped to the conversation workspace. */
  isWorkspaceShell?: boolean;
  /**
   * Pages that scroll inside themselves (every page in the workspace shell):
   * lock the frame to the viewport so the banner, the page header and the page
   * share one height budget. Without this, they add up to more than the screen
   * on phones and the document scrolls as well as the page.
   */
  lockViewportHeight?: boolean;
}
