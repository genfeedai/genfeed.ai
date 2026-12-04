import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const appState = vi.hoisted(() => ({
  addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  currentState: 'active',
}));

const socket = vi.hoisted(() => ({
  connect: vi.fn(),
  disconnect: vi.fn(),
  getConnectionState: vi.fn(() => 'disconnected' as const),
  off: vi.fn(),
  on: vi.fn(),
  send: vi.fn(),
}));

const sentry = vi.hoisted(() => ({
  captureException: vi.fn(),
}));

vi.mock('react-native', () => ({ AppState: appState }));

vi.mock('@/services/websocket.service', () => ({
  websocketService: socket,
}));

vi.mock('@/services/sentry.service', () => ({
  sentryService: sentry,
}));

import { useMobileAuth } from '@/contexts/auth-context';
import { useWebSocket } from '@/hooks/use-websocket';

describe('useWebSocket', () => {
  let connectedTokens: string[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    connectedTokens = [];
    socket.connect.mockImplementation((token: string) => {
      connectedTokens.push(token);
    });
  });

  it('connects with the current authentication token', async () => {
    vi.mocked(useMobileAuth).mockReturnValue({
      getToken: vi.fn().mockResolvedValue('test-token'),
      isSignedIn: true,
    } as unknown as ReturnType<typeof useMobileAuth>);

    renderHook(() => useWebSocket());

    await waitFor(() => {
      expect(connectedTokens).toEqual(['test-token']);
    });
  });

  it('reports authentication token failures', async () => {
    const tokenError = new Error('Token unavailable');
    vi.mocked(useMobileAuth).mockReturnValue({
      getToken: vi.fn().mockRejectedValue(tokenError),
      isSignedIn: true,
    } as unknown as ReturnType<typeof useMobileAuth>);

    renderHook(() => useWebSocket());

    await waitFor(() => {
      expect(sentry.captureException.mock.calls).toEqual([
        [tokenError, { operation: 'getWebSocketToken' }],
      ]);
    });
    expect(connectedTokens).toEqual([]);
  });

  it('does not connect when sign-out supersedes a pending token lookup', async () => {
    let resolveToken!: (token: string) => void;
    const getToken = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveToken = resolve;
        }),
    );
    let isSignedIn = true;
    vi.mocked(useMobileAuth).mockImplementation(
      () =>
        ({ getToken, isSignedIn }) as unknown as ReturnType<
          typeof useMobileAuth
        >,
    );

    const { rerender } = renderHook(() => useWebSocket());
    await waitFor(() => expect(getToken.mock.calls.length).toBe(1));

    isSignedIn = false;
    rerender();
    await act(async () => {
      resolveToken('stale-token');
    });

    expect(connectedTokens).toEqual([]);
  });

  it('does not connect when the hook unmounts during a pending token lookup', async () => {
    let resolveToken!: (token: string) => void;
    const getToken = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveToken = resolve;
        }),
    );
    vi.mocked(useMobileAuth).mockReturnValue({
      getToken,
      isSignedIn: true,
    } as unknown as ReturnType<typeof useMobileAuth>);

    const { unmount } = renderHook(() => useWebSocket());
    await waitFor(() => expect(getToken.mock.calls.length).toBe(1));

    unmount();
    await act(async () => {
      resolveToken('stale-token');
    });

    expect(connectedTokens).toEqual([]);
  });

  it('connects with the latest token when a newer connect supersedes an older one', async () => {
    const resolvers: Array<(token: string) => void> = [];
    const getToken = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    vi.mocked(useMobileAuth).mockReturnValue({
      getToken,
      isSignedIn: true,
    } as unknown as ReturnType<typeof useMobileAuth>);

    const { result } = renderHook(() => useWebSocket());
    await waitFor(() => expect(getToken.mock.calls.length).toBe(1));

    act(() => {
      void result.current.connect();
    });
    await act(async () => {
      resolvers[1]('fresh-token');
      resolvers[0]('stale-token');
    });

    expect(connectedTokens).toEqual(['fresh-token']);
  });
});
