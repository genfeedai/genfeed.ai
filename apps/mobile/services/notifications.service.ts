import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import { apiRequest } from '@/services/api/base-http.service';
import { sentryService } from '@/services/sentry.service';

// How a notification behaves while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

/**
 * - `askable`: the system prompt can still be shown.
 * - `blocked`: only the phone's own settings can turn notifications on.
 */
type PushPermission = 'askable' | 'blocked' | 'granted';

function toPushPermission({
  canAskAgain,
  granted,
}: Notifications.NotificationPermissionsStatus): PushPermission {
  if (granted) return 'granted';
  return canAskAgain ? 'askable' : 'blocked';
}

class NotificationsService {
  private deviceToken: string | null = null;
  private lastTappedId: string | null = null;
  private permission: PushPermission | null = null;
  private readonly permissionListeners = new Set<() => void>();

  /** The server only sends through Apple, so there is nothing to offer elsewhere. */
  get isSupported(): boolean {
    return Platform.OS === 'ios';
  }

  async getPermission(): Promise<PushPermission> {
    return this.setPermission(await Notifications.getPermissionsAsync());
  }

  async requestPermission(): Promise<PushPermission> {
    return this.setPermission(await Notifications.requestPermissionsAsync());
  }

  /**
   * Asks once, after the user did something push is useful for. A user who
   * already answered is never asked again here; Account has the way back.
   */
  async offerPush(authToken: string): Promise<void> {
    if (!this.isSupported) return;
    try {
      const { status } = await Notifications.getPermissionsAsync();
      if (status !== Notifications.PermissionStatus.UNDETERMINED) return;
      if ((await this.requestPermission()) === 'granted') {
        await this.registerDevice(authToken);
      }
    } catch (error) {
      sentryService.captureException(error as Error, {
        context: 'notification_permission',
      });
    }
  }

  /** Links this phone to the signed-in user, if notifications are allowed. */
  async registerDevice(authToken: string, signal?: AbortSignal): Promise<void> {
    if (!Device.isDevice || !this.isSupported) return;
    if ((await this.getPermission()) !== 'granted') return;

    const { data: token } = await Notifications.getDevicePushTokenAsync();
    if (signal?.aborted) return;
    this.deviceToken = token;
    await apiRequest(authToken, 'notifications/register', {
      body: { platform: Platform.OS, token },
      method: 'POST',
    });
  }

  async unregisterToken(authToken: string): Promise<void> {
    const token = this.deviceToken;
    if (!token) return;
    this.deviceToken = null;
    await apiRequest(authToken, 'notifications/unregister', {
      body: { token },
      method: 'POST',
    });
  }

  getDeviceToken(): string | null {
    return this.deviceToken;
  }

  async setBadgeCount(count: number): Promise<void> {
    await Notifications.setBadgeCountAsync(count);
  }

  onReceived(callback: () => void): () => void {
    const subscription =
      Notifications.addNotificationReceivedListener(callback);
    return () => subscription.remove();
  }

  /**
   * Reports each tapped notification's data once, including the tap that
   * started the app.
   */
  onTapped(callback: (data: Record<string, unknown>) => void): () => void {
    // The web build has no notification responses and throws on this read.
    if (Platform.OS === 'web') return () => {};
    const report = ({ notification }: Notifications.NotificationResponse) => {
      const { content, identifier } = notification.request;
      if (identifier === this.lastTappedId) return;
      this.lastTappedId = identifier;
      Notifications.clearLastNotificationResponse();
      callback(content.data ?? {});
    };
    const subscription =
      Notifications.addNotificationResponseReceivedListener(report);
    const launchResponse = Notifications.getLastNotificationResponse();
    if (launchResponse) report(launchResponse);
    return () => subscription.remove();
  }

  readonly getPermissionSnapshot = (): PushPermission | null => this.permission;

  /** For `useSyncExternalStore`: the user can change this outside the app. */
  readonly subscribeToPermission = (onChange: () => void): (() => void) => {
    this.permissionListeners.add(onChange);
    const read = () => void this.getPermission().catch(() => undefined);
    read();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') read();
    });
    return () => {
      this.permissionListeners.delete(onChange);
      appState.remove();
    };
  };

  private setPermission(
    status: Notifications.NotificationPermissionsStatus,
  ): PushPermission {
    this.permission = toPushPermission(status);
    for (const listener of this.permissionListeners) listener();
    return this.permission;
  }
}

export const notificationsService = new NotificationsService();
