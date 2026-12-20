// @vitest-environment jsdom
import { readConversationComposerDraft } from '@genfeedai/agent/stores/conversation-composer-draft.store';
import {
  getSignedOutMessageContinuation,
  keepSignedOutMessage,
  moveSignedOutMessageToDraft,
} from '@genfeedai/agent/stores/signed-out-message.store';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProtectedLayoutClient from './protected-layout-client';

const platformState = vi.hoisted(() => ({
  flags: { studio: false },
  isReady: false,
  isUnavailable: false,
}));
// Times the shell asked the platform-flags sync to re-read after an outage.
const flagsSync = vi.hoisted(() => ({ retries: 0 }));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

vi.mock('@/lib/platform-flags/use-platform-flags', () => ({
  usePlatformFlags: () => platformState,
}));
vi.mock('@/lib/platform-flags/platform-flags-sync', () => ({
  notifyPlatformFlagsChanged: () => {
    flagsSync.retries += 1;
  },
}));
vi.mock('@/hooks/auth/use-auth-user', () => ({
  useAuthUser: () => ({ user: null }),
}));
vi.mock('@/lib/analytics', () => ({ identifyAnalyticsUser: () => undefined }));
vi.mock('@/lib/workspace-shell/workspace-shell-telemetry', () => ({
  captureWorkspaceShellSession: () => undefined,
}));
// Boot pieces render a marker so the tests can see what is mounted.
vi.mock('@genfeedai/auth-client', () => ({
  isBetterAuthEnabled: () => true,
  SessionKeepAlive: () => <span>Session keep-alive</span>,
  SignedOutRedirect: ({ href }: { href: string }) => (
    <span>Sign out to {href}</span>
  ),
  useBetterAuthIdentity: () => ({
    getToken: async () => null,
    isLoaded: false,
    isSignedIn: false,
    orgId: null,
    sessionId: null,
    userId: null,
  }),
}));
vi.mock('@/providers/protected-providers/protected-providers', () => ({
  ProtectedAuthTokenProvider: ({ children }: { children: ReactNode }) => (
    <section aria-label="Auth token preloader">{children}</section>
  ),
}));
vi.mock('./api-auth-bridge', () => ({
  default: () => <span>API auth bridge</span>,
}));
vi.mock('@/hooks/feature-flags/provider', () => ({
  FeatureFlagProvider: ({
    children,
    defaults,
  }: {
    children: ReactNode;
    defaults: unknown;
  }) => (
    <section aria-label="Feature flags">
      <output>{JSON.stringify(defaults)}</output>
      {children}
    </section>
  ),
}));
vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    RoutedOrganizationProvider: ({ children }: { children: ReactNode }) => (
      <section aria-label="Organization scope">{children}</section>
    ),
  }),
);
vi.mock('./routed-organization-boundary', () => ({
  default: ({ children }: { children: ReactNode }) => children,
  RoutedOrganizationPageGate: ({ children }: { children: ReactNode }) =>
    children,
}));
vi.mock('./platform-module-route-gate', () => ({
  default: ({ children }: { children: ReactNode }) => (
    <section aria-label="Module route gate">{children}</section>
  ),
}));
vi.mock('@/lib/boot-record/use-boot-record', () => ({
  BOOT_BUILD_ID: 'test',
  useBootRecord: () => null,
}));
vi.mock('@/components/providers/boot-record/BootRecordGuard', () => ({
  default: () => null,
}));
vi.mock('@/components/providers/device-stores/DeviceStoreScope', () => ({
  default: () => null,
}));
vi.mock(
  '@/components/providers/persisted-query-cache/PersistedQueryCacheGate',
  () => ({
    default: ({ children }: { children: ReactNode }) => (
      <section aria-label="Persisted query cache">{children}</section>
    ),
  }),
);
vi.mock('@/components/layouts/protected/app-protected-layout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@ui/display/error-boundary/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@ui/error/ErrorFallback', () => ({
  ErrorFallback: ({
    title,
    resetErrorBoundary,
  }: {
    title: string;
    resetErrorBoundary: () => void;
  }) => (
    <div role="alert">
      {title}
      <button type="button" onClick={resetErrorBoundary}>
        Try again
      </button>
    </div>
  ),
}));

describe('protected shell platform flags recovery', () => {
  beforeEach(() => {
    flagsSync.retries = 0;
    platformState.isReady = false;
    platformState.isUnavailable = false;
  });

  it('waits for confirmed flags before mounting the module route gate', () => {
    render(
      <ProtectedLayoutClient>
        <p>Workspace</p>
      </ProtectedLayoutClient>,
    );

    expect(
      screen.getByRole('status', { name: 'Loading your workspace' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Workspace')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Module route gate' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Feature flags' }),
    ).not.toBeInTheDocument();
  });

  it('starts session, auth bridge and organization boot while flags load', () => {
    render(
      <ProtectedLayoutClient>
        <p>Workspace</p>
      </ProtectedLayoutClient>,
    );

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText('Session keep-alive')).toBeInTheDocument();
    expect(screen.getByText('Sign out to /login')).toBeInTheDocument();
    expect(screen.getByText('API auth bridge')).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'Organization scope' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'Auth token preloader' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'Persisted query cache' }),
    ).toBeInTheDocument();
  });

  it('offers retry after an outage and mounts the shell after recovery', () => {
    platformState.isUnavailable = true;
    const { rerender } = render(
      <ProtectedLayoutClient>
        <p>Workspace</p>
      </ProtectedLayoutClient>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Workspace settings unavailable',
    );
    expect(
      screen.queryByRole('region', { name: 'Module route gate' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(flagsSync.retries).toBe(1);

    platformState.isReady = true;
    platformState.isUnavailable = false;
    rerender(
      <ProtectedLayoutClient>
        <p>Workspace</p>
      </ProtectedLayoutClient>,
    );

    expect(screen.getByText('Workspace')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'Module route gate' }),
    ).toHaveTextContent('Workspace');
    expect(
      screen.getByRole('region', { name: 'Feature flags' }),
    ).toHaveTextContent('{"studio":false}');
  });

  it('claims the message typed signed out while flags still load', () => {
    const link = getSignedOutMessageContinuation(
      keepSignedOutMessage('Make a reel') ?? '',
    );
    window.history.replaceState({}, '', link);
    render(
      <ProtectedLayoutClient>
        <p>Workspace</p>
      </ProtectedLayoutClient>,
    );
    window.history.replaceState({}, '', '/onboarding');
    moveSignedOutMessageToDraft('acme:new:0');

    expect(readConversationComposerDraft('acme:new:0').plainText).toBe(
      'Make a reel',
    );
  });
});
