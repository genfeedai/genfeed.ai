import type { ComponentType, ReactNode } from 'react';

/** What a page can put in the shell's context sidebar. */
export type ContextSidebarSelectionKind =
  | 'account'
  | 'activity'
  | 'app'
  | 'asset'
  | 'brand'
  | 'campaign'
  | 'character'
  | 'finding'
  | 'generation'
  | 'ingredient'
  | 'model'
  | 'organization'
  | 'outlier'
  | 'post'
  | 'review-draft'
  | 'record'
  | 'run'
  | 'skill'
  | 'slot'
  | 'source'
  | 'task'
  | 'template'
  | 'thread'
  | 'trend'
  | 'user';

/**
 * `user` selections come from a tap or click; `automatic` ones are picked by
 * the page itself (a restored URL, Review's first item). Only a user selection
 * opens the mobile drawer.
 */
export type ContextSidebarSelectionOrigin = 'automatic' | 'user';

export interface ContextSidebarSelection {
  readonly id: string;
  /** `false` keeps the desktop sidebar closed until the topbar toggle opens it. */
  readonly isOpenByDefault?: boolean;
  readonly kind: ContextSidebarSelectionKind;
  readonly origin: ContextSidebarSelectionOrigin;
  readonly subtitle?: string;
  readonly title: string;
}

export interface ContextSidebarRegistration {
  readonly onClose: () => void;
  readonly onHide?: () => void;
  readonly selection: ContextSidebarSelection;
}

/** One view of the selected record, a tab of the side panel's top row. */
export interface ContextSidebarView {
  readonly icon: ComponentType<{ className?: string }>;
  readonly id: string;
  readonly label: string;
}

export interface ContextSidebarViews {
  readonly activeView: string;
  /** Names the group for screen readers. */
  readonly label: string;
  readonly onViewChange: (view: string) => void;
  readonly testId?: string;
  readonly views: readonly ContextSidebarView[];
}

export interface ContextSidebarContextValue {
  /** Closes the sidebar and hands the close to the page (usually a deselect). */
  readonly close: () => void;
  readonly isMobileOpen: boolean;
  readonly isOpen: boolean;
  /** Where the selected page portals its panel: the rail, or the open drawer. */
  readonly portalTarget: HTMLElement | null;
  /** Opens the sidebar for the current selection (the drawer below `md`). */
  readonly reveal: () => void;
  readonly registerSelection: (
    registration: ContextSidebarRegistration,
  ) => () => void;
  readonly selection: ContextSidebarSelection | null;
  /** The selected record's views, or `null` when it has only one. */
  readonly views: ContextSidebarViews | null;
  readonly registerViews: (views: ContextSidebarViews) => () => void;
  readonly setDesktopTarget: (element: HTMLElement | null) => void;
  readonly setIsMobileOpen: (isMobileOpen: boolean) => void;
  readonly setMobileTarget: (element: HTMLElement | null) => void;
  /**
   * Hides the detail with its panel. A page with `onHide` keeps its selection,
   * so opening the panel shows the record again; any other page deselects.
   */
  readonly hide: () => void;
  /** Hides the detail and keeps the page's selection. */
  readonly collapse: () => void;
  /**
   * While held, a selection the page makes by itself waits in its tab instead
   * of covering what the operator has open.
   */
  readonly holdAutomaticSelections: (isHeld: boolean) => void;
}

export interface ContextSidebarProviderProps {
  readonly children: ReactNode;
  /** Starts out as if `holdAutomaticSelections(true)` had been called. */
  readonly isHoldingAutomaticSelections?: boolean;
}

export interface ContextSidebarPanelProps {
  readonly children: ReactNode;
  /** Called when the sidebar's close control is used; pages deselect here. */
  readonly onClose?: () => void;
  /**
   * Called when the whole panel is hidden, for a page that keeps its selection
   * then. Such a page calls `reveal` when the same record is picked again.
   */
  readonly onHide?: () => void;
  /** `null` means nothing is selected: the panel unregisters and renders nothing. */
  readonly selection: ContextSidebarSelection | null;
}

export interface ContextSidebarOutletProps {
  readonly className?: string;
  /** The rail outlet, or the drawer outlet used below `md`. */
  readonly target?: 'desktop' | 'mobile';
  readonly testId?: string;
}
