import type { AgentDockThreadOption } from '@genfeedai/props/ui/agent-dock.props';
import type { ComponentType, ReactNode, RefObject, SVGProps } from 'react';

/** Tabs a person opens from the panel's list. One of each at most. */
export type SidePanelAppTab =
  | 'assets'
  | 'chat'
  | 'notifications'
  | 'post'
  | 'references'
  | 'storyboard'
  | 'workflow-runs';

/** `details` is what the page has selected; it comes and goes with it. */
export type SidePanelTab = SidePanelAppTab | 'details';

/** Why an entry of the list cannot be opened right now. */
export type SidePanelBlockedReason =
  | 'loading'
  | 'needsBrand'
  | 'noPermission'
  | 'onThisPage'
  | 'switchedOff';

export interface SidePanelEntry {
  readonly blockedReason: SidePanelBlockedReason | null;
  readonly icon: ComponentType<SVGProps<SVGSVGElement>>;
  readonly id: SidePanelAppTab;
  /** Opens the entry while the list has focus. */
  readonly letter: string;
}

/** What the panel remembers for one organization and brand. Never any data. */
export interface SidePanelScopeState {
  /** The tab in front, or `null` for the list of tabs to open. */
  readonly activeTab: SidePanelAppTab | null;
  readonly isOpen: boolean;
  readonly tabs: readonly SidePanelAppTab[];
}

/**
 * What sits beside the conversation: a creative tool opened from it, or the
 * open project's own output. It takes the Details tab.
 */
export interface SidePanelTool {
  /** The node an open project draws its output into. */
  readonly body?: HTMLElement;
  readonly key: string;
  readonly label: string;
  /** Absent for a project's own output: its tab stays, closing hides it. */
  readonly onClose?: () => void;
}

export interface SidePanelContextValue {
  /** The tab on screen, or `null` while the list of tabs to open shows. */
  readonly activeTab: SidePanelTab | null;
  /** Whether this page has a panel, or anything to put in it. */
  readonly canOpen: boolean;
  readonly close: () => void;
  readonly closeTab: (tab: SidePanelTab) => void;
  /** Name of the Details tab. */
  readonly detailsLabel: string | null;
  /** Empty where only Details exists (Admin). */
  readonly entries: readonly SidePanelEntry[];
  readonly isFullWidth: boolean;
  readonly isOpen: boolean;
  readonly open: () => void;
  /** Opens a tab, or brings the open one forward. */
  readonly openTab: (tab: SidePanelTab) => void;
  /** Identifies the organization and brand the tabs belong to. */
  readonly scopeKey: string;
  readonly setTopbarSlot: (element: HTMLElement | null) => void;
  readonly setTool: (tool: SidePanelTool | null) => void;
  /** The list takes focus when a person asked for it, not after a reload. */
  readonly shouldFocusList: boolean;
  readonly showList: () => void;
  readonly tabs: readonly SidePanelTab[];
  readonly toggle: () => void;
  readonly toggleFullWidth: () => void;
  /** The top bar's toggle, where focus goes when the panel closes. */
  readonly toggleRef: RefObject<HTMLButtonElement | null>;
  readonly tool: SidePanelTool | null;
  /** Where the page's conversation puts its title, after the breadcrumb. */
  readonly topbarSlot: HTMLElement | null;
}

export interface ConversationOutputPageProps {
  /** The open project's output, shown in the side panel. */
  readonly children: ReactNode;
}

export interface SidePanelProviderProps {
  readonly children: ReactNode;
  readonly isAdmin: boolean;
  /** The page is in the workspace shell, which hosts the panel. */
  readonly isHosted: boolean;
}

export interface SidePanelFrameProps {
  /** The tabs' content. */
  readonly children: ReactNode;
}

export interface SidePanelChatProps {
  readonly activeThreadId?: string | null;
  /** The node the conversation renders into. */
  readonly body: HTMLElement | null;
  readonly isThreadListLoading: boolean;
  readonly onNewThread: () => void;
  readonly onOpenFullPage: () => void;
  readonly onSelectThread: (threadId: string) => void;
  readonly threads: readonly AgentDockThreadOption[];
}

export interface SidePanelListProps {
  /** The rows, once there are any. */
  readonly children: ReactNode;
  readonly emptyTitle: string;
  readonly isEmpty: boolean;
  readonly isError: boolean;
  readonly isLoading: boolean;
  readonly onRetry: () => void;
  /** Loading placeholder in the shape of the list; rows by default. */
  readonly skeleton?: ReactNode;
  /** The page with the whole list. */
  readonly viewAll: { readonly href: string; readonly label: string };
}

/** A character, location, style or prop, as the panel shows it. */
export interface ReferenceDetailsProps {
  /** Who may use it; only characters are shared. */
  readonly availability?: ReactNode;
  /** The character whose generated assets to show. */
  readonly characterId?: string;
  readonly coverIngredientId?: string | null;
  readonly description?: string | null;
  readonly handle?: string | null;
  readonly label: string;
  readonly onManageAvailability?: () => void;
  /** Absent for a person who may not manage the references. */
  readonly onManageReferences?: () => void;
  readonly referenceIngredientIds: readonly string[];
}
