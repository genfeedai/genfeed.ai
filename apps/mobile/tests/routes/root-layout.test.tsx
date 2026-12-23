import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sentryServiceMock } = vi.hoisted(() => ({
  sentryServiceMock: {
    captureException: vi.fn(),
    init: vi.fn(),
    setUser: vi.fn(),
  },
}));

vi.mock('@/hooks/use-schedule', () => ({ fetchUpcoming: vi.fn() }));
vi.mock('@/hooks/use-push-notifications', () => ({
  usePushNotifications: vi.fn(),
}));

vi.mock('@/services/sentry.service', () => ({
  sentryService: sentryServiceMock,
}));

import RootLayout from '@/app/_layout';
import { useMobileAuth } from '@/contexts/auth-context';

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
});
