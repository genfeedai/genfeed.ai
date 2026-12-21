import type { ReactNode, Ref } from 'react';

export interface AgentOutputTabDefinition {
  readonly content: ReactNode;
  readonly id: string;
  readonly label: string;
}

/**
 * A third pane beside the output for what the output produces: a preview, a
 * render, the final file. It docks on wide screens only; below that the page
 * keeps its own inline version, so nothing is lost on a laptop or phone.
 */
interface AgentOutputPreviewDefinition {
  readonly content: ReactNode;
  readonly label: string;
}

interface AgentOutputLayoutLabels {
  readonly agent: string;
  readonly collapseOutput: string;
  readonly expandOutput: string;
  readonly output: string;
  /** Accessible name of the draggable divider between the two panes. */
  readonly resizePanes: string;
}

export interface AgentOutputLayoutProps {
  /**
   * The view of `tabs` that is showing. The first is the page output. There is
   * no tab strip: the page, the topbar's Context icon or a header control
   * chooses the view.
   */
  readonly activeTabId: string;
  /** The agent pane body: transcript and composer. */
  readonly agent: ReactNode;
  /**
   * Title and thread actions above the agent pane body. Leave out for a bare
   * conversation with no header above it.
   */
  readonly agentHeader?: ReactNode;
  readonly className?: string;
  /** Page-specific actions in a slim bar above the output pane. */
  readonly headerActions?: ReactNode;
  /**
   * Adds a button that hides the agent so the output fills the page, and
   * brings it back. The agent stays mounted, so a draft or stream survives.
   */
  readonly isOutputExpandable?: boolean;
  /**
   * Lets the page own the expanded state from a control outside the layout
   * (the top bar's expand icon). Set, it wins over the output header's own
   * expand icon, which a page that sets it leaves out.
   */
  readonly isOutputExpanded?: boolean;
  /** The panes run up behind the shell's top bar, so each is a full column. */
  readonly isFullHeight?: boolean;
  readonly labels: AgentOutputLayoutLabels;
  /**
   * The pane shown below `xl`, for a page that switches panes from its own
   * control. Set, the layout draws no Agent / Output switch.
   */
  readonly narrowView?: 'agent' | 'output';
  /** The output pane's element, for a page that follows its width. */
  readonly outputPaneRef?: Ref<HTMLElement>;
  /** Docked third pane, shown from the `2xl` breakpoint. */
  readonly preview?: AgentOutputPreviewDefinition;
  /**
   * Where the split is remembered in this browser. Leave out so every app
   * shares the one split; the divider between the agent and the output is
   * always draggable.
   */
  readonly resizeStorageKey?: string;
  readonly tabs: readonly AgentOutputTabDefinition[];
}

/**
 * What the workspace shell hands a page that renders `AgentOutputShell`: the
 * master conversation and the shell-owned tabs. Published only on routes the
 * shell has opted out of the dock for.
 */
export interface AgentOutputHostValue {
  /** The conversation, shown when the page does not bring its own agent. */
  readonly agent: ReactNode;
  readonly agentTitle?: string;
  readonly contextPanel: ReactNode;
  /** Context is showing in the output pane, opened from the topbar's icon. */
  readonly isContextOpen: boolean;
  /** Back to the page's own view, for example when a thread chip is opened. */
  readonly onCloseContext: () => void;
  /** Brings Context forward, for a record the operator just picked. */
  readonly onOpenContext: () => void;
  readonly onNewThread: () => void;
  /** Absent while the Agent app is not released: there is no full page to open. */
  readonly onOpenFullPage?: () => void;
  readonly threadsPanel: ReactNode;
}

export interface AgentOutputShellProps {
  /**
   * The page's own agent pane. Leave out for the shell's conversation; a page
   * whose agent is not the master thread yet (a run's own change requests)
   * supplies it here.
   */
  readonly agent?: ReactNode;
  readonly agentTitle?: string;
  /** The page output. */
  readonly children: ReactNode;
  readonly headerActions?: ReactNode;
  /** Lets the operator hide the agent to see the output full size. */
  readonly isOutputExpandable?: boolean;
  /** Tab label for the page output. Defaults to "Output". */
  readonly outputLabel?: string;
  /** Docked third pane for the output's preview or final result. */
  readonly preview?: AgentOutputPreviewDefinition;
}

export interface AgentThreadListLayoutProps {
  /** The conversation pane body: transcript and composer. */
  readonly conversation: ReactNode;
  /**
   * Which conversation the pane shows. Below `xl` one pane shows at a time, and
   * a new key (another thread) brings the conversation forward again.
   */
  readonly conversationKey: string;
  readonly labels: {
    readonly conversation: string;
    readonly threads: string;
  };
  /** The thread list, grouped by state, in the left column. */
  readonly list: ReactNode;
}
