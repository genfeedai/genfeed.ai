import type { SocialInboxSyncRealtimeEvent } from '@genfeedai/contracts/interfaces';

export interface UseMessagesRealtimeParams {
  /**
   * Reloads the inbox. Gets the `performance.now()` time the newest event it
   * answers was received, so a reload already made since then can be skipped.
   */
  readonly onRefresh: (eventReceivedAt: number) => void | Promise<void>;
  /** Called when a background inbox sync job ends, so the screen can show its result. */
  readonly onSyncResult?: (event: SocialInboxSyncRealtimeEvent) => void;
  readonly organizationId?: string;
}
