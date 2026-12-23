import { act, renderHook, waitFor } from '@testing-library/react';
import { useRouter, useSegments } from 'expo-router';
import { AppState, Linking } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Tap = {
  notification: {
    request: { content: { data: Record<string, unknown> }; identifier: string };
  };
};

const phone = vi.hoisted(() => ({
  badge: null as number | null,
  onReceived: null as (() => void) | null,
  onTapped: null as ((tap: unknown) => void) | null,
  registered: [] as string[],
}));
const inbox = vi.hoisted(() => ({ read: [] as string[], unread: 3 }));

vi.mock('@/services/sentry.service', () => ({
  sentryService: { captureException: vi.fn() },
}));
vi.mock('@/services/notifications.service', () => ({
  notificationsService: {
    clearTapped: vi.fn(),
    onReceived: (callback: () => void) => {
      phone.onReceived = callback;
      return () => {};
    },
    onTapped: (callback: (tap: unknown) => void) => {
      phone.onTapped = callback;
      return () => {};
    },
    registerDevice: async (token: string) => {
      phone.registered.push(token);
    },
    setBadgeCount: async (count: number) => {
      phone.badge = count;
    },
  },
}));
vi.mock('@/services/api/notification-inbox.service', () => ({
  notificationInboxService: {
    countUnread: async () => inbox.unread,
    markRead: async (_token: string, id: string) => {
      inbox.read.push(id);
      inbox.unread -= 1;
      return inbox.unread;
    },
  },
}));

import { useMobileAuth } from '@/contexts/auth-context';
import { usePushNotifications } from '@/hooks/use-push-notifications';

const push = vi.fn();
const getToken = async () => 'jwt';

function setSession(session: { isLoaded: boolean; isSignedIn: boolean }) {
  vi.mocked(useMobileAuth).mockReturnValue({
    ...session,
    getToken,
    user: session.isSignedIn ? { id: 'user-1' } : null,
  } as unknown as ReturnType<typeof useMobileAuth>);
}

function setArea(...segments: string[]) {
  vi.mocked(useSegments).mockReturnValue(
    segments as unknown as ReturnType<typeof useSegments>,
  );
}

function tapOn(topic: string, identifier = 'tap-1'): Tap {
  return {
    notification: {
      request: {
        content: { data: { notificationId: 'item-1', topic } },
        identifier,
      },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(phone, { badge: null, registered: [] });
  Object.assign(inbox, { read: [], unread: 3 });
  const router = { push } as unknown as ReturnType<typeof useRouter>;
  vi.mocked(useRouter).mockReturnValue(router);
  setSession({ isLoaded: true, isSignedIn: true });
  setArea('(protected)', '(tabs)', 'agent');
});

describe('notification taps', () => {
  it('opens the destination, marks the notification read and lowers the badge', async () => {
    renderHook(() => usePushNotifications());
    act(() => phone.onTapped?.(tapOn('publishing.status')));

    expect(push).toHaveBeenCalledWith('/schedule');
    await waitFor(() => expect(inbox.read).toEqual(['item-1']));
    await waitFor(() => expect(phone.badge).toBe(2));
  });

  it('holds a cold-start tap until the session and first screen are ready', () => {
    setSession({ isLoaded: false, isSignedIn: false });
    setArea();
    const { rerender } = renderHook(() => usePushNotifications());
    act(() => phone.onTapped?.(tapOn('publishing.status')));

    setSession({ isLoaded: true, isSignedIn: true });
    rerender();
    expect(push).not.toHaveBeenCalled();

    setArea('(protected)', 'welcome');
    rerender();
    expect(push).toHaveBeenCalledExactlyOnceWith('/schedule');

    setArea('(protected)', '(tabs)', 'schedule');
    rerender();
    act(() => phone.onTapped?.(tapOn('publishing.status')));
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('waits for sign-in when the user is signed out', () => {
    setSession({ isLoaded: true, isSignedIn: false });
    setArea('(public)', 'login');
    const { rerender } = renderHook(() => usePushNotifications());
    act(() => phone.onTapped?.(tapOn('publishing.status')));
    expect(push).not.toHaveBeenCalled();

    setSession({ isLoaded: true, isSignedIn: true });
    setArea('(protected)', 'welcome');
    rerender();
    expect(push).toHaveBeenCalledWith('/schedule');
  });

  it('opens web pages in the browser and unknown topics in the inbox', () => {
    renderHook(() => usePushNotifications());
    act(() => phone.onTapped?.(tapOn('publishing.drafts_ready', 'a')));
    expect(Linking.openURL).toHaveBeenCalledWith(
      'https://app.genfeed.ai/publishing/approvals',
    );
    act(() => phone.onTapped?.(tapOn('something.new', 'b')));
    expect(push).toHaveBeenCalledWith('/notifications');
  });
});

describe('badge and registration', () => {
  it('registers the phone and shows the unread count', async () => {
    renderHook(() => usePushNotifications());
    await waitFor(() => expect(phone.badge).toBe(3));
    expect(phone.registered).toEqual(['jwt']);
  });

  it('refreshes the badge on a new notification and on return to the app', async () => {
    renderHook(() => usePushNotifications());
    await waitFor(() => expect(phone.badge).toBe(3));

    inbox.unread = 4;
    act(() => phone.onReceived?.());
    await waitFor(() => expect(phone.badge).toBe(4));

    inbox.unread = 1;
    const onChange = vi.mocked(AppState.addEventListener).mock.calls[0][1];
    act(() => onChange('active'));
    await waitFor(() => expect(phone.badge).toBe(1));
  });

  it('clears the badge when the user signs out', async () => {
    const { rerender } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(phone.badge).toBe(3));
    setSession({ isLoaded: true, isSignedIn: false });
    rerender();
    expect(phone.badge).toBe(0);
  });
});
