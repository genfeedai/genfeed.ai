// @vitest-environment jsdom
'use client';

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AppIntlProvider from '@app-i18n/AppIntlProvider';
import { readConversationComposerDraft } from '@genfeedai/agent/stores/conversation-composer-draft.store';
import {
  getSignedOutMessageContinuation,
  keepSignedOutMessage,
  moveSignedOutMessageToDraft,
} from '@genfeedai/agent/stores/signed-out-message.store';
import {
  fireEvent,
  render as renderView,
  screen,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { useConsentSlotStore } from '@/components/consent/consent-slot.store';

function render(children: ReactNode) {
  return renderView(<AppIntlProvider locale="en">{children}</AppIntlProvider>);
}

let OnboardingSetupLayout: typeof import('./layout').default;
let isSignedIn = true;
const navigationMocks = vi.hoisted(() => ({
  pathname: '/onboarding/brand',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => navigationMocks.pathname,
}));

const protectedAuthGateMock = vi.fn(
  ({ children }: { children: React.ReactNode }) =>
    isSignedIn ? (
      <div data-testid="protected-auth-gate">{children}</div>
    ) : (
      <div data-testid="auth-gated" />
    ),
);

vi.mock('@contexts/user/brand-context/brand-provider', () => ({
  BrandProvider: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="brand-provider">{children}</div>
  ),
}));

vi.mock('@contexts/user/user-context/user-context', () => ({
  UserProvider: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="user-provider">{children}</div>
  ),
}));

vi.mock('@providers/api-status/api-status.provider', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="api-status-provider">{children}</div>
  ),
}));

const sessionState = vi.hoisted(() => ({
  data: null as null | {
    session: { impersonatedBy: string };
    user: { email: string; name: string };
  },
}));

vi.mock('@genfeedai/auth-client', () => ({
  authClient: { admin: { stopImpersonating: vi.fn() } },
  useSession: () => ({ data: sessionState.data }),
}));

vi.mock('@/providers/protected-providers/protected-providers', () => ({
  ProtectedAuthGate: (props: { children: React.ReactNode }) =>
    protectedAuthGateMock(props),
}));

vi.mock('@providers/theme-sync/theme-preference-sync', () => ({
  default: () => <div data-testid="theme-preference-sync" />,
}));

vi.mock('@ui/display/error-boundary/ErrorBoundary', () => ({
  ErrorBoundary: ({
    children,
    title,
    description,
  }: {
    children: React.ReactNode;
    title: string;
    description: string;
  }) => (
    <div
      data-testid="error-boundary"
      data-title={title}
      data-description={description}
    >
      {children}
    </div>
  ),
}));

vi.mock('./onboarding-funnel-analytics', () => ({
  default: () => <div data-testid="onboarding-funnel-analytics" />,
}));

const platformFlagsState = vi.hoisted(() => ({
  isReady: true,
  isUnavailable: false,
}));
const notifyPlatformFlagsChangedMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/platform-flags/use-platform-flags', () => ({
  usePlatformFlags: () => ({ flags: {}, ...platformFlagsState }),
}));

vi.mock('@/lib/platform-flags/platform-flags-sync', () => ({
  notifyPlatformFlagsChanged: notifyPlatformFlagsChangedMock,
}));

vi.mock('@/components/analytics/AnalyticsOrganizationSync', () => ({
  default: () => <div data-testid="analytics-organization-sync" />,
}));

describe('app/(onboarding)/layout.tsx', () => {
  beforeAll(async () => {
    OnboardingSetupLayout = (await import('./layout')).default;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    isSignedIn = true;
    sessionState.data = null;
    platformFlagsState.isReady = true;
    platformFlagsState.isUnavailable = false;
    navigationMocks.pathname = '/onboarding/brand';
    delete process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED;
    delete process.env.NEXT_PUBLIC_DESKTOP_SHELL;
  });

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED;
    delete process.env.NEXT_PUBLIC_DESKTOP_SHELL;
  });

  it('keeps an exported contract in place', () => {
    const source = readFileSync(
      join(process.cwd(), 'app/(onboarding)/layout.tsx'),
      'utf8',
    );

    expect(source).toContain('export ');
  });

  it('wraps onboarding providers in the protected auth gate', () => {
    render(
      <OnboardingSetupLayout>
        <span data-testid="child">hello</span>
      </OnboardingSetupLayout>,
    );

    expect(screen.getByTestId('protected-auth-gate')).toBeInTheDocument();
    expect(screen.getByTestId('api-status-provider')).toBeInTheDocument();
    expect(screen.getByTestId('user-provider')).toBeInTheDocument();
    expect(screen.getByTestId('theme-preference-sync')).toBeInTheDocument();
    expect(screen.getByTestId('brand-provider')).toBeInTheDocument();
    expect(screen.getByTestId('error-boundary')).toBeInTheDocument();
    expect(screen.getByTestId('error-boundary')).toHaveAttribute(
      'data-title',
      'Onboarding Error',
    );
    expect(screen.getByTestId('error-boundary')).toHaveAttribute(
      'data-description',
      'Something went wrong during setup. Please try again.',
    );
    expect(
      screen.getByTestId('onboarding-funnel-analytics'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('analytics-organization-sync'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('child')).toHaveTextContent('hello');
  });

  it("keeps a new account's claim to the message they typed signed out", () => {
    const link = getSignedOutMessageContinuation(
      keepSignedOutMessage('Make a reel') ?? '',
    );
    window.history.replaceState({}, '', `/onboarding?${link.split('?')[1]}`);
    render(<OnboardingSetupLayout>hello</OnboardingSetupLayout>);
    window.history.replaceState({}, '', '/onboarding/brand');
    moveSignedOutMessageToDraft('acme:new:0');

    expect(readConversationComposerDraft('acme:new:0').plainText).toBe(
      'Make a reel',
    );
  });

  it('shows the impersonation banner with its Exit on onboarding routes', () => {
    sessionState.data = {
      session: { impersonatedBy: 'operator-1' },
      user: { email: 'e@example.com', name: 'E Member' },
    };

    render(
      <OnboardingSetupLayout>
        <span data-testid="child">hello</span>
      </OnboardingSetupLayout>,
    );

    expect(screen.getByTestId('impersonation-banner')).toHaveTextContent(
      'Viewing as E Member',
    );
    expect(screen.getByRole('button', { name: 'Exit' })).toBeInTheDocument();
    expect(screen.getByTestId('child')).toBeInTheDocument();
  });

  it('keeps a place for the privacy choice above the page that scrolls', () => {
    render(
      <OnboardingSetupLayout>
        <span data-testid="child">hello</span>
      </OnboardingSetupLayout>,
    );

    const { slot } = useConsentSlotStore.getState();
    expect(slot).toBeInTheDocument();
    expect(slot?.nextElementSibling).toContainElement(
      screen.getByTestId('child'),
    );
  });

  it('shows no impersonation banner for a normal session', () => {
    render(
      <OnboardingSetupLayout>
        <span data-testid="child">hello</span>
      </OnboardingSetupLayout>,
    );

    expect(screen.queryByTestId('impersonation-banner')).toBeNull();
  });

  it('always uses the protected auth gate regardless of env vars', () => {
    // Better Auth is the only auth layer — ProtectedAuthGate is always active
    // (the old Clerk-era NEXT_PUBLIC_BETTER_AUTH_ENABLED bypass no longer exists)
    process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED = 'any-value';

    render(
      <OnboardingSetupLayout>
        <span data-testid="child">hello</span>
      </OnboardingSetupLayout>,
    );

    expect(screen.getByTestId('protected-auth-gate')).toBeInTheDocument();
    expect(protectedAuthGateMock).toHaveBeenCalled();
    expect(screen.getByTestId('child')).toHaveTextContent('hello');
  });

  it('renders desktop onboarding through the protected auth gate when signed in', () => {
    process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED = 'pk_test_fake';
    process.env.NEXT_PUBLIC_DESKTOP_SHELL = '1';
    navigationMocks.pathname = '/onboarding/summary';

    render(
      <OnboardingSetupLayout>
        <span data-testid="child">hello</span>
      </OnboardingSetupLayout>,
    );

    expect(screen.getByTestId('protected-auth-gate')).toBeInTheDocument();
    expect(protectedAuthGateMock).toHaveBeenCalled();
    expect(screen.getByTestId('child')).toHaveTextContent('hello');
  });

  it('gates desktop onboarding when signed out', () => {
    isSignedIn = false;
    process.env.NEXT_PUBLIC_DESKTOP_SHELL = '1';
    navigationMocks.pathname = '/onboarding/summary';

    render(
      <OnboardingSetupLayout>
        <span data-testid="child">hello</span>
      </OnboardingSetupLayout>,
    );

    expect(screen.getByTestId('auth-gated')).toBeInTheDocument();
    expect(protectedAuthGateMock).toHaveBeenCalled();
    expect(screen.queryByTestId('child')).not.toBeInTheDocument();
  });

  it.each(['/onboarding/brand', '/onboarding/providers'])(
    'gates desktop %s when signed out',
    (pathname) => {
      isSignedIn = false;
      process.env.NEXT_PUBLIC_DESKTOP_SHELL = '1';
      navigationMocks.pathname = pathname;

      render(
        <OnboardingSetupLayout>
          <span data-testid="child">hello</span>
        </OnboardingSetupLayout>,
      );

      expect(screen.getByTestId('auth-gated')).toBeInTheDocument();
      expect(screen.queryByTestId('child')).not.toBeInTheDocument();
    },
  );

  it('shows a spinner and no children while platform flags are pending', () => {
    platformFlagsState.isReady = false;

    render(
      <OnboardingSetupLayout>
        <span data-testid="child">hello</span>
      </OnboardingSetupLayout>,
    );

    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.queryByTestId('child')).not.toBeInTheDocument();
  });

  it('shows a retryable error instead of a blank page when platform flags fail', () => {
    platformFlagsState.isReady = false;
    platformFlagsState.isUnavailable = true;

    render(
      <OnboardingSetupLayout>
        <span data-testid="child">hello</span>
      </OnboardingSetupLayout>,
    );

    expect(
      screen.getByTestId('platform-flags-unavailable'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('child')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button'));

    expect(notifyPlatformFlagsChangedMock).toHaveBeenCalledTimes(1);
  });
});
