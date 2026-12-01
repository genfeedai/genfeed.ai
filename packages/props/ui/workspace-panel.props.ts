import type {
  ContextSidebarContextValue,
  ContextSidebarOutletProps,
} from './context-sidebar.props';

export type WorkspacePanelTab =
  | 'agent'
  | 'details'
  | 'history'
  | 'notifications';

/**
 * What the workspace shell hands the topbar so its Notifications, Chat and
 * Context toggles drive the one side panel. Chat covers the conversation and
 * its History. Closing is the active toggle pressed again: the panel has no
 * close control of its own.
 */
export interface WorkspacePanelControls {
  /** The view on screen, or `null` while the panel is closed. */
  readonly activeView: WorkspacePanelTab | null;
  /** Context always has something to show where the agent hosts the panel. */
  readonly canShowContext: boolean;
  readonly close: () => void;
  /**
   * The dock is open but the panel shows nothing (its Context tab lost the
   * page's selection). Opening or toggling the dock then brings Chat forward.
   */
  readonly isOpenButHidden?: boolean;
  readonly selectView: (view: WorkspacePanelTab) => void;
}

export interface WorkspacePanelHeaderProps {
  readonly activeView: WorkspacePanelTab;
  readonly hasAgent: boolean;
  readonly onNewThread?: () => void;
  /** Absent while the Agent app is not released: there is no full page to open. */
  readonly onOpenFullPage?: () => void;
  readonly onSelectView: (view: WorkspacePanelTab) => void;
}

export interface WorkspaceAgentContextProps {
  readonly contextSidebar?: ContextSidebarContextValue | null;
  readonly target?: ContextSidebarOutletProps['target'];
}
