import type {
  SocialInboxRealtimeEvent,
  SocialInboxSyncRealtimeEvent,
} from '@genfeedai/contracts/interfaces';
import { useSocketManager } from '@hooks/utils/use-socket-manager/use-socket-manager';
import { WebSocketPaths } from '@utils/network/websocket.util';
import { useCallback, useEffect, useRef } from 'react';
import type {
  MessagesRealtimeBatch,
  UseMessagesRealtimeParams,
} from '@/features/messages/props/messages-realtime.props';
import { captureMessagesSurfaceEvent } from './messages-surface-telemetry';

type MessagesConnectionState =
  | 'connected'
  | 'connecting'
  | 'offline'
  | 'reconnecting';

type MessagesRealtimeEvent =
  | SocialInboxRealtimeEvent
  | SocialInboxSyncRealtimeEvent;

function isSyncResultEvent(
  event: MessagesRealtimeEvent | undefined,
): event is SocialInboxSyncRealtimeEvent {
  return event?.kind === 'sync-completed' || event?.kind === 'sync-failed';
}

function isConversationEvent(
  event: MessagesRealtimeEvent | undefined,
): event is SocialInboxRealtimeEvent {
  return (
    event !== undefined &&
    'conversationId' in event &&
    typeof event.conversationId === 'string' &&
    (event.kind === 'conversation-updated' ||
      event.kind === 'message-created' ||
      event.kind === 'message-updated')
  );
}

function emptyBatch(): MessagesRealtimeBatch {
  return { events: [], isInboxWide: false, receivedAt: 0 };
}

export function useMessagesRealtime({
  onRefresh,
  onSyncResult,
  organizationId,
}: UseMessagesRealtimeParams): MessagesConnectionState {
  const { connectionState, isReady, subscribe } = useSocketManager();
  const previousConnectionState = useRef<MessagesConnectionState | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The events received since the last refresh, answered together.
  const pendingBatch = useRef<MessagesRealtimeBatch>(emptyBatch());
  // Latest values, read by the long-lived subscription below so that a
  // connection-state change does not resubscribe and drop a pending refresh.
  const latestRefresh = useRef(onRefresh);
  latestRefresh.current = onRefresh;
  const latestSyncResult = useRef(onSyncResult);
  latestSyncResult.current = onSyncResult;
  const latestConnectionState = useRef(connectionState);
  latestConnectionState.current = connectionState;

  const refresh = useCallback((batch: MessagesRealtimeBatch) => {
    captureMessagesSurfaceEvent({
      action: 'realtime-refresh',
      connectionState: latestConnectionState.current,
      outcome: 'started',
    });
    Promise.resolve(latestRefresh.current(batch)).catch(() => {
      captureMessagesSurfaceEvent({
        action: 'realtime-refresh',
        connectionState: latestConnectionState.current,
        outcome: 'failed',
      });
    });
  }, []);

  // use-effect-audit: ignore timer outside React
  useEffect(() => {
    if (!organizationId || !isReady) {
      return;
    }

    const scheduleRefresh = () => {
      if (refreshTimer.current) {
        clearTimeout(refreshTimer.current);
      }
      refreshTimer.current = setTimeout(() => {
        refreshTimer.current = null;
        const batch = pendingBatch.current;
        pendingBatch.current = emptyBatch();
        refresh(batch);
      }, 250);
    };
    const unsubscribe = subscribe<MessagesRealtimeEvent | undefined>(
      WebSocketPaths.socialInbox(organizationId),
      (event) => {
        if (isSyncResultEvent(event)) {
          latestSyncResult.current?.(event);
          // A failed sync changed nothing.
          if (event.kind === 'sync-failed') {
            return;
          }
        }
        const pending = pendingBatch.current;
        pendingBatch.current = isConversationEvent(event)
          ? {
              ...pending,
              events: [...pending.events, event],
              receivedAt: performance.now(),
            }
          : { ...pending, isInboxWide: true, receivedAt: performance.now() };
        scheduleRefresh();
      },
    );

    return () => {
      unsubscribe();
      pendingBatch.current = emptyBatch();
      if (refreshTimer.current) {
        clearTimeout(refreshTimer.current);
        refreshTimer.current = null;
      }
    };
  }, [isReady, organizationId, refresh, subscribe]);

  // use-effect-audit: ignore reports to analytics, an external system
  useEffect(() => {
    const previous = previousConnectionState.current;
    previousConnectionState.current = connectionState;

    if (
      connectionState === 'connected' &&
      (previous === 'offline' || previous === 'reconnecting')
    ) {
      // Events may have been missed while offline: nothing earlier covers them.
      refresh({
        events: [],
        isInboxWide: true,
        receivedAt: performance.now(),
      });
    }
  }, [connectionState, refresh]);

  return connectionState;
}
