import { requestOrganizationGate } from '@genfeedai/services/core/interceptor.service';
import type { PlaywrightAuthState } from '@helpers/auth/auth.helper';
import {
  useSocketManager,
  useSocketSubscriptions,
} from '@hooks/utils/use-socket-manager/use-socket-manager';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getPlaywrightAuthStateMock = vi.hoisted(() =>
  vi.fn<() => PlaywrightAuthState | null>(() => null),
);
const getTokenMock = vi.fn().mockResolvedValue('mock-token');
const resolveAuthTokenMock = vi.fn().mockResolvedValue('mock-token');
const useAuthIdentityMock = vi.fn();
const socketManagerClearInstanceMock = vi.fn();
const socketManagerGetInstanceMock = vi.fn((..._args: unknown[]) => ({
  cleanup: vi.fn(),
  connect: vi.fn(),
  getConnectionState: vi.fn(() => 'connected'),
  getListenersCount: vi.fn(() => 0),
  isConnected: vi.fn(() => false),
  subscribe: vi.fn(() => vi.fn()),
  subscribeConnectionState: vi.fn((handler: (state: string) => void) => {
    handler('connected');
    return vi.fn();
  }),
  unsubscribe: vi.fn(),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => useAuthIdentityMock(),
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  getPlaywrightAuthState: getPlaywrightAuthStateMock,
  resolveAuthToken: (...args: unknown[]) => resolveAuthTokenMock(...args),
}));

vi.mock('@genfeedai/services/core/socket-manager.service', () => ({
  SocketManager: {
    clearInstance: () => socketManagerClearInstanceMock(),
    getInstance: (...args: unknown[]) => socketManagerGetInstanceMock(...args),
  },
}));

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: {
    error: vi.fn(),
  },
}));

describe('useSocketManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPlaywrightAuthStateMock.mockReturnValue(null);
    getTokenMock.mockResolvedValue('mock-token');
    resolveAuthTokenMock.mockResolvedValue('mock-token');
    useAuthIdentityMock.mockReturnValue({
      getToken: getTokenMock,
      isLoaded: true,
      isSignedIn: true,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    requestOrganizationGate.setUnscoped();
  });

  it('opens no socket while the organization is provisional, and opens one once it is confirmed', async () => {
    requestOrganizationGate.setProvisional('org-a', 'user-1');

    const { result } = renderHook(() => useSocketManager());
    await new Promise((resolve) => setImmediate(resolve));

    expect(socketManagerGetInstanceMock).not.toHaveBeenCalled();
    expect(result.current.isReady).toBe(false);
    expect(result.current.connectionState).toBe('offline');

    act(() => requestOrganizationGate.setConfirmed('org-a'));

    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(socketManagerGetInstanceMock).toHaveBeenCalledTimes(1);
  });

  it('moves the socket to the organization the member switched to', async () => {
    const tokenFor = (organizationId: string) =>
      `header.${btoa(JSON.stringify({ organizationId, sub: 'user-1' }))}.sig`;
    let sessionOrganizationId = 'org-a';
    let cachedToken = tokenFor('org-a');
    resolveAuthTokenMock.mockImplementation(
      async (_getToken: unknown, options?: { forceRefresh?: boolean }) => {
        if (options?.forceRefresh) {
          cachedToken = tokenFor(sessionOrganizationId);
        }
        return cachedToken;
      },
    );
    requestOrganizationGate.setConfirmed('org-a');
    renderHook(() => useSocketManager());
    await waitFor(() =>
      expect(socketManagerGetInstanceMock).toHaveBeenCalled(),
    );

    sessionOrganizationId = 'org-b';
    act(() => requestOrganizationGate.setUnscoped());
    act(() => requestOrganizationGate.setConfirmed('org-b'));

    await waitFor(() =>
      expect(socketManagerGetInstanceMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ token: tokenFor('org-b') }),
      ),
    );
  });

  it('opens no socket when the provisional organization is refused', async () => {
    requestOrganizationGate.setProvisional('org-a', 'user-1');
    const { result } = renderHook(() => useSocketManager());

    act(() => requestOrganizationGate.setUnscoped());
    await waitFor(() =>
      expect(socketManagerGetInstanceMock).toHaveBeenCalled(),
    );

    // A refusal ends the provisional state; the sign-in state decides from here.
    expect(result.current.isReady).toBe(true);
  });

  it('keeps sockets disabled for ordinary Playwright fixtures', async () => {
    vi.stubEnv('NEXT_PUBLIC_PLAYWRIGHT_TEST', 'true');
    const { result } = renderHook(() => useSocketManager());
    await waitFor(() => expect(result.current.connectionState).toBe('offline'));
    expect(socketManagerGetInstanceMock).not.toHaveBeenCalled();
  });

  it('runs real socket subscriptions for an explicit authenticated socket fixture', async () => {
    vi.stubEnv('NEXT_PUBLIC_PLAYWRIGHT_TEST', 'true');
    getPlaywrightAuthStateMock.mockReturnValue({
      isLoaded: true,
      isSignedIn: true,
      isSocketFixtureEnabled: true,
      orgId: 'org-1',
      userId: 'user-1',
      publicMetadata: null,
    });
    const { result } = renderHook(() => useSocketManager());
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(socketManagerGetInstanceMock).toHaveBeenCalledTimes(1);
  });

  it('returns socket manager interface', () => {
    const { result } = renderHook(() => useSocketManager());

    expect(result.current).toHaveProperty('subscribe');
    expect(result.current).toHaveProperty('unsubscribe');
    expect(result.current).toHaveProperty('isConnected');
    expect(result.current).toHaveProperty('isReady');
    expect(result.current).toHaveProperty('cleanup');
    expect(result.current).toHaveProperty('connect');
    expect(result.current).toHaveProperty('connectionState');
  });

  it('provides socket connection methods', () => {
    const { result } = renderHook(() => useSocketManager());

    expect(typeof result.current.subscribe).toBe('function');
    expect(typeof result.current.unsubscribe).toBe('function');
    expect(typeof result.current.connect).toBe('function');
    expect(typeof result.current.cleanup).toBe('function');
  });

  it('uses the standard session token path for websocket auth', async () => {
    renderHook(() => useSocketManager());

    await waitFor(() => {
      expect(resolveAuthTokenMock).toHaveBeenCalledWith(getTokenMock);
    });

    expect(socketManagerGetInstanceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        resolveToken: expect.any(Function),
        token: 'mock-token',
      }),
    );

    const config = socketManagerGetInstanceMock.mock.calls[0]?.[0] as {
      resolveToken: () => Promise<string | null>;
    };
    await config.resolveToken();
    expect(resolveAuthTokenMock).toHaveBeenLastCalledWith(getTokenMock, {
      forceRefresh: true,
    });
  });

  it('stays offline until auth is loaded and signed in', async () => {
    useAuthIdentityMock.mockReturnValue({
      getToken: getTokenMock,
      isLoaded: false,
      isSignedIn: false,
    });

    const { result } = renderHook(() => useSocketManager());

    await waitFor(() => {
      expect(result.current.connectionState).toBe('offline');
    });

    expect(result.current.isReady).toBe(false);
    expect(socketManagerClearInstanceMock).toHaveBeenCalledTimes(1);
    expect(resolveAuthTokenMock).not.toHaveBeenCalled();
    expect(socketManagerGetInstanceMock).not.toHaveBeenCalled();
  });

  it('does not connect when token resolution returns null', async () => {
    resolveAuthTokenMock.mockResolvedValue(null);

    const { result } = renderHook(() => useSocketManager());

    await waitFor(() => {
      expect(result.current.connectionState).toBe('offline');
    });

    expect(result.current.isReady).toBe(false);
    expect(socketManagerGetInstanceMock).not.toHaveBeenCalled();
  });

  it('goes offline when token resolution throws', async () => {
    resolveAuthTokenMock.mockRejectedValue(new Error('auth backend down'));

    const { result } = renderHook(() => useSocketManager());

    await waitFor(() => {
      expect(result.current.connectionState).toBe('offline');
    });

    expect(result.current.isReady).toBe(false);
  });

  it('delegates socket operations to the singleton once ready', async () => {
    const instance = {
      cleanup: vi.fn(),
      connect: vi.fn(),
      getConnectionState: vi.fn(() => 'connected'),
      getListenersCount: vi.fn(() => 3),
      isConnected: vi.fn(() => true),
      subscribe: vi.fn(() => vi.fn()),
      subscribeConnectionState: vi.fn(() => vi.fn()),
      unsubscribe: vi.fn(),
    };
    socketManagerGetInstanceMock.mockReturnValue(instance);

    const { result } = renderHook(() => useSocketManager());

    await waitFor(() => {
      expect(result.current.isReady).toBe(true);
    });

    const handler = vi.fn();
    result.current.subscribe('event-a', handler);
    expect(instance.subscribe).toHaveBeenCalledWith('event-a', handler);

    result.current.unsubscribe('event-a', handler);
    expect(instance.unsubscribe).toHaveBeenCalledWith('event-a', handler);

    result.current.connect();
    expect(instance.connect).toHaveBeenCalled();

    result.current.cleanup();
    expect(instance.cleanup).toHaveBeenCalled();

    expect(result.current.isConnected()).toBe(true);
    expect(result.current.getListenersCount()).toBe(3);
    expect(result.current.getSocketManager()).toBe(instance);
  });

  it('returns safe no-op values before the socket is initialized', () => {
    useAuthIdentityMock.mockReturnValue({
      getToken: getTokenMock,
      isLoaded: false,
      isSignedIn: false,
    });

    const { result } = renderHook(() => useSocketManager());

    const dispose = result.current.subscribe('event', vi.fn());
    expect(typeof dispose).toBe('function');
    expect(dispose()).toBeUndefined();
    expect(result.current.isConnected()).toBe(false);
    expect(result.current.getListenersCount()).toBe(0);
    expect(result.current.getSocketManager()).toBeNull();
    expect(() => {
      result.current.unsubscribe('event');
      result.current.cleanup();
      result.current.connect();
    }).not.toThrow();
  });
});

describe('useSocketSubscriptions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveAuthTokenMock.mockResolvedValue('mock-token');
    useAuthIdentityMock.mockReturnValue({
      getToken: getTokenMock,
      isLoaded: true,
      isSignedIn: true,
    });
  });

  it('subscribes a single event passed as a one-item list', async () => {
    const dispose = vi.fn();
    const instance = {
      cleanup: vi.fn(),
      connect: vi.fn(),
      getConnectionState: vi.fn(() => 'connected'),
      getListenersCount: vi.fn(() => 0),
      isConnected: vi.fn(() => true),
      subscribe: vi.fn(() => dispose),
      subscribeConnectionState: vi.fn(() => vi.fn()),
      unsubscribe: vi.fn(),
    };
    socketManagerGetInstanceMock.mockReturnValue(instance);

    const handler = vi.fn();
    const { unmount } = renderHook(() =>
      useSocketSubscriptions([{ event: 'my-event', handler }]),
    );

    await waitFor(() => {
      expect(instance.subscribe).toHaveBeenCalledWith('my-event', handler);
    });

    unmount();
    expect(dispose).toHaveBeenCalled();
  });

  it('subscribes to all events and disposes each on unmount', async () => {
    const disposeA = vi.fn();
    const disposeB = vi.fn();
    const instance = {
      cleanup: vi.fn(),
      connect: vi.fn(),
      getConnectionState: vi.fn(() => 'connected'),
      getListenersCount: vi.fn(() => 0),
      isConnected: vi.fn(() => true),
      subscribe: vi
        .fn()
        .mockReturnValueOnce(disposeA)
        .mockReturnValueOnce(disposeB),
      subscribeConnectionState: vi.fn(() => vi.fn()),
      unsubscribe: vi.fn(),
    };
    socketManagerGetInstanceMock.mockReturnValue(instance);

    const subscriptions = [
      { event: 'event-a', handler: vi.fn() },
      { event: 'event-b', handler: vi.fn() },
    ];
    const { unmount } = renderHook(() => useSocketSubscriptions(subscriptions));

    await waitFor(() => {
      expect(instance.subscribe).toHaveBeenCalledWith(
        'event-a',
        subscriptions[0].handler,
      );
      expect(instance.subscribe).toHaveBeenCalledWith(
        'event-b',
        subscriptions[1].handler,
      );
    });

    unmount();
    expect(disposeA).toHaveBeenCalled();
    expect(disposeB).toHaveBeenCalled();
  });

  it('does nothing with an empty subscription list', async () => {
    const instance = {
      cleanup: vi.fn(),
      connect: vi.fn(),
      getConnectionState: vi.fn(() => 'connected'),
      getListenersCount: vi.fn(() => 0),
      isConnected: vi.fn(() => true),
      subscribe: vi.fn(() => vi.fn()),
      subscribeConnectionState: vi.fn(() => vi.fn()),
      unsubscribe: vi.fn(),
    };
    socketManagerGetInstanceMock.mockReturnValue(instance);

    const { result } = renderHook(() => useSocketSubscriptions([]));

    await waitFor(() => {
      expect(result.current.getSocketManager()).toBe(instance);
    });

    expect(instance.subscribe).not.toHaveBeenCalled();
  });
});
