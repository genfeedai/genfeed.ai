import { AppState, Platform } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  answer: { canAskAgain: false, granted: true, status: 'granted' },
  asked: 0,
  permission: { canAskAgain: true, granted: false, status: 'undetermined' },
}));
const apiRequest = vi.hoisted(() => vi.fn());
const launchTap = vi.hoisted(() => ({ value: null as unknown }));

vi.mock('expo-device', () => ({ isDevice: true }));
vi.mock('@/services/sentry.service', () => ({
  sentryService: { captureException: vi.fn() },
}));
vi.mock('@/services/api/base-http.service', () => ({ apiRequest }));
vi.mock('expo-notifications', () => ({
  addNotificationResponseReceivedListener: () => ({ remove: vi.fn() }),
  clearLastNotificationResponse: () => {
    launchTap.value = null;
  },
  getDevicePushTokenAsync: async () => ({ data: 'a1b2', type: 'ios' }),
  getLastNotificationResponse: () => launchTap.value,
  getPermissionsAsync: async () => phone.permission,
  PermissionStatus: { UNDETERMINED: 'undetermined' },
  requestPermissionsAsync: async () => {
    phone.asked += 1;
    phone.permission = phone.answer;
    return phone.answer;
  },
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
      body: { platform: 'ios', token: 'a1b2' },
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
    expect(notificationsService.getDeviceToken()).toBeNull();
  });

  it('offers nothing on Android, which the server cannot reach', async () => {
    Platform.OS = 'android';
    await notificationsService.offerPush('jwt');
    phone.permission = phone.answer;
    await notificationsService.registerDevice('jwt');
    expect(phone.asked).toBe(0);
    expect(notificationsService.getDeviceToken()).toBeNull();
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
