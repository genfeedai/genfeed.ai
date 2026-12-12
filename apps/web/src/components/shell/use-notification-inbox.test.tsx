import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  organizationId: 'alpha',
  userId: 'alice',
  connectionState: 'connected',
  handlers: new Map<string, (payload: unknown) => void>(),
  service: {
    notificationInboxCount: vi.fn(),
    findNotificationInbox: vi.fn(),
    readNotificationInbox: vi.fn(),
  },
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ userId: mock.userId, isSignedIn: true }),
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({
    organizationId: mock.organizationId,
    isReady: true,
  }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => mock.service,
}));
vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({
    isReady: true,
    connectionState: mock.connectionState,
    subscribe: (name: string, handler: (payload: unknown) => void) => {
      mock.handlers.set(name, handler);
      return () => mock.handlers.delete(name);
    },
  }),
}));

import {
  NOTIFICATION_INBOX_EVENT,
  useNotificationInbox,
} from './use-notification-inbox';

beforeEach(() => {
  mock.organizationId = 'alpha';
  mock.userId = 'alice';
  mock.connectionState = 'connected';
  mock.handlers.clear();
  mock.service.notificationInboxCount.mockResolvedValue({
    id: 'alpha',
    unreadCount: 1,
  });
  mock.service.findNotificationInbox.mockResolvedValue({
    items: [],
    nextCursor: null,
  });
  mock.service.readNotificationInbox.mockRejectedValue(
    new Error('database unavailable'),
  );
});

describe('useNotificationInbox', () => {
  it('marks one alert read in a paginated inbox without replaying older pages', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const cursors = [] as string[];
    mock.service.findNotificationInbox.mockImplementation(async (_, cursor) => {
      cursors.push(cursor ?? 'first');
      return {
        items: [{ id: cursor ?? 'first', readAt: null }],
        nextCursor:
          cursor === 'third' ? null : cursor === 'second' ? 'third' : 'second',
      };
    });
    mock.service.readNotificationInbox.mockResolvedValue({
      id: 'alpha',
      unreadCount: 0,
    });
    const { result } = renderHook(() => useNotificationInbox(true), {
      wrapper,
    });
    await waitFor(() => expect(result.current.history.hasNextPage).toBe(true));
    await act(async () => {
      await result.current.history.fetchNextPage();
      await result.current.history.fetchNextPage();
    });
    expect(cursors).toEqual(['first', 'second', 'third']);
    cursors.length = 0;
    await act(async () => {
      await result.current.read.mutateAsync(['first']);
    });
    await waitFor(() =>
      expect(
        result.current.history.data?.pages[0].items[0].readAt,
      ).toBeTruthy(),
    );
    expect(result.current.history.data?.pages[1].items[0].readAt).toBeNull();
    expect(result.current.count.data?.unreadCount).toBe(0);
    expect(cursors).toEqual([]);
  });
  it('keeps the unread count visible while opening refreshes it', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, rerender, unmount } = renderHook(
      ({ open }) => useNotificationInbox(open),
      { wrapper, initialProps: { open: false } },
    );
    await waitFor(() => expect(result.current.count.data?.unreadCount).toBe(1));
    mock.service.notificationInboxCount.mockImplementation(
      () => new Promise(() => {}),
    );
    rerender({ open: true });
    await waitFor(() => expect(result.current.count.isFetching).toBe(true));
    expect(result.current.count.data?.unreadCount).toBe(1);
    unmount();
    client.clear();
  });
  it('preserves truthful unread count on failure and discards failed actions when recipient scope changes', async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, rerender } = renderHook(() => useNotificationInbox(true), {
      wrapper,
    });
    await waitFor(() => expect(result.current.count.data?.unreadCount).toBe(1));
    await act(async () => {
      await expect(result.current.read.mutateAsync(null)).rejects.toThrow(
        'database unavailable',
      );
    });
    await waitFor(() => expect(result.current.read.isError).toBe(true));
    expect(result.current.count.data?.unreadCount).toBe(1);
    mock.organizationId = 'bravo';
    mock.userId = 'bob';
    rerender();
    await waitFor(() => expect(result.current.read.isIdle).toBe(true));
    expect(result.current.read.variables).toBeUndefined();
    await waitFor(() =>
      expect(mock.service.findNotificationInbox).toHaveBeenCalledWith(
        'bravo',
        undefined,
        expect.any(AbortSignal),
      ),
    );
    client.clear();
  });
  it('re-reads the bell when the server says this organization inbox changed', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(() => useNotificationInbox(false), {
      wrapper,
    });
    await waitFor(() => expect(result.current.count.data?.unreadCount).toBe(1));
    mock.service.notificationInboxCount.mockResolvedValue({
      id: 'alpha',
      unreadCount: 2,
    });
    const reads = mock.service.notificationInboxCount.mock.calls.length;

    act(() =>
      mock.handlers.get(NOTIFICATION_INBOX_EVENT)?.({
        organizationId: 'bravo',
      }),
    );
    expect(mock.service.notificationInboxCount).toHaveBeenCalledTimes(reads);

    act(() =>
      mock.handlers.get(NOTIFICATION_INBOX_EVENT)?.({
        organizationId: 'alpha',
      }),
    );
    await waitFor(() => expect(result.current.count.data?.unreadCount).toBe(2));
    unmount();
    expect(mock.handlers.has(NOTIFICATION_INBOX_EVENT)).toBe(false);
    client.clear();
  });
});
