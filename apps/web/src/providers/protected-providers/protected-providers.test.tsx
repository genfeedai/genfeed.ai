// @vitest-environment jsdom
'use client';

import type { GlobalModalsProviderProps } from '@genfeedai/props/modals/global-modals.props';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProtectedProviders, {
  ProtectedAuthTokenProvider,
  TOKEN_WAIT_TIMEOUT_MS,
} from '@/providers/protected-providers/protected-providers';

const globalModalRendererMock = vi.fn();
const useAuthMock = vi.fn();
const getPlaywrightAuthStateMock = vi.fn();
const hasPlaywrightJwtTokenMock = vi.fn();
const redirectToLoginWithoutSessionMock = vi.fn();

vi.mock('@/lib/auth/redirect-without-session', () => ({
  redirectToLoginWithoutSession: (signal: AbortSignal) =>
    redirectToLoginWithoutSessionMock(signal),
}));

vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => useAuthMock(),
}));

vi.mock('@genfeedai/helpers/auth/auth.helper', () => ({
  getPlaywrightAuthState: () => getPlaywrightAuthStateMock(),
  hasPlaywrightJwtToken: () => hasPlaywrightJwtTokenMock(),
  resolveAuthToken: (getToken: () => Promise<string | null>) => getToken(),
}));

// Better Auth on (default): the auth gate must run so tests can exercise it.
vi.mock('@genfeedai/auth-client', () => ({
  isBetterAuthEnabled: () => true,
  useBetterAuthIdentity: vi.fn(),
}));

vi.mock('@genfeedai/contexts/ui/asset-selection-context', () => ({
  AssetSelectionProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

vi.mock('@genfeedai/contexts/ui/background-task-context', () => ({
  BackgroundTaskProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-provider', () => ({
  BrandProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ organizationId: null, settings: null }),
}));

vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  UserProvider: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="user-provider">{children}</div>
  ),
  useCurrentUser: () => ({ currentUser: null }),
}));

// LocaleCookieSync is mounted for real inside GlobalModalsProvider, so its
// dependencies have to resolve here even though this file asserts the provider
// stack rather than the sync itself. With no stored preference,
// resolvePreferredLocale() returns undefined and the sync is a no-op — its own
// behaviour is covered by providers/locale-sync/locale-cookie-sync.test.tsx.
vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({ settings: null }),
}));

vi.mock('@providers/access-state/access-state.provider', () => ({
  AccessStateProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

vi.mock('@providers/api-status/api-status.provider', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@providers/elements/elements.provider', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/providers/global-modals/global-modals.provider', () => ({
  GlobalModalsProvider: ({
    children,
    renderModal,
  }: GlobalModalsProviderProps) => {
    globalModalRendererMock(renderModal);
    return children;
  },
}));

vi.mock('@providers/promptbar/promptbar.provider', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@providers/theme-sync/theme-preference-sync', () => ({
  default: () => <span data-testid="theme-preference-sync" />,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  clearTokenCache: vi.fn(),
  useAuthedService: () => vi.fn(),
}));

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));

describe('ProtectedProviders', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPlaywrightAuthStateMock.mockReturnValue(null);
    hasPlaywrightJwtTokenMock.mockReturnValue(false);
    redirectToLoginWithoutSessionMock.mockResolvedValue(false);
    useAuthMock.mockReturnValue({
      getToken: vi.fn().mockResolvedValue('jwt-token'),
      isLoaded: true,
      isSignedIn: true,
      orgId: null,
      sessionId: 'session-1',
      userId: 'user-1',
    });
  });

  it('renders children through the provider stack', async () => {
    render(
      <ProtectedProviders>
        <span data-testid="child">hello</span>
      </ProtectedProviders>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('child')).toHaveTextContent('hello');
    });
    expect(screen.getByTestId('user-provider')).toContainElement(
      screen.getByTestId('theme-preference-sync'),
    );
  });

  it('forwards the host modal renderer through the authenticated provider stack', async () => {
    const renderModal = vi.fn((_kind: string, child: React.ReactNode) => child);
    render(
      <ProtectedProviders renderModal={renderModal}>
        <span data-testid="host-rendered-child">content</span>
      </ProtectedProviders>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('host-rendered-child')).toBeInTheDocument();
    });
    expect(globalModalRendererMock).toHaveBeenLastCalledWith(renderModal);
  });

  it('always renders ElementsProvider and PromptBarProvider regardless of enabled flags', async () => {
    const { container } = render(
      <ProtectedProviders
        includeElementsProvider={false}
        includePromptBarProvider={false}
      >
        <span data-testid="child">content</span>
      </ProtectedProviders>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('child')).toBeInTheDocument();
    });
    expect(container.firstChild).toBeTruthy();
  });

  it('conditionally wraps AssetSelectionProvider', async () => {
    render(
      <ProtectedProviders includeAssetSelectionProvider={false}>
        <span data-testid="child">no-assets</span>
      </ProtectedProviders>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('child')).toHaveTextContent('no-assets');
    });
  });

  it('does not render protected children until a jwt token is available', async () => {
    useAuthMock.mockReturnValue({
      getToken: vi.fn().mockResolvedValue(null),
      isLoaded: true,
      isSignedIn: true,
      orgId: null,
      sessionId: 'session-1',
      userId: 'user-1',
    });

    render(
      <ProtectedProviders>
        <span data-testid="child">blocked</span>
      </ProtectedProviders>,
    );

    await waitFor(() => {
      expect(screen.queryByTestId('child')).not.toBeInTheDocument();
    });
  });

  it('renders protected children when playwright auth has a cached jwt token', async () => {
    getPlaywrightAuthStateMock.mockReturnValue({
      isLoaded: true,
      isSignedIn: true,
      orgId: 'org-1',
      publicMetadata: { brand: 'brand-1' },
      userId: 'user-1',
    });
    hasPlaywrightJwtTokenMock.mockReturnValue(true);
    useAuthMock.mockReturnValue({
      getToken: vi.fn().mockResolvedValue(null),
      isLoaded: false,
      isSignedIn: false,
      orgId: null,
      sessionId: null,
      userId: null,
    });

    render(
      <ProtectedProviders>
        <span data-testid="child">playwright-auth</span>
      </ProtectedProviders>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('child')).toHaveTextContent('playwright-auth');
    });
  });

  it('asks for the sign-in redirect when the session read finds nobody and this visit never had one', async () => {
    useAuthMock.mockReturnValue({
      getToken: vi.fn().mockResolvedValue(null),
      isLoaded: true,
      isSignedIn: false,
      orgId: null,
      sessionId: null,
      userId: null,
    });

    render(
      <ProtectedProviders authPendingFallback={<span data-testid="pending" />}>
        <span data-testid="child">hidden</span>
      </ProtectedProviders>,
    );

    await waitFor(() => {
      expect(redirectToLoginWithoutSessionMock).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('pending')).toBeInTheDocument();
    expect(screen.queryByTestId('child')).not.toBeInTheDocument();
  });

  it('does not ask while the session read is still pending', async () => {
    useAuthMock.mockReturnValue({
      getToken: vi.fn().mockResolvedValue(null),
      isLoaded: false,
      isSignedIn: false,
      orgId: null,
      sessionId: null,
      userId: null,
    });

    render(
      <ProtectedProviders authPendingFallback={<span data-testid="pending" />}>
        <span data-testid="child">hidden</span>
      </ProtectedProviders>,
    );

    expect(screen.getByTestId('pending')).toBeInTheDocument();
    expect(redirectToLoginWithoutSessionMock).not.toHaveBeenCalled();
  });

  it('acquires a fresh token when the authenticated session changes', async () => {
    const firstGetToken = vi.fn().mockResolvedValue('session-1-token');
    const secondGetToken = vi.fn().mockResolvedValue('session-2-token');
    useAuthMock.mockReturnValue({
      getToken: firstGetToken,
      isLoaded: true,
      isSignedIn: true,
      orgId: 'org-1',
      sessionId: 'session-1',
      userId: 'user-1',
    });

    const { rerender } = render(
      <ProtectedProviders>
        <span data-testid="child">session-token</span>
      </ProtectedProviders>,
    );

    await waitFor(() => expect(firstGetToken).toHaveBeenCalledTimes(1));

    useAuthMock.mockReturnValue({
      getToken: secondGetToken,
      isLoaded: true,
      isSignedIn: true,
      orgId: 'org-1',
      sessionId: 'session-2',
      userId: 'user-1',
    });
    rerender(
      <ProtectedProviders>
        <span data-testid="child">session-token</span>
      </ProtectedProviders>,
    );

    await waitFor(() => expect(secondGetToken).toHaveBeenCalledTimes(1));
    expect(firstGetToken).toHaveBeenCalledTimes(1);
  });

  it('reuses a pre-resolved session token from ProtectedAuthTokenProvider without flashing fallback', async () => {
    const getToken = vi.fn().mockResolvedValue('preloaded-jwt-token');
    useAuthMock.mockReturnValue({
      getToken,
      isLoaded: true,
      isSignedIn: true,
      orgId: 'org-1',
      sessionId: 'session-preload',
      userId: 'user-1',
    });

    const { rerender } = render(
      <ProtectedAuthTokenProvider>
        <span data-testid="pre-gate">waiting-on-flags</span>
      </ProtectedAuthTokenProvider>,
    );

    await waitFor(() => expect(getToken).toHaveBeenCalledTimes(1));

    // Once upstream gates open, ProtectedProviders mounts and renders immediately
    // with the pre-resolved token instead of flashing pending fallback or
    // repeating the token exchange.
    rerender(
      <ProtectedAuthTokenProvider>
        <ProtectedProviders
          authPendingFallback={<span data-testid="pending">loading</span>}
        >
          <span data-testid="child">instant-workspace</span>
        </ProtectedProviders>
      </ProtectedAuthTokenProvider>,
    );

    expect(screen.getByTestId('child')).toHaveTextContent('instant-workspace');
    expect(screen.queryByTestId('pending')).not.toBeInTheDocument();
    expect(getToken).toHaveBeenCalledTimes(1);
  });

  describe('when the session token never arrives', () => {
    function renderWithFailureFallback(): void {
      render(
        <ProtectedProviders
          authPendingFallback={<span>loading frame</span>}
          authFailureFallback={(retry) => (
            <button type="button" onClick={retry}>
              Try again
            </button>
          )}
        >
          <span data-testid="child">workspace</span>
        </ProtectedProviders>,
      );
    }

    it('shows the loading frame first, then the failure fallback after the wait limit', async () => {
      vi.useFakeTimers();
      try {
        useAuthMock.mockReturnValue({
          getToken: vi.fn().mockResolvedValue(null),
          isLoaded: true,
          isSignedIn: true,
          orgId: null,
          sessionId: 'session-1',
          userId: 'user-1',
        });
        renderWithFailureFallback();

        await act(() => vi.advanceTimersByTimeAsync(TOKEN_WAIT_TIMEOUT_MS - 1));
        expect(screen.getByText('loading frame')).toBeInTheDocument();
        expect(
          screen.queryByRole('button', { name: 'Try again' }),
        ).not.toBeInTheDocument();

        await act(() => vi.advanceTimersByTimeAsync(2));
        expect(
          screen.getByRole('button', { name: 'Try again' }),
        ).toBeInTheDocument();
        expect(screen.queryByTestId('child')).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it('asks for the token again after Try again and opens the workspace once it comes', async () => {
      vi.useFakeTimers();
      try {
        const getToken = vi.fn().mockResolvedValue(null);
        useAuthMock.mockReturnValue({
          getToken,
          isLoaded: true,
          isSignedIn: true,
          orgId: null,
          sessionId: 'session-1',
          userId: 'user-1',
        });
        renderWithFailureFallback();
        await act(() => vi.advanceTimersByTimeAsync(TOKEN_WAIT_TIMEOUT_MS + 1));

        getToken.mockResolvedValue('jwt-token');
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        await act(() => vi.advanceTimersByTimeAsync(10));

        expect(screen.getByTestId('child')).toHaveTextContent('workspace');
        expect(
          screen.queryByRole('button', { name: 'Try again' }),
        ).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it('backs off instead of polling every 150 ms for the whole wait', async () => {
      vi.useFakeTimers();
      try {
        const getToken = vi.fn().mockResolvedValue(null);
        useAuthMock.mockReturnValue({
          getToken,
          isLoaded: true,
          isSignedIn: true,
          orgId: null,
          sessionId: 'session-1',
          userId: 'user-1',
        });
        renderWithFailureFallback();
        await act(() => vi.advanceTimersByTimeAsync(TOKEN_WAIT_TIMEOUT_MS));

        expect(getToken.mock.calls.length).toBeLessThan(20);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
