import { router } from 'expo-router';
import { AppState, Linking } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  badge: null as number | null,
  onReceived: null as (() => void) | null,
  registered: [] as string[],
  tap: null as ((data: Record<string, unknown>) => void) | null,
}));
const inbox = vi.hoisted(() => ({
  pending: null as Promise<number> | null,
  read: [] as string[],
  unread: 3,
}));

vi.mock('@/services/sentry.service', () => ({
  sentryService: { captureException: vi.fn() },
}));
vi.mock('@/services/notifications.service', () => ({
  notificationsService: {
    onReceived: (callback: () => void) => {
      phone.onReceived = callback;
      return () => {};
    },
    onTapped: (callback: (data: Record<string, unknown>) => void) => {
      phone.tap = callback;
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
    countUnread: async () => {
      const { pending } = inbox;
      inbox.pending = null;
      return pending ?? inbox.unread;
    },
    markRead: async (_token: string, id: string) => {
      inbox.read.push(id);
      inbox.unread -= 1;
      return inbox.unread;
    },
  },
}));

import { clearPushBadge, startPushSession } from '@/services/push-session';

let stop = () => {};

beforeEach(async () => {
  vi.clearAllMocks();
  Object.assign(phone, { badge: null, registered: [] });
  Object.assign(inbox, { read: [], unread: 3 });
  stop = startPushSession(async () => 'jwt');
  await vi.waitFor(() => expect(phone.badge).toBe(3));
});
afterEach(() => stop());

describe('push session', () => {
  it('links the phone when it starts', () => {
    expect(phone.registered).toEqual(['jwt']);
  });

  it('opens a tapped notification, marks it read and lowers the badge', async () => {
    phone.tap?.({ notificationId: 'item-1', topic: 'publishing.status' });
    expect(router.push).toHaveBeenCalledWith('/schedule');
    await vi.waitFor(() => expect(phone.badge).toBe(2));
    expect(inbox.read).toEqual(['item-1']);
  });

  it('opens web pages in the browser and unknown topics in the inbox', () => {
    phone.tap?.({ topic: 'publishing.drafts_ready' });
    expect(Linking.openURL).toHaveBeenCalledWith(
      'https://app.genfeed.ai/publishing/approvals',
    );
    phone.tap?.({ topic: 'something.new' });
    expect(router.push).toHaveBeenCalledWith('/notifications');
  });

  it('refreshes the badge on a new notification and on return to the app', async () => {
    inbox.unread = 4;
    phone.onReceived?.();
    await vi.waitFor(() => expect(phone.badge).toBe(4));

    inbox.unread = 1;
    vi.mocked(AppState.addEventListener).mock.calls[0][1]('active');
    await vi.waitFor(() => expect(phone.badge).toBe(1));
  });

  it('does not bring the badge back after sign-out', async () => {
    const held = Promise.withResolvers<number>();
    inbox.pending = held.promise;
    phone.onReceived?.();
    await vi.waitFor(() => expect(inbox.pending).toBeNull());
    stop();
    clearPushBadge();
    held.resolve(9);
    await held.promise;
    await Promise.resolve();
    expect(phone.badge).toBe(0);
  });
});
