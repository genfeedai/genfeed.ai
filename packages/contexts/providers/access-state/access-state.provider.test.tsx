// @vitest-environment jsdom
'use client';

import { isSaaS } from '@genfeedai/config/deployment';
import { hasOrganizationBillingHint } from '@genfeedai/config/license';
import { MemberRole, SubscriptionStatus } from '@genfeedai/contracts';
import type { AccessBootstrapState } from '@genfeedai/services/auth/auth.service';
import { UsersService } from '@genfeedai/services/organization/users.service';
import {
  AccessStateProvider,
  useAccessState,
} from '@providers/access-state/access-state.provider';
import { clearClientProtectedBootstrapCache } from '@providers/protected-bootstrap/client-protected-bootstrap';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const useAuthMock = vi.fn();
const useBrandMock = vi.fn();
const useAuthedServiceMock = vi.fn();

vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => useAuthMock(),
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => useBrandMock(),
}));

vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => useAuthedServiceMock,
}));

vi.mock('@genfeedai/helpers/auth/auth.helper', () => ({
  getPlaywrightAuthState: vi.fn(() => null),
}));

vi.mock('@genfeedai/config/deployment', () => ({
  isSaaS: vi.fn(() => true),
}));

vi.mock('@genfeedai/config/license', () => ({
  hasOrganizationBillingHint: vi.fn(() => true),
}));

vi.mock('@genfeedai/services/organization/users.service', () => ({
  UsersService: {
    getInstance: vi.fn(),
  },
}));

const loadClientProtectedBootstrapMock = vi.hoisted(() =>
  vi.fn().mockResolvedValue(null),
);

vi.mock(
  '@providers/protected-bootstrap/client-protected-bootstrap',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@providers/protected-bootstrap/client-protected-bootstrap')
    >()),
    clearClientProtectedBootstrapCache: vi.fn(),
    loadClientProtectedBootstrap: loadClientProtectedBootstrapMock,
  }),
);

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { gcTime: 0, retry: false, staleTime: 0 },
    },
  });

  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
  };
}

describe('AccessStateProvider', () => {
  const initialAccessState: AccessBootstrapState = {
    memberRole: MemberRole.OWNER,
    brandId: 'brand_123',
    creditsBalance: 100,
    hasDismissedAssetGate: false,
    hasEverHadCredits: true,
    hasGeneratedFirstAsset: false,
    isOnboardingCompleted: false,
    isSuperAdmin: false,
    organizationId: 'org_123',
    subscriptionStatus: 'canceled',
    subscriptionTier: 'payg',
    userId: 'user_123',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    loadClientProtectedBootstrapMock.mockResolvedValue(null);
    useAuthMock.mockReturnValue({
      isLoaded: true,
      isSignedIn: true,
      orgId: 'org_123',
      userId: 'authProvider_123',
    });
    useBrandMock.mockReturnValue({
      brandId: 'brand_123',
      organizationId: 'org_123',
    });
    vi.mocked(isSaaS).mockReturnValue(true);
    vi.mocked(hasOrganizationBillingHint).mockReturnValue(true);
  });

  it('derives access flags from bootstrap state', () => {
    function Consumer() {
      const { canAccessApp, hasPaygCredits, isSubscribed, needsOnboarding } =
        useAccessState();

      return (
        <div>
          <span data-testid="subscribed">{String(isSubscribed)}</span>
          <span data-testid="payg">{String(hasPaygCredits)}</span>
          <span data-testid="access">{String(canAccessApp)}</span>
          <span data-testid="needs-onboarding">{String(needsOnboarding)}</span>
        </div>
      );
    }

    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <AccessStateProvider
          hasInitialBootstrap
          initialAccessState={initialAccessState}
        >
          <Consumer />
        </AccessStateProvider>
      </Wrapper>,
    );

    expect(screen.getByTestId('subscribed')).toHaveTextContent('false');
    expect(screen.getByTestId('payg')).toHaveTextContent('true');
    expect(screen.getByTestId('access')).toHaveTextContent('false');
    expect(screen.getByTestId('needs-onboarding')).toHaveTextContent('true');
  });

  it('uses bootstrap state without forcing a fresh fetch on mount', () => {
    function Consumer() {
      const { accessState } = useAccessState();

      return (
        <div>
          <span data-testid="user-id">{accessState?.userId}</span>
        </div>
      );
    }

    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <AccessStateProvider
          hasInitialBootstrap
          initialAccessState={initialAccessState}
        >
          <Consumer />
        </AccessStateProvider>
      </Wrapper>,
    );

    expect(screen.getByTestId('user-id')).toHaveTextContent('user_123');
    expect(useAuthedServiceMock).not.toHaveBeenCalled();
  });

  it('treats a null bootstrap access state as hydrated empty data', () => {
    function Consumer() {
      const { accessState } = useAccessState();

      return (
        <div>
          <span data-testid="access-state">
            {accessState?.userId ?? 'none'}
          </span>
        </div>
      );
    }

    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <AccessStateProvider hasInitialBootstrap initialAccessState={null}>
          <Consumer />
        </AccessStateProvider>
      </Wrapper>,
    );

    expect(screen.getByTestId('access-state')).toHaveTextContent('none');
    expect(useAuthedServiceMock).not.toHaveBeenCalled();
  });

  it('loads access state from bootstrap even before brand context has an organizationId', async () => {
    useBrandMock.mockReturnValue({
      brandId: '',
      organizationId: '',
    });
    loadClientProtectedBootstrapMock.mockResolvedValue({
      accessState: {
        ...initialAccessState,
        brandId: '',
      },
    });
    useAuthedServiceMock.mockResolvedValue({});

    function Consumer() {
      const { accessState, isLoading } = useAccessState();

      return (
        <div>
          <span data-testid="access-org">
            {accessState?.organizationId ?? 'none'}
          </span>
          <span data-testid="access-loading">{String(isLoading)}</span>
        </div>
      );
    }

    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <AccessStateProvider>
          <Consumer />
        </AccessStateProvider>
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('access-org')).toHaveTextContent('org_123');
    });
    expect(loadClientProtectedBootstrapMock).toHaveBeenCalled();
  });

  it('keeps the access state on screen while the brand context resolves', async () => {
    useBrandMock.mockReturnValue({ brandId: '', organizationId: '' });
    loadClientProtectedBootstrapMock.mockResolvedValue({
      accessState: { ...initialAccessState, isSuperAdmin: true },
    });
    useAuthedServiceMock.mockResolvedValue({});
    const seen: boolean[] = [];

    function Consumer() {
      const { isSuperAdmin } = useAccessState();
      seen.push(isSuperAdmin);

      return <span data-testid="super-admin">{String(isSuperAdmin)}</span>;
    }

    const Wrapper = createWrapper();
    const renderTree = () => (
      <Wrapper>
        <AccessStateProvider>
          <Consumer />
        </AccessStateProvider>
      </Wrapper>
    );
    const { rerender } = render(renderTree());

    await waitFor(() => {
      expect(screen.getByTestId('super-admin')).toHaveTextContent('true');
    });

    // The brand and organization ids arrive: a new query key, a refetch that
    // has not answered yet.
    loadClientProtectedBootstrapMock.mockImplementation(
      () => new Promise(() => undefined),
    );
    useBrandMock.mockReturnValue({
      brandId: 'brand_123',
      organizationId: 'org_123',
    });
    seen.length = 0;
    rerender(renderTree());

    expect(seen).not.toEqual([]);
    expect(seen).not.toContain(false);
    expect(screen.getByTestId('super-admin')).toHaveTextContent('true');
  });

  describe('isAssetGateLocked', () => {
    function GateConsumer() {
      const { isAssetGateLocked } = useAccessState();

      return (
        <span data-testid="asset-gate-locked">{String(isAssetGateLocked)}</span>
      );
    }

    function renderGate(
      accessState: AccessBootstrapState | null,
      { hasInitialBootstrap = true }: { hasInitialBootstrap?: boolean } = {},
    ) {
      const Wrapper = createWrapper();

      render(
        <Wrapper>
          <AccessStateProvider
            hasInitialBootstrap={hasInitialBootstrap}
            initialAccessState={hasInitialBootstrap ? accessState : undefined}
          >
            <GateConsumer />
          </AccessStateProvider>
        </Wrapper>,
      );
    }

    it('is true on SaaS when the org has not generated a first asset and has not dismissed the gate', () => {
      renderGate(initialAccessState);

      expect(screen.getByTestId('asset-gate-locked')).toHaveTextContent('true');
    });

    it('is false when not running in SaaS mode', () => {
      vi.mocked(isSaaS).mockReturnValue(false);

      renderGate(initialAccessState);

      expect(screen.getByTestId('asset-gate-locked')).toHaveTextContent(
        'false',
      );
    });

    it('is false for super admins', () => {
      renderGate({ ...initialAccessState, isSuperAdmin: true });

      expect(screen.getByTestId('asset-gate-locked')).toHaveTextContent(
        'false',
      );
    });

    it('is false once the org has generated its first asset', () => {
      renderGate({ ...initialAccessState, hasGeneratedFirstAsset: true });

      expect(screen.getByTestId('asset-gate-locked')).toHaveTextContent(
        'false',
      );
    });

    it('is false once the user has dismissed the gate', () => {
      renderGate({ ...initialAccessState, hasDismissedAssetGate: true });

      expect(screen.getByTestId('asset-gate-locked')).toHaveTextContent(
        'false',
      );
    });

    it('fails open when access state is still null', () => {
      renderGate(null);

      expect(screen.getByTestId('asset-gate-locked')).toHaveTextContent(
        'false',
      );
    });

    it('fails open while access state is still loading', () => {
      renderGate(initialAccessState, { hasInitialBootstrap: false });

      expect(screen.getByTestId('asset-gate-locked')).toHaveTextContent(
        'false',
      );
    });

    it('fails open when the cached payload predates the gate flags', () => {
      // Older cached bootstrap payloads omit hasGeneratedFirstAsset/
      // hasDismissedAssetGate entirely — both comparisons must be strict
      // `=== false`, never a truthy/falsy coercion of `undefined`.
      const legacyAccessState = {
        ...initialAccessState,
        hasDismissedAssetGate: undefined,
        hasGeneratedFirstAsset: undefined,
      } as unknown as AccessBootstrapState;

      renderGate(legacyAccessState);

      expect(screen.getByTestId('asset-gate-locked')).toHaveTextContent(
        'false',
      );
    });
  });

  describe('isTrialUsedUp', () => {
    // Billing on, no subscription, not a super admin, onboarding done, and a
    // balance that cannot pay for one default image.
    const usedUpAccessState: AccessBootstrapState = {
      ...initialAccessState,
      canAffordDefaultGeneration: false,
      creditsBalance: 5,
      isOnboardingCompleted: true,
    };

    function TrialConsumer() {
      const { isTrialUsedUp } = useAccessState();

      return <span data-testid="trial-used-up">{String(isTrialUsedUp)}</span>;
    }

    function renderTrial(accessState: AccessBootstrapState | null) {
      const Wrapper = createWrapper();

      render(
        <Wrapper>
          <AccessStateProvider
            hasInitialBootstrap
            initialAccessState={accessState}
          >
            <TrialConsumer />
          </AccessStateProvider>
        </Wrapper>,
      );
    }

    it('is true once the balance cannot pay for one default image', () => {
      renderTrial(usedUpAccessState);

      expect(screen.getByTestId('trial-used-up')).toHaveTextContent('true');
    });

    it('is false while the balance still pays for one default image', () => {
      renderTrial({ ...usedUpAccessState, canAffordDefaultGeneration: true });

      expect(screen.getByTestId('trial-used-up')).toHaveTextContent('false');
    });

    it.each([
      [
        'an active subscription',
        { subscriptionStatus: SubscriptionStatus.ACTIVE },
      ],
      ['a super admin', { isSuperAdmin: true }],
      ['a user still onboarding', { isOnboardingCompleted: false }],
      ['an unknown affordability', { canAffordDefaultGeneration: undefined }],
    ])('is false for %s', (_label, overrides) => {
      renderTrial({ ...usedUpAccessState, ...overrides });

      expect(screen.getByTestId('trial-used-up')).toHaveTextContent('false');
    });

    it('is true once the 3-day free trial is over, even with credits left', () => {
      renderTrial({
        ...usedUpAccessState,
        canAffordDefaultGeneration: true,
        creditsBalance: 60,
        isTrialExpired: true,
        trialEndsAt: '2026-10-04T09:00:00.000Z',
      });

      expect(screen.getByTestId('trial-used-up')).toHaveTextContent('true');
    });

    it.each([
      [
        'a subscribed organization',
        { subscriptionStatus: SubscriptionStatus.TRIALING },
      ],
      ['a user still onboarding', { isOnboardingCompleted: false }],
    ])('ignores an expired trial for %s', (_label, overrides) => {
      renderTrial({
        ...usedUpAccessState,
        canAffordDefaultGeneration: true,
        isTrialExpired: true,
        ...overrides,
      });

      expect(screen.getByTestId('trial-used-up')).toHaveTextContent('false');
    });

    it('is false on deployments without organization billing', () => {
      vi.mocked(hasOrganizationBillingHint).mockReturnValue(false);

      renderTrial(usedUpAccessState);

      expect(screen.getByTestId('trial-used-up')).toHaveTextContent('false');
    });
  });

  describe('dismissAssetGate', () => {
    function DismissConsumer() {
      const { dismissAssetGate } = useAccessState();

      return (
        <button type="button" onClick={() => void dismissAssetGate()}>
          Dismiss
        </button>
      );
    }

    it('calls the users service and clears the client bootstrap cache', async () => {
      const dismissAssetGateApiMock = vi.fn().mockResolvedValue({});

      vi.mocked(UsersService.getInstance).mockReturnValue({
        dismissAssetGate: dismissAssetGateApiMock,
      } as unknown as UsersService);
      useAuthedServiceMock.mockImplementation(async () =>
        UsersService.getInstance('token_123'),
      );

      const Wrapper = createWrapper();

      render(
        <Wrapper>
          <AccessStateProvider
            hasInitialBootstrap
            initialAccessState={initialAccessState}
          >
            <DismissConsumer />
          </AccessStateProvider>
        </Wrapper>,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

      await waitFor(() => {
        expect(dismissAssetGateApiMock).toHaveBeenCalledTimes(1);
      });
      expect(clearClientProtectedBootstrapCache).toHaveBeenCalledTimes(1);
    });
  });
});
