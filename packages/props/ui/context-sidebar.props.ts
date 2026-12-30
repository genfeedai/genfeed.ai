import type { ReactNode } from 'react';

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
  /** The page's own content starts with the title, so the panel adds none. */
  readonly hasOwnTitle?: boolean;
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
  readonly selection: ContextSidebarSelection;
}

/**
 * Where a selected page puts controls in the sidebar header: the title row
 * (section menu, Preview, Remove), one node per rail or drawer.
 */
export type ContextSidebarHeaderTargets = Readonly<
  Record<'desktop' | 'mobile', HTMLElement | null>
>;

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
  /** Header nodes the selected page portals its controls into, per rail or drawer. */
  readonly headerTargets: ContextSidebarHeaderTargets;
  readonly setHeaderTarget: (
    mode: 'desktop' | 'mobile',
    element: HTMLElement | null,
  ) => void;
  readonly setDesktopTarget: (element: HTMLElement | null) => void;
  readonly setIsMobileOpen: (isMobileOpen: boolean) => void;
  readonly setMobileTarget: (element: HTMLElement | null) => void;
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
  /** `null` means nothing is selected: the panel unregisters and renders nothing. */
  readonly selection: ContextSidebarSelection | null;
}

export interface ContextSidebarOutletProps {
  readonly className?: string;
  /** The rail outlet, or the drawer outlet used below `md`. */
  readonly target?: 'desktop' | 'mobile';
  readonly testId?: string;
}

export interface ContextSidebarHeaderSlotProps {
  readonly children: ReactNode;
}

export interface ContextSidebarHeaderOutletProps {
  readonly className?: string;
  readonly target?: 'desktop' | 'mobile';
  readonly testId?: string;
}
