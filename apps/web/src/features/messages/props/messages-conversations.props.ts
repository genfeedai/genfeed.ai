import type {
  SocialInboxQuery,
  SocialInboxSyncRealtimeEvent,
} from '@genfeedai/contracts/interfaces';

import type { SocialMessagesService } from '@genfeedai/services/social/messages.service';

export interface UseMessagesConversationsParams {
  readonly getMessagesService: () => Promise<SocialMessagesService>;
  readonly onSyncResult?: (event: SocialInboxSyncRealtimeEvent) => void;
  /** Called after the inbox's read state may have changed (thread read, realtime refresh). */
  readonly onUnreadStateChange?: () => void;
  /** Null until the inbox scope is known; nothing loads until then. */
  readonly query: SocialInboxQuery | null;
  /** The conversation the address names; it changes on Back or an in-app link. */
  readonly requestedConversationId: string | null;
  readonly scopedOrganizationId?: string;
}

/**
 * The newest inbound sequence the loaded transcript is known to contain for a
 * conversation. Read receipts acknowledge only this cursor, never the
 * sequence a receipt response or a conversation refresh reports.
 */
export interface MessagesAcknowledgeableCursor {
  readonly conversationId: string;
  readonly inboundSequence: number;
}

/** Which parts of the inbox a refresh refetches. */
export interface MessagesInboxRefreshParts {
  /** The conversation list page. */
  readonly isList: boolean;
  /** The open conversation and its transcript. */
  readonly isThread: boolean;
}
