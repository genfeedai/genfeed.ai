import { router } from 'expo-router';
import { AppState, Linking } from 'react-native';
import { getNotificationRoute } from '@/hooks/get-notification-route';
import { notificationInboxService } from '@/services/api/notification-inbox.service';
import { notificationsService } from '@/services/notifications.service';
import { sentryService } from '@/services/sentry.service';

function reportError(error: unknown) {
  sentryService.captureException(error as Error, {
    context: 'push_notifications',
  });
}

export function clearPushBadge(): void {
  void notificationsService.setBadgeCount(0).catch(reportError);
}

/**
 * Runs while a user is signed in: links this phone to them, keeps the app icon
 * badge at their unread count, and opens what a tapped notification is about.
 * Start it once the first signed-in screen is showing; the phone holds on to
 * the tap that launched the app until then.
 */
export function startPushSession(
  getToken: () => Promise<string | null>,
): () => void {
  const controller = new AbortController();
  const { signal } = controller;

  const withToken = (action: (token: string) => Promise<void>) => {
    void getToken()
      .then((token) => (token && !signal.aborted ? action(token) : undefined))
      .catch(reportError);
  };
  const setBadge = async (unread: Promise<number>) => {
    const count = await unread;
    if (!signal.aborted) await notificationsService.setBadgeCount(count);
  };
  const syncBadge = () =>
    withToken((token) => setBadge(notificationInboxService.countUnread(token)));
  const refresh = () => {
    withToken((token) => notificationsService.registerDevice(token, signal));
    syncBadge();
  };

  refresh();
  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active') refresh();
  });
  const stopReceiving = notificationsService.onReceived(syncBadge);
  const stopTaps = notificationsService.onTapped((data) => {
    const route = getNotificationRoute(data.topic);
    if (route && 'url' in route) {
      void Linking.openURL(route.url).catch(reportError);
    } else {
      router.push(route?.path ?? '/notifications');
    }

    const { notificationId } = data;
    if (typeof notificationId === 'string') {
      withToken((token) =>
        setBadge(notificationInboxService.markRead(token, notificationId)),
      );
    }
  });

  return () => {
    controller.abort();
    appState.remove();
    stopReceiving();
    stopTaps();
  };
}
