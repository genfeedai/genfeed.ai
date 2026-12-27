import type {
  AgentApiService,
  AgentThread,
  AgentThreadShare,
} from '@genfeedai/agent';
import type { AgentThreadOwnerFilter } from '@genfeedai/contracts/enums';
import type { IAgentThreadGeneratedAsset } from '@genfeedai/contracts/interfaces';
import type { ThreadListStatus } from '@genfeedai/props/ui/lists/thread-list.props';
import type { Dispatch, SetStateAction } from 'react';
import type { AgentThreadListPaging } from '@/components/workspace-shell/props/agent-thread-directory.props';

/** The part of the agent API the Threads panel reads and writes. */
export type AgentThreadsPanelApi = Pick<
  AgentApiService,
  | 'createAgentHandoff'
  | 'createThreadShare'
  | 'deleteThreadShare'
  | 'getMessagesPage'
  | 'getThreadShares'
>;

/** The part of the agent API the hand-off dialog writes. */
export type AgentThreadHandoffApi = Pick<AgentApiService, 'createAgentHandoff'>;

/**
 * Who a thread is shared with, and whether the server has confirmed it. Only
 * a `ready` list may be read as the thread's access; an empty list in any
 * other state means nothing about it.
 */
export interface AgentThreadAccess {
  shares: readonly AgentThreadShare[];
  /** `unverified`: a change was made but the readback failed. */
  status: 'failed' | 'loading' | 'ready' | 'unverified';
}

/** An active organization member, as the share dialog and author labels need. */
export interface AgentThreadMember {
  avatarUrl: string | null;
  /** The brands the viewer can see this member on. */
  brandIds: string[];
  name: string;
  /** The member's role key; owners and administrators reach every brand. */
  roleKey?: string | null;
  roleLabel: string | null;
  userId: string;
}

/** The part of a brand a thread row shows. */
interface AgentThreadBrand {
  id: string;
  label?: string | null;
  logoUrl?: string | null;
}

export interface NewThreadButtonProps {
  /** The new thread's page. Leave out where `onOpen` starts one in place. */
  href?: string;
  /** That page is on screen. */
  isActive?: boolean;
  onOpen?: VoidFunction;
}

export interface AgentThreadsPanelProps {
  apiService: AgentThreadsPanelApi;
  /**
   * The assistant's own page; its row is pinned above the threads. Leave out
   * where there is no assistant.
   */
  assistantHref?: string;
  /** The assistant is the conversation on screen. */
  isAssistantOpen?: boolean;
  /** The new thread's page, for a link in place of `onNewThread`. */
  newThreadHref?: string;
  /** The new thread's page is on screen. */
  isNewThreadOpen?: boolean;
  /**
   * The workspace's current brand (the topbar's). The list shows only that
   * brand's threads and offers no filter of its own; leave out to list all.
   */
  brandId?: string | null;
  /** Their logos stand in for a thread that made words only. */
  brands?: readonly AgentThreadBrand[];
  /**
   * Where a row links to. With `onOpenThread`, a plain click calls that
   * instead; a modified click (new tab) always follows this link.
   */
  getThreadHref: (threadId: string) => string;
  isLoading?: boolean;
  /** The threads could not be read. Needs `onRetryLoad`. */
  hasLoadFailed?: boolean;
  onRetryLoad?: () => void;
  /** Reaches the threads not loaded yet. Leave out when `threads` is complete. */
  paging?: AgentThreadListPaging;
  /** The thread on screen; its row is marked as the current one. */
  openThreadId?: string | null;
  onOpenThread?: (threadId: string) => void;
  /** Threads marked done that the list above may not carry. */
  resolvedThreads?: readonly AgentThread[];
  /** More resolved threads exist than `resolvedThreads` carries. */
  hasMoreResolved?: boolean;
  isLoadingMoreResolved?: boolean;
  /** The first read of the resolved threads is still running. */
  isLoadingResolved?: boolean;
  /** Starts a new thread. Leave out to hide the button. */
  onNewThread?: () => void;
  /** Loads the next page of resolved threads. Leave out to hide the action. */
  onLoadMoreResolved?: () => void | Promise<void>;
  /** Threads with a resolve or reopen in flight. */
  pendingThreadIds?: ReadonlySet<string>;
  /** Marks a thread resolved. Leave out to hide the action. */
  onResolveThread?: (threadId: string) => void | Promise<void>;
  onReopenThread?: (threadId: string) => void | Promise<void>;
  threads: readonly AgentThread[];
}

export interface AgentThreadDialogRequest {
  kind: 'handoff' | 'share';
  threadId: string;
}

/** What the list shows, with the account's data handed in. */
/** The threads picked for one action on all of them. */
export interface AgentThreadSelection {
  /** Where a range pick starts: the thread picked last. */
  anchorId: string | null;
  ids: ReadonlySet<string>;
}

export interface AgentThreadsPanelViewProps
  extends Omit<AgentThreadsPanelProps, 'apiService'> {
  /** Names the owner of a thread that is shared with the viewer. */
  membersById?: ReadonlyMap<string, AgentThreadMember>;
  /** Opens a thread's share or hand-off dialog. */
  onOpenDialog?: (request: AgentThreadDialogRequest) => void;
  onOwnerFilterChange: (filter: AgentThreadOwnerFilter) => void;
  onSelectionChange?: Dispatch<SetStateAction<AgentThreadSelection>>;
  ownerFilter: AgentThreadOwnerFilter;
  selection?: AgentThreadSelection;
}

export interface AgentThreadShareActionDialogProps {
  apiService: AgentThreadsPanelApi;
  isMembersFailed: boolean;
  isMembersLoading: boolean;
  members: readonly AgentThreadMember[];
  onClose: () => void;
  onRetryMembers: () => void;
  thread: AgentThread;
}

export interface AgentThreadsLoadFailedProps {
  onRetry?: VoidFunction;
}

export interface AgentThreadsLoadMoreProps {
  isLoading: boolean;
  label: string;
  onLoadMore: VoidFunction;
}

export interface AgentThreadPictureProps {
  isCompact?: boolean;
  brand?: AgentThreadBrand;
  /** Marked on the picture while it runs, needs the person or has failed. */
  status: ThreadListStatus;
  thread: AgentThread;
  /** The title the row shows; its initials stand in for a missing picture. */
  title: string;
}

export interface AgentThreadMosaicProps {
  assets: readonly IAgentThreadGeneratedAsset[];
  /** Everything the thread made; what the tiles leave out is a "+N". */
  count: number;
}

export interface AgentThreadVideoStillProps {
  durationSeconds?: number;
  url: string;
}

export interface AgentThreadTimeProps {
  value: AgentThread['updatedAt'];
}
