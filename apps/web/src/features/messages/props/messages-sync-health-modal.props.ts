import type { SocialInboxSyncRealtimeEvent } from '@genfeedai/contracts/interfaces';

export interface MessagesSyncHealthModalProps {
  readonly isOpen: boolean;
  readonly isSyncing: boolean;
  readonly onClose: () => void;
  readonly onSync: () => void;
  readonly syncError: string | null;
  readonly syncEvents: readonly SocialInboxSyncRealtimeEvent[];
  readonly syncNotice: string | null;
}
