import { act, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const stopPushSession = vi.hoisted(() => vi.fn());
const { sentryServiceMock } = vi.hoisted(() => ({
  sentryServiceMock: {
    captureException: vi.fn(),
    init: vi.fn(),
    setUser: vi.fn(),
  },
}));

vi.mock('@/hooks/use-schedule', () => ({ fetchUpcoming: vi.fn() }));
vi.mock('@/services/push-session', () => ({
  clearPushBadge: vi.fn(),
  startPushSession: vi.fn(() => stopPushSession),
}));

vi.mock('@/services/sentry.service', () => ({
  sentryService: sentryServiceMock,
}));

import { useSegments } from 'expo-router';
import RootLayout from '@/app/_layout';
import { useMobileAuth } from '@/contexts/auth-context';
import { clearPushBadge, startPushSession } from '@/services/push-session';

describe('RootLayout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('clears Sentry user state for signed-out sessions', async () => {
    vi.mocked(useMobileAuth).mockReturnValue({
      getToken: vi.fn().mockResolvedValue(null),
      isLoaded: true,
      isSignedIn: false,
      refreshSession: vi.fn(),
      signInWithEmail: vi.fn(),
      signOut: vi.fn(),
      user: null,
    } as unknown as ReturnType<typeof useMobileAuth>);

    render(<RootLayout />);

    await waitFor(() => {
      expect(
        screen.getByTestId('navigation-theme').getAttribute('data-dark'),
      ).toBe('true');
    });
    expect(screen.getByTestId('status-bar').getAttribute('data-style')).toBe(
      'light',
    );
    await waitFor(() => {
      expect(sentryServiceMock.setUser).toHaveBeenCalledWith(null);
    });
  });

  it('enriches Sentry for signed-in users', async () => {
    const getToken = vi.fn().mockResolvedValue('auth-token');

    vi.mocked(useMobileAuth).mockReturnValue({
      getToken,
      isLoaded: true,
      isSignedIn: true,
      refreshSession: vi.fn(),
      signInWithEmail: vi.fn(),
      signOut: vi.fn(),
      user: {
        email: 'qa@genfeed.ai',
        id: 'user_123',
        image: null,
        name: null,
        organizationId: 'org_123',
      },
    } as unknown as ReturnType<typeof useMobileAuth>);

    render(<RootLayout />);

    await waitFor(() => {
      expect(sentryServiceMock.setUser).toHaveBeenCalledWith({
        email: 'qa@genfeed.ai',
        id: 'user_123',
        organizationId: 'org_123',
      });
    });
    expect(
      screen.getByTestId('navigation-theme').getAttribute('data-dark'),
    ).toBe('true');
    expect(screen.getByTestId('status-bar').getAttribute('data-style')).toBe(
      'light',
    );
  });

  it('starts push after the entry screen, and clears the badge on sign-out', async () => {
    const getToken = vi.fn().mockResolvedValue('auth-token');
    let showSegments = (_segments: string[]) => {};
    const setSession = async (isSignedIn: boolean, ...segments: string[]) => {
      vi.mocked(useMobileAuth).mockReturnValue({
        getToken,
        isLoaded: true,
        isSignedIn,
        user: isSignedIn ? { id: 'user_123' } : null,
      } as unknown as ReturnType<typeof useMobileAuth>);
      await act(async () => showSegments(segments));
    };
    vi.mocked(useSegments).mockImplementation(() => {
      const [segments, setSegments] = useState<string[]>([]);
      showSegments = setSegments;
      return segments as unknown as ReturnType<typeof useSegments>;
    });

    await setSession(true);
    await act(async () => {
      render(<RootLayout />);
    });
    await setSession(true, '(public)', 'login');
    expect(startPushSession).not.toHaveBeenCalled();

    await setSession(true, '(protected)', 'welcome');
    await setSession(true, '(protected)', '(tabs)', 'agent');
    expect(startPushSession).toHaveBeenCalledExactlyOnceWith(getToken);
    expect(clearPushBadge).not.toHaveBeenCalled();

    await setSession(false, '(public)', 'login');
    expect(stopPushSession).toHaveBeenCalled();
    expect(clearPushBadge).toHaveBeenCalled();
  });
});
