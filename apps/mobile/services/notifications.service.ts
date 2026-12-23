import { nativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import Constants from 'expo-constants';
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
  private expoPushToken: string | null = null;
  private lastTappedId: string | null = null;
  private permission: PushPermission | null = null;
  private readonly permissionListeners = new Set<() => void>();

  async getPermission(): Promise<PushPermission> {
    return this.setPermission(await Notifications.getPermissionsAsync());
  }

  async requestPermission(): Promise<PushPermission> {
    // Android 13 only shows the prompt once a channel exists.
    await this.createAndroidChannel();
    return this.setPermission(await Notifications.requestPermissionsAsync());
  }

  /**
   * Asks once, after the user did something push is useful for. A user who
   * already answered is never asked again here; Account has the way back.
   */
  async offerPush(authToken: string): Promise<void> {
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
    if (!Device.isDevice || Platform.OS === 'web') return;
    if ((await this.getPermission()) !== 'granted') return;
    await this.createAndroidChannel();

    const { data: token } = await Notifications.getExpoPushTokenAsync({
      projectId: Constants.expoConfig?.extra?.eas?.projectId,
    });
    if (signal?.aborted) return;
    this.expoPushToken = token;
    await apiRequest(authToken, 'notifications/register', {
      body: { platform: Platform.OS, token },
      method: 'POST',
    });
  }

  async unregisterToken(authToken: string): Promise<void> {
    const token = this.expoPushToken;
    if (!token) return;
    this.expoPushToken = null;
    await apiRequest(authToken, 'notifications/unregister', {
      body: { token },
      method: 'POST',
    });
  }

  getExpoPushToken(): string | null {
    return this.expoPushToken;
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

  private async createAndroidChannel(): Promise<void> {
    if (Platform.OS !== 'android') return;
    await Notifications.setNotificationChannelAsync('default', {
      importance: Notifications.AndroidImportance.MAX,
      lightColor: nativeThemeColors.dark.agent,
      name: 'Default',
      sound: 'notification.wav',
      vibrationPattern: [0, 250, 250, 250],
    });
  }
}

export const notificationsService = new NotificationsService();
