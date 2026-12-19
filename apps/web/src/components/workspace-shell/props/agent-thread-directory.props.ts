import type { AgentApiService } from '@genfeedai/agent';
import type { ReactNode, RefObject } from 'react';
import type { ThreadResolutionState } from '@/features/agents/props/thread-resolution.props';

/** The one thread list the sidebar and the agent page both read. */
export interface AgentThreadDirectory {
  /** Null until the session is known, and for a signed-out visitor. */
  agentApiService: AgentApiService | null;
  buildThreadHref: (threadId: string) => string;
  /** The first page of active threads has not arrived yet. */
  isLoading: boolean;
  resolution: ThreadResolutionState;
  /**
   * The conversation the agent page showed last. It outlives the page, so the
   * next one can tell a switched conversation from a first open.
   */
  shownConversationRef: RefObject<string | null>;
}

export interface AgentThreadDirectoryProviderProps {
  agentApiService: AgentApiService | null;
  children: ReactNode;
  /**
   * The workspace shell already loads the active threads where it is mounted.
   * Everywhere else (settings, admin) the sidebar has to ask for them.
   */
  shouldLoadThreads: boolean;
}
