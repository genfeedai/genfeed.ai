import type { ICredential } from '@genfeedai/contracts/interfaces';
import type { SocialConversationModel } from '@genfeedai/models/social/social-conversation.model';
import type { SocialMessagesService } from '@genfeedai/services/social/messages.service';
import type { MessagesSurface } from '@/props/messages/messages-conversation-sidebar.props';

export interface UseMessagesActionsParams {
  readonly canAttachReferences: boolean;
  readonly canWrite: boolean;
  readonly syncCredentials: readonly Pick<ICredential, 'id' | 'platform'>[];
  /** Which inbox surface is open — decides what a sync actually sweeps. */
  readonly conversationType: MessagesSurface;
  readonly getMessagesService: () => Promise<SocialMessagesService>;
  /**
   * Whether inbox realtime events are arriving. While they are, a finished
   * sync job refreshes the inbox itself, so Sync does not reload it as well.
   */
  readonly isRealtimeConnected: boolean;
  readonly loadConversations: (signal?: AbortSignal) => Promise<void>;
  /** Filter scope sent to `PATCH /messages/read-all`. */
  readonly markAllReadFilter?: {
    allBrands?: boolean;
    brandId?: string;
    conversationType?: string;
    credentialId?: string;
    platform?: string;
  };
  /** A reply or resolve zeroed a thread's unread state server-side. */
  readonly onInboxReadStateChange?: () => void;
  readonly onLoadError?: (message: string | null) => void;
  readonly refreshSelectedThread: () => Promise<void>;
  readonly selectedConversation: SocialConversationModel | null;
  readonly selectedId: string | null;
}
