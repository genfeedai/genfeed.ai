import type { ReactNode } from 'react';

/** What a page can hand the agent dock's composer: one canonical record. */
export interface AgentDockContentReference {
  /** The brand the record belongs to; the shell stamps its binding if absent. */
  readonly brandId?: string;
  readonly contentTitle: string;
  readonly contentType: string;
  readonly id: string;
  readonly kind: 'ingredient' | 'post';
  readonly thumbnailUrl?: string;
}

/**
 * Registered by the workspace shell while it can host the dock: puts the
 * reference on the dock composer's draft and opens the dock.
 */
export type AgentDockAttachHandler = (
  reference: AgentDockContentReference,
) => void;

export interface AgentDockContextValue {
  /**
   * Attaches a record to the dock composer and opens the dock. Returns `false`
   * when no dock can host it (on `/agent`, or outside the workspace shell), so
   * the caller can fall back to the full conversation.
   */
  readonly attachContent: (reference: AgentDockContentReference) => boolean;
  /** This route offers Chat in the side panel (never on `/agent`). */
  readonly isAvailable: boolean;
  /** Chat is the tab on screen. */
  readonly isOpen: boolean;
  readonly open: () => void;
  readonly registerAttachHandler: (
    handler: AgentDockAttachHandler,
  ) => () => void;
}

/** One row in the dock's thread menu. */
export interface AgentDockThreadOption {
  readonly id: string;
  readonly title: string;
}

/** The real conversation list shown in the History view. */
export interface AgentDockHistoryProps {
  readonly activeThreadId?: string | null;
  readonly isThreadListLoading?: boolean;
  readonly onSelectThread?: (threadId: string) => void;
  readonly threads?: readonly AgentDockThreadOption[];
}

export interface AgentDockBodyOutletProps {
  /** The dock's single body node; the conversation stays rendered into it. */
  readonly body: HTMLElement;
}

export interface AgentDockProviderProps {
  readonly children: ReactNode;
  readonly isAvailable: boolean;
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly onOpen: () => void;
}

export interface AgentDockProps {
  /** The node the conversation renders into; `AgentDockBodyOutlet` places it. */
  readonly body: HTMLElement | null;
  /** The conversation; `null` until the dock has been opened once. */
  readonly children: ReactNode;
  /** Receives the composer slot; `undefined` while an overlay owns the composer. */
  readonly composerSlotRef?: (element: HTMLElement | null) => void;
  /** Chat is the tab on screen. */
  readonly isOpen: boolean;
  readonly onClose: () => void;
  /** Organization and brand scope for the conversation, plus page context chips. */
  readonly scopeControls?: ReactNode;
}
