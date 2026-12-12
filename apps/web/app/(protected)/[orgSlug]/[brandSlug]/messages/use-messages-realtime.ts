import type {
  SocialInboxRealtimeEvent,
  SocialInboxSyncRealtimeEvent,
} from '@genfeedai/contracts/interfaces';
import { useSocketManager } from '@hooks/utils/use-socket-manager/use-socket-manager';
import { WebSocketPaths } from '@utils/network/websocket.util';
import { useCallback, useEffect, useRef } from 'react';
import type { UseMessagesRealtimeParams } from '@/features/messages/props/messages-realtime.props';
import { captureMessagesSurfaceEvent } from './messages-surface-telemetry';

type MessagesConnectionState =
  | 'connected'
  | 'connecting'
  | 'offline'
  | 'reconnecting';

function isSyncResultEvent(
  event: SocialInboxRealtimeEvent | SocialInboxSyncRealtimeEvent | undefined,
): event is SocialInboxSyncRealtimeEvent {
  return event?.kind === 'sync-completed' || event?.kind === 'sync-failed';
}

export function useMessagesRealtime({
  onRefresh,
  onSyncResult,
  organizationId,
}: UseMessagesRealtimeParams): MessagesConnectionState {
  const { connectionState, isReady, subscribe } = useSocketManager();
  const previousConnectionState = useRef<MessagesConnectionState | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEventAt = useRef(0);
  // Latest values, read by the long-lived subscription below so that a
  // connection-state change does not resubscribe and drop a pending refresh.
  const latestRefresh = useRef(onRefresh);
  latestRefresh.current = onRefresh;
  const latestSyncResult = useRef(onSyncResult);
  latestSyncResult.current = onSyncResult;
  const latestConnectionState = useRef(connectionState);
  latestConnectionState.current = connectionState;

  const refresh = useCallback((eventReceivedAt: number) => {
    captureMessagesSurfaceEvent({
      action: 'realtime-refresh',
      connectionState: latestConnectionState.current,
      outcome: 'started',
    });
    Promise.resolve(latestRefresh.current(eventReceivedAt)).catch(() => {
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
        refresh(lastEventAt.current);
      }, 250);
    };
    const unsubscribe = subscribe<
      SocialInboxRealtimeEvent | SocialInboxSyncRealtimeEvent
    >(WebSocketPaths.socialInbox(organizationId), (event) => {
      lastEventAt.current = performance.now();
      if (isSyncResultEvent(event)) {
        latestSyncResult.current?.(event);
      }
      scheduleRefresh();
    });

    return () => {
      unsubscribe();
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
      refresh(performance.now());
    }
  }, [connectionState, refresh]);

  return connectionState;
}
