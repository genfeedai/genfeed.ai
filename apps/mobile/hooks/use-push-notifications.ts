import { useRouter, useSegments } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import { useMobileAuth } from '@/contexts/auth-context';
import { getNotificationRoute } from '@/hooks/get-notification-route';
import { notificationInboxService } from '@/services/api/notification-inbox.service';
import { notificationsService } from '@/services/notifications.service';
import { sentryService } from '@/services/sentry.service';

interface NotificationTap {
  id: string;
  notificationId: string | null;
  topic: unknown;
}

function reportError(error: unknown) {
  sentryService.captureException(error as Error, {
    context: 'push_notifications',
  });
}

/** Keeps this phone's registration and app icon badge in step with the user. */
function usePushSession() {
  const { getToken, isLoaded, isSignedIn, user } = useMobileAuth();
  const userId = user?.id;

  // use-effect-audit: ignore syncs the device registration and icon badge with the session
  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn || !userId) {
      void notificationsService.setBadgeCount(0).catch(reportError);
      return;
    }

    const controller = new AbortController();
    const syncBadge = async (token: string) => {
      const unread = await notificationInboxService.countUnread(token);
      if (!controller.signal.aborted) {
        await notificationsService.setBadgeCount(unread);
      }
    };
    const withToken = async (action: (token: string) => Promise<void>) => {
      const token = await getToken();
      if (token && !controller.signal.aborted) await action(token);
    };
    const refresh = () => {
      void withToken((token) =>
        notificationsService.registerDevice(token, controller.signal),
      ).catch(reportError);
      void withToken(syncBadge).catch(reportError);
    };

    refresh();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    const stopReceiving = notificationsService.onReceived(() => {
      void withToken(syncBadge).catch(reportError);
    });

    return () => {
      controller.abort();
      appState.remove();
      stopReceiving();
    };
  }, [getToken, isLoaded, isSignedIn, userId]);
}

/** Opens what a tapped notification is about once the user is signed in. */
function useNotificationTaps() {
  const { getToken, isLoaded, isSignedIn } = useMobileAuth();
  const router = useRouter();
  const [area] = useSegments();
  const [tap, setTap] = useState<NotificationTap | null>(null);
  const handledIdRef = useRef<string | null>(null);

  // use-effect-audit: ignore subscribes to notification taps
  useEffect(
    () =>
      notificationsService.onTapped(({ notification }) => {
        const { content, identifier } = notification.request;
        const notificationId = content.data?.notificationId;
        setTap({
          id: identifier,
          notificationId:
            typeof notificationId === 'string' ? notificationId : null,
          topic: content.data?.topic,
        });
      }),
    [],
  );

  // The entry and login screens replace themselves after sign-in, which would
  // drop a screen opened on top of them.
  const isReady =
    isLoaded && isSignedIn && Boolean(area) && area !== '(public)';

  // use-effect-audit: ignore opens the tapped notification once the app is ready
  useEffect(() => {
    if (!tap || !isReady || handledIdRef.current === tap.id) return;
    handledIdRef.current = tap.id;
    notificationsService.clearTapped();

    const route = getNotificationRoute(tap.topic);
    if (route && 'url' in route) {
      void Linking.openURL(route.url).catch(reportError);
    } else {
      router.push(route?.path ?? '/notifications');
    }

    const { notificationId } = tap;
    if (!notificationId) return;
    const markRead = async () => {
      const token = await getToken();
      if (!token) return;
      await notificationsService.setBadgeCount(
        await notificationInboxService.markRead(token, notificationId),
      );
    };
    void markRead().catch(reportError);
  }, [getToken, isReady, router, tap]);
}

export function usePushNotifications() {
  usePushSession();
  useNotificationTaps();
}
