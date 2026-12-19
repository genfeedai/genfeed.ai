import type { AgentApiService } from '@genfeedai/agent';
import type { ReactNode } from 'react';
import type { ThreadResolutionState } from '@/features/agents/props/thread-resolution.props';

/** One ask for further pages of active threads. */
export interface ThreadListRequest {
  /** Stop once a thread of this brand arrived; null accepts any brand. */
  brandId: string | null;
  /** Read every page that is left. */
  isAll: boolean;
}

type LoadMoreThreads = (brandId: string | null) => void;

/** How a list of the active threads reaches the ones not loaded yet. */
export interface AgentThreadListPaging {
  /** Active threads exist past the ones loaded so far. */
  hasMore: boolean;
  isLoadingMore: boolean;
  /** Reads every page that is left, so a search covers all threads. */
  loadAll: VoidFunction;
  /** Reads on until the brand (or, with null, any brand) has another thread. */
  loadMore: LoadMoreThreads;
}

export interface ThreadListPages {
  hasLoadFailed: boolean;
  isLoadingFirstPage: boolean;
  paging: AgentThreadListPaging;
  retryLoad: VoidFunction;
}

/** The one thread list the sidebar and the agent page both read. */
export interface AgentThreadDirectory {
  /** Null until the session is known, and for a signed-out visitor. */
  agentApiService: AgentApiService | null;
  buildThreadHref: (threadId: string) => string;
  /** A page of active threads could not be read; `retryLoad` asks again. */
  hasLoadFailed: boolean;
  /** The first page of active threads has not arrived yet. */
  isLoading: boolean;
  /**
   * The conversation the agent page showed last in this organization, or null.
   * It outlives the page, so another page can lead back to it.
   */
  lastConversationHref: string | null;
  paging: AgentThreadListPaging;
  resolution: ThreadResolutionState;
  retryLoad: () => void;
}

export interface AgentThreadDirectoryProviderProps {
  agentApiService: AgentApiService | null;
  children: ReactNode;
}
