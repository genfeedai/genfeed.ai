import type { AgentApiService } from '@genfeedai/agent';
import type { ReactNode } from 'react';
import type { ThreadResolutionState } from '@/features/agents/props/thread-resolution.props';

/** The one thread list the sidebar and the agent page both read. */
export interface AgentThreadDirectory {
  /** Null until the session is known, and for a signed-out visitor. */
  agentApiService: AgentApiService | null;
  buildThreadHref: (threadId: string) => string;
  /** The first page of active threads has not arrived yet. */
  isLoading: boolean;
  /**
   * The conversation the agent page showed last in this organization, or null.
   * It outlives the page, so another page can lead back to it.
   */
  lastConversationHref: string | null;
  resolution: ThreadResolutionState;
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
