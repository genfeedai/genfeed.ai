import type { ConversationComposerSendOptions } from '@genfeedai/agent/models/conversation-composer.model';
import type { ReactNode } from 'react';
import type { AgentStartTechnique } from '@/features/agents/props/agent-start-screen.props';

export interface SignedOutShellProps {
  children: ReactNode;
}

export interface SignedOutThreadProps {
  /** From the public workflow catalog, picked on the server. */
  techniques: readonly AgentStartTechnique[];
}

export interface SignedOutAccountContextValue {
  /** Opens sign-in with everything typed so far. */
  onSignIn: () => void;
  /** Carries the id of the message this visitor sent, if any. */
  signInHref: string;
  /** Left out in the desktop app, where accounts start in the browser. */
  signUpHref?: string;
}

/** A message sent before sign-in. It lives in this browser only. */
export interface SignedOutMessage {
  content: string;
  createdAt: string;
  id: string;
}

export interface SignedOutSidebarProps {
  /** Read by AppLayout: the width this column folds to. */
  collapsedSidebarWidth?: number;
  /** Set by AppLayout while the menu is open: what goes on top of it. */
  header?: ReactNode;
  /** Set by AppLayout: the menu is closed and only the rail shows. */
  isCollapsed?: boolean;
  isNewThreadOpen: boolean;
  /** Set by AppLayout in the phone drawer only. */
  onClose?: () => void;
  onNewThread: () => void;
}

export interface SignedOutThreadContextValue {
  messages: readonly SignedOutMessage[];
  onDraftChange: (draft: string) => void;
  onSend: (message: string, options?: ConversationComposerSendOptions) => void;
}
