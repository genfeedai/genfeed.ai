import { AppState, Platform } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  answer: { canAskAgain: false, granted: true, status: 'granted' },
  asked: 0,
  permission: { canAskAgain: true, granted: false, status: 'undetermined' },
}));
const apiRequest = vi.hoisted(() => vi.fn());
const setChannel = vi.hoisted(() => vi.fn());
const launchTap = vi.hoisted(() => ({ value: null as unknown }));

vi.mock('expo-device', () => ({ isDevice: true }));
vi.mock('@genfeedai/ui/semantic/mobile', () => ({
  nativeThemeColors: { dark: { agent: '#fff' } },
}));
vi.mock('@/services/sentry.service', () => ({
  sentryService: { captureException: vi.fn() },
}));
vi.mock('@/services/api/base-http.service', () => ({ apiRequest }));
vi.mock('expo-notifications', () => ({
  AndroidImportance: { MAX: 5 },
  addNotificationResponseReceivedListener: () => ({ remove: vi.fn() }),
  clearLastNotificationResponse: () => {
    launchTap.value = null;
  },
  getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[a]' }),
  getLastNotificationResponse: () => launchTap.value,
  getPermissionsAsync: async () => phone.permission,
  PermissionStatus: { UNDETERMINED: 'undetermined' },
  requestPermissionsAsync: async () => {
    phone.asked += 1;
    phone.permission = phone.answer;
    return phone.answer;
  },
  setNotificationChannelAsync: setChannel,
  setNotificationHandler: vi.fn(),
}));

import { notificationsService } from '@/services/notifications.service';

beforeEach(() => {
  vi.clearAllMocks();
  apiRequest.mockResolvedValue({});
  Platform.OS = 'ios';
  phone.asked = 0;
  phone.answer = { canAskAgain: false, granted: true, status: 'granted' };
  phone.permission = {
    canAskAgain: true,
    granted: false,
    status: 'undetermined',
  };
});

describe('notificationsService', () => {
  it('never prompts while registering at launch', async () => {
    await notificationsService.registerDevice('jwt');
    expect(phone.asked).toBe(0);
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('asks at the offered moment and links the phone once allowed', async () => {
    await notificationsService.offerPush('jwt');
    expect(phone.asked).toBe(1);
    expect(apiRequest).toHaveBeenCalledWith('jwt', 'notifications/register', {
      body: { platform: 'ios', token: 'ExponentPushToken[a]' },
      method: 'POST',
    });
  });

  it('does not ask again after a refusal, and says how to recover', async () => {
    phone.answer = { canAskAgain: false, granted: false, status: 'denied' };
    await notificationsService.offerPush('jwt');
    await notificationsService.offerPush('jwt');
    expect(phone.asked).toBe(1);
    expect(apiRequest).not.toHaveBeenCalled();
    await expect(notificationsService.getPermission()).resolves.toBe('blocked');
  });

  it('forgets the token on sign-out even when the server is unreachable', async () => {
    phone.permission = phone.answer;
    await notificationsService.registerDevice('jwt');
    apiRequest.mockRejectedValue(new Error('offline'));
    await expect(notificationsService.unregisterToken('jwt')).rejects.toThrow();
    expect(notificationsService.getExpoPushToken()).toBeNull();
  });

  it('plays the bundled sound on Android', async () => {
    Platform.OS = 'android';
    await notificationsService.requestPermission();
    expect(setChannel).toHaveBeenCalledWith(
      'default',
      expect.objectContaining({ sound: 'notification.wav' }),
    );
  });

  it('reports the tap that started the app once', () => {
    launchTap.value = {
      notification: {
        request: { content: { data: { topic: 'a' } }, identifier: 'tap-1' },
      },
    };
    const relaunchTap = launchTap.value;
    const onTapped = vi.fn();
    notificationsService.onTapped(onTapped);
    notificationsService.onTapped(onTapped);
    launchTap.value = relaunchTap;
    notificationsService.onTapped(onTapped);
    expect(onTapped).toHaveBeenCalledExactlyOnceWith({ topic: 'a' });
  });

  it('notices a permission changed in the phone settings', async () => {
    const onChange = vi.fn();
    const stop = notificationsService.subscribeToPermission(onChange);
    await vi.waitFor(() =>
      expect(notificationsService.getPermissionSnapshot()).toBe('askable'),
    );

    phone.permission = phone.answer;
    const resume = vi.mocked(AppState.addEventListener).mock.calls[0][1];
    resume('active');
    await vi.waitFor(() =>
      expect(notificationsService.getPermissionSnapshot()).toBe('granted'),
    );
    expect(onChange).toHaveBeenCalledTimes(2);
    stop();
  });
});
