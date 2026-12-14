import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const authService = vi.hoisted(() => ({
  clearStoredSession: vi.fn(),
  getJwt: vi.fn(),
  getStoredSession: vi.fn(),
  refreshSession: vi.fn(),
  signInWithEmail: vi.fn(),
  signInWithGoogleIdToken: vi.fn(),
  signOut: vi.fn(),
}));

const notificationsServiceMock = vi.hoisted(() => ({
  getExpoPushToken: vi.fn<() => string | null>(() => null),
  unregisterToken: vi.fn(async () => undefined),
}));

vi.mock('@/services/auth.service', () => ({
  mobileAuthService: authService,
}));

vi.mock('@/services/notifications.service', () => ({
  notificationsService: notificationsServiceMock,
}));

import type * as AuthContextModule from '@/contexts/auth-context';

const { MobileAuthProvider, useMobileAuth } = await vi.importActual<
  typeof AuthContextModule
>('@/contexts/auth-context');

const storedUser = { email: 'old@example.com', id: 'user-old' };
const newUser = { email: 'new@example.com', id: 'user-new' };

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

function wrapper({ children }: { children: ReactNode }) {
  return <MobileAuthProvider>{children}</MobileAuthProvider>;
}

describe('MobileAuthProvider', () => {
  // Stands in for SecureStore: what the service would have persisted.
  let storedCookie: string | null = 'cookie-old';

  beforeEach(() => {
    vi.clearAllMocks();
    storedCookie = 'cookie-old';
    authService.clearStoredSession.mockImplementation(async () => {
      storedCookie = null;
    });
    authService.signOut.mockImplementation(async () => {
      storedCookie = null;
    });
    authService.signInWithEmail.mockImplementation(async () => {
      storedCookie = 'cookie-new';
      return { cookieHeader: 'cookie-new', user: newUser };
    });
    authService.signInWithGoogleIdToken.mockImplementation(async () => {
      storedCookie = 'cookie-new';
      return { cookieHeader: 'cookie-new', user: newUser };
    });
  });

  it('restores a stored session and refreshes it', async () => {
    authService.getStoredSession.mockResolvedValue({
      cookieHeader: 'cookie-old',
      user: storedUser,
    });
    authService.refreshSession.mockResolvedValue({
      ...storedUser,
      email: 'refreshed@example.com',
    });

    const { result } = renderHook(() => useMobileAuth(), { wrapper });

    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.isSignedIn).toBe(true);
    expect(result.current.user?.email).toBe('refreshed@example.com');
    expect(storedCookie).toBe('cookie-old');
  });

  it('clears the stored session when the restore fails and nothing newer signed in', async () => {
    authService.getStoredSession.mockResolvedValue({
      cookieHeader: 'cookie-old',
      user: storedUser,
    });
    authService.refreshSession.mockRejectedValue(new Error('expired'));

    const { result } = renderHook(() => useMobileAuth(), { wrapper });

    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(storedCookie).toBeNull();
    expect(result.current.isSignedIn).toBe(false);
    expect(result.current.user).toBeNull();
  });

  it('keeps a newer sign-in when an older restore fails afterwards', async () => {
    const staleRefresh = createDeferred<typeof storedUser>();
    authService.getStoredSession.mockResolvedValue({
      cookieHeader: 'cookie-old',
      user: storedUser,
    });
    authService.refreshSession.mockReturnValue(staleRefresh.promise);

    const { result } = renderHook(() => useMobileAuth(), { wrapper });
    await waitFor(() =>
      expect(authService.refreshSession.mock.calls.length).toBe(1),
    );

    await act(async () => {
      await result.current.signInWithEmail({
        email: newUser.email,
        password: 'secret',
      });
    });
    expect(result.current.user?.id).toBe('user-new');

    await act(async () => {
      staleRefresh.reject(new Error('expired'));
      await staleRefresh.promise.catch(() => undefined);
    });

    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(storedCookie).toBe('cookie-new');
    expect(result.current.isSignedIn).toBe(true);
    expect(result.current.user?.id).toBe('user-new');
  });

  it('ignores an older restore that succeeds after a newer sign-in', async () => {
    const staleRefresh = createDeferred<typeof storedUser>();
    authService.getStoredSession.mockResolvedValue({
      cookieHeader: 'cookie-old',
      user: storedUser,
    });
    authService.refreshSession.mockReturnValue(staleRefresh.promise);

    const { result } = renderHook(() => useMobileAuth(), { wrapper });
    await waitFor(() =>
      expect(authService.refreshSession.mock.calls.length).toBe(1),
    );

    await act(async () => {
      await result.current.signInWithGoogleIdToken({ idToken: 'id-token' });
    });
    await act(async () => {
      staleRefresh.resolve(storedUser);
      await staleRefresh.promise;
    });

    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.user?.id).toBe('user-new');
  });

  it('does not clear a newer session when a token lookup fails after sign-in', async () => {
    const staleJwt = createDeferred<string | null>();
    authService.getStoredSession.mockResolvedValue({
      cookieHeader: 'cookie-old',
      user: storedUser,
    });
    authService.refreshSession.mockResolvedValue(storedUser);
    authService.getJwt.mockReturnValue(staleJwt.promise);

    const { result } = renderHook(() => useMobileAuth(), { wrapper });
    await waitFor(() => expect(result.current.isSignedIn).toBe(true));

    let tokenPromise: Promise<string | null> = Promise.resolve(null);
    act(() => {
      tokenPromise = result.current.getToken();
    });
    await act(async () => {
      await result.current.signInWithEmail({
        email: newUser.email,
        password: 'secret',
      });
    });
    await act(async () => {
      staleJwt.reject(new Error('expired'));
      await tokenPromise;
    });

    expect(await tokenPromise).toBeNull();
    expect(storedCookie).toBe('cookie-new');
    expect(result.current.user?.id).toBe('user-new');
  });

  it('signs in, then clears credentials on sign-out', async () => {
    authService.getStoredSession.mockResolvedValue({
      cookieHeader: null,
      user: null,
    });

    const { result } = renderHook(() => useMobileAuth(), { wrapper });
    await waitFor(() => expect(result.current.isLoaded).toBe(true));

    await act(async () => {
      await result.current.signInWithEmail({
        email: newUser.email,
        password: 'secret',
      });
    });
    expect(result.current.isSignedIn).toBe(true);

    await act(async () => {
      await result.current.signOut();
    });
    expect(storedCookie).toBeNull();
    expect(result.current.isSignedIn).toBe(false);
  });

  it('unregisters an active push token before completing sign-out', async () => {
    authService.getStoredSession.mockResolvedValue({
      cookieHeader: 'cookie-old',
      user: storedUser,
    });
    authService.refreshSession.mockResolvedValue(storedUser);
    authService.getJwt.mockResolvedValue('jwt-token');
    notificationsServiceMock.getExpoPushToken.mockReturnValue(
      'ExponentPushToken[abc123]',
    );

    const { result } = renderHook(() => useMobileAuth(), { wrapper });
    await waitFor(() => expect(result.current.isSignedIn).toBe(true));

    await act(async () => {
      await result.current.signOut();
    });

    expect(notificationsServiceMock.unregisterToken).toHaveBeenCalledWith(
      'jwt-token',
    );
    expect(storedCookie).toBeNull();
    expect(result.current.isSignedIn).toBe(false);
  });
});
