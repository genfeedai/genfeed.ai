import type { INotificationInboxItem } from '@genfeedai/contracts/interfaces';
import { nativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { useRouter } from 'expo-router';
import { Linking } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({
  failSave: false,
  items: [] as unknown[],
  saved: {} as Record<string, boolean>,
}));
const phone = vi.hoisted(() => ({
  badge: null as number | null,
  isSupported: true,
  permission: 'granted',
  registerDevice: vi.fn(),
}));

vi.mock('@/contexts/theme-context', () => ({
  useMobileTheme: () => ({ colors: nativeThemeColors.dark }),
}));
vi.mock('@/contexts/auth-context', () => {
  const getToken = async () => 'jwt';
  return { useMobileAuth: () => ({ getToken }) };
});
vi.mock('@/services/notifications.service', () => ({
  notificationsService: {
    getPermissionSnapshot: () => phone.permission,
    get isSupported() {
      return phone.isSupported;
    },
    subscribeToPermission: () => () => {},
    registerDevice: phone.registerDevice,
    requestPermission: async () => {
      phone.permission = 'granted';
      return 'granted';
    },
    setBadgeCount: async (count: number) => {
      phone.badge = count;
    },
  },
}));
vi.mock('@/services/api/notification-inbox.service', () => ({
  notificationInboxService: {
    findLatest: async () => ({ data: server.items }),
    findPushCategories: async () => ({
      data: [
        {
          description: 'A post went live.',
          isEnabled: true,
          label: 'Posts published',
          topic: 'publishing.published',
        },
      ],
    }),
    markAllRead: async () => {
      server.items = [item({ readAt: '2026-12-23T10:00:00.000Z' })];
      return 0;
    },
    markRead: async () => {
      server.items = [item({ readAt: '2026-12-23T10:00:00.000Z' })];
      return 0;
    },
    setPushCategory: async (
      _token: string,
      topic: string,
      isEnabled: boolean,
    ) => {
      if (server.failSave) throw new Error('Offline.');
      server.saved[topic] = isEnabled;
    },
  },
}));

import Notifications from '@/app/(protected)/notifications';

function item(overrides: Partial<INotificationInboxItem> = {}) {
  return {
    activity: {
      key: 'content-publish-published',
      value: 'Published to X: https://x.com/genfeed/1',
    },
    id: 'item-1',
    occurredAt: '2026-12-23T09:00:00.000Z',
    readAt: null,
    topic: 'publishing.published',
    ...overrides,
  } as INotificationInboxItem;
}

const push = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(server, { failSave: false, items: [item()], saved: {} });
  Object.assign(phone, {
    badge: null,
    isSupported: true,
    permission: 'granted',
  });
  const router = { push } as unknown as ReturnType<typeof useRouter>;
  vi.mocked(useRouter).mockReturnValue(router);
});
afterEach(cleanup);

describe('Notifications', () => {
  it('offers no phone notifications where the server cannot send any', async () => {
    Object.assign(phone, { isSupported: false, permission: 'askable' });
    render(<Notifications />);
    expect(await screen.findByText('Posts published')).toBeTruthy();
    expect(screen.queryByText('Notifications are off')).toBeNull();
  });

  it('turns one category off and keeps it off', async () => {
    render(<Notifications />);
    const toggle = await screen.findByRole('switch', {
      name: 'Posts published',
    });
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(server.saved).toEqual({ 'publishing.published': false }),
    );
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  it('puts the switch back and says so when saving fails', async () => {
    server.failSave = true;
    render(<Notifications />);
    const toggle = await screen.findByRole('switch', {
      name: 'Posts published',
    });
    fireEvent.click(toggle);
    expect(await screen.findByText('Offline.')).toBeTruthy();
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('clears the badge when everything is marked read', async () => {
    render(<Notifications />);
    fireEvent.click(await screen.findByText('Mark all as read'));
    await waitFor(() => expect(phone.badge).toBe(0));
    await waitFor(() =>
      expect(screen.queryByText('Mark all as read')).toBeNull(),
    );
  });

  it('opens a notification and marks it read', async () => {
    render(<Notifications />);
    fireEvent.click(await screen.findByLabelText(/^Unread: /));
    expect(push).toHaveBeenCalledWith('/schedule');
    await waitFor(() => expect(phone.badge).toBe(0));
  });

  it('sends a blocked user to the phone settings', async () => {
    phone.permission = 'blocked';
    render(<Notifications />);
    fireEvent.click(await screen.findByText('Open settings'));
    expect(Linking.openSettings).toHaveBeenCalled();
  });

  it('asks and links the phone when the prompt is still available', async () => {
    phone.permission = 'askable';
    render(<Notifications />);
    fireEvent.click(await screen.findByText('Turn on notifications'));
    await waitFor(() =>
      expect(phone.registerDevice).toHaveBeenCalledWith('jwt'),
    );
  });
});
