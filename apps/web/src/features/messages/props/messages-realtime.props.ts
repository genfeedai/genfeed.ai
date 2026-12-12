import type {
  SocialInboxRealtimeEvent,
  SocialInboxSyncRealtimeEvent,
} from '@genfeedai/contracts/interfaces';

/** The realtime events received in one debounce window. */
export interface MessagesRealtimeBatch {
  /** Conversation events of the window, in arrival order. */
  readonly events: readonly SocialInboxRealtimeEvent[];
  /**
   * Whether anything in the inbox may have changed: a sync finished, the
   * connection came back, or an event named no conversation.
   */
  readonly isInboxWide: boolean;
  /** When the window's newest event was received (`performance.now()`). */
  readonly receivedAt: number;
}

/** What a realtime batch makes the inbox fetch again. */
export interface MessagesRealtimePlan {
  /** Reload the inbox list page: rows may have moved, entered or left it. */
  readonly isListReload: boolean;
  /** Refetch the open conversation and its transcript. */
  readonly isThreadRefresh: boolean;
  /** Shown conversations to refetch and replace in place. */
  readonly rowIds: readonly string[];
}

export interface UseMessagesRealtimeParams {
  /**
   * Answers a batch of realtime events. The batch's `receivedAt` lets a
   * reload made since then be skipped.
   */
  readonly onRefresh: (batch: MessagesRealtimeBatch) => void | Promise<void>;
  /** Called when a background inbox sync job ends, so the screen can show its result. */
  readonly onSyncResult?: (event: SocialInboxSyncRealtimeEvent) => void;
  readonly organizationId?: string;
}
