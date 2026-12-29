// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ONBOARDING_STORAGE_KEYS,
  persistOnboardingHandoffParams,
} from '@/lib/onboarding/onboarding-access.util';
import PlansContent from './plans-content';

const mocks = vi.hoisted(() => ({
  access: {
    accessState: null as null | { isNeverPaid: boolean },
    isLoading: false,
    isSuperAdmin: false,
    refreshAccessState: vi.fn(),
  },
  getMyOrganizations: vi.fn(),
  openCheckout: vi.fn(),
  replace: vi.fn(),
  search: '',
  switchOrganization: vi.fn(),
}));

const capture = vi.hoisted(() => vi.fn());
vi.mock('@/lib/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics')>()),
  captureAnalyticsEvent: capture,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/onboarding/plans',
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock('@genfeedai/auth-client', () => ({
  isBetterAuthEnabled: () => true,
}));

vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    getToken: async () => 'token',
    isLoaded: true,
    isSignedIn: true,
    sessionId: 'session_1',
    userId: 'user_1',
  }),
}));

vi.mock('@genfeedai/services/organization/organizations.service', () => ({
  OrganizationsService: {
    getInstance: () => ({
      getMyOrganizations: mocks.getMyOrganizations,
      switchOrganization: mocks.switchOrganization,
    }),
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    onClick,
  }: {
    children: ReactNode;
    href: string;
    onClick?: () => void;
  }) => (
    <a href={href} onClick={onClick}>
      {children}
    </a>
  ),
}));

vi.mock('@providers/access-state/access-state.provider', () => ({
  AccessStateProvider: ({ children }: { children: ReactNode }) => children,
  useAccessState: () => mocks.access,
}));

vi.mock('@contexts/user/brand-context/brand-provider', () => ({
  BrandProvider: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brands: [],
    selectedBrand: {
      organization: { id: 'org_acme', label: 'Acme', slug: 'acme' },
      slug: 'main',
    },
  }),
}));

vi.mock(
  '@/hooks/data/subscription/use-start-checkout/use-start-checkout',
  () => ({ useStartCheckout: () => mocks.openCheckout }),
);

vi.mock('@genfeedai/pricing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/pricing')>();
  return {
    ...actual,
    getPlanByTier: (tier: Parameters<typeof actual.getPlanByTier>[0]) => ({
      ...actual.getPlanByTier(tier),
      stripePriceId: `price_${tier}`,
    }),
  };
});

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apps: { website: 'https://genfeed.ai' },
    plans: { payg: 'price_payg', team: 'price_team' },
  },
}));

const organizationsActiveOn = (activeId: string) =>
  [
    { id: 'org_acme', label: 'Acme', slug: 'acme' },
    { id: 'org_bravo', label: 'Bravo', slug: 'bravo' },
  ].map((organization) => ({
    ...organization,
    brand: null,
    isActive: organization.id === activeId,
    isOwner: true,
  }));

const renderPlans = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlansContent />
    </QueryClientProvider>,
  );

describe('PlansContent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.removeItem(ONBOARDING_STORAGE_KEYS.selectedPlan);
    sessionStorage.clear();
    mocks.search = '';
    mocks.getMyOrganizations.mockResolvedValue(
      organizationsActiveOn('org_acme'),
    );
    mocks.openCheckout.mockResolvedValue(undefined);
    mocks.access = {
      accessState: { isNeverPaid: true },
      isLoading: false,
      isSuperAdmin: false,
      refreshAccessState: vi.fn().mockResolvedValue(undefined),
    };
  });

  it('offers the $5 start, Creator, Pro, Team and Scale to an organization that never paid', () => {
    renderPlans();

    expect(
      screen.getByRole('heading', {
        name: 'Pick how to start.',
      }),
    ).toBeVisible();
    expect(screen.getAllByRole('radio')).toHaveLength(5);
    expect(screen.getByRole('radio', { name: /Start with \$5/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Creator/ })).toBeVisible();
    expect(screen.getByRole('radio', { name: /Pro/ })).toBeVisible();
    expect(screen.getByRole('radio', { name: /Scale/ })).toBeVisible();
    expect(
      screen.getByText(
        'Pay $5, get $10 of credits (1,000 credits). No subscription.',
      ),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Read my drafts first' }),
    ).toHaveAttribute('href', '/acme/main/publishing/posts?status=draft');
  });

  it('opens Stripe Checkout for the $5 start on the credits price', async () => {
    renderPlans();

    fireEvent.click(screen.getByRole('button', { name: 'Pay $5' }));

    await waitFor(() =>
      expect(mocks.openCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          offer: 'onboarding-starter',
          quantity: 500,
          stripePriceId: 'price_payg',
        }),
      ),
    );
  });

  it('keeps Team selected from signup through subscription checkout', async () => {
    persistOnboardingHandoffParams('?plan=team', localStorage);
    renderPlans();
    expect(
      screen.getByRole('radio', { name: /^Team.*15,000.*\$149/ }),
    ).toBeChecked();
    fireEvent.click(
      screen.getByRole('button', { name: /^Continue with Team/ }),
    );
    await waitFor(() =>
      expect(mocks.openCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          quantity: null,
          stripePriceId: 'price_team',
        }),
      ),
    );
    expect(mocks.openCheckout.mock.calls[0][0]).not.toHaveProperty('offer');
  });

  it('opens Stripe Checkout for Pro as one plan seat', async () => {
    renderPlans();

    fireEvent.click(screen.getByRole('radio', { name: /Pro/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Continue with Pro/ }));

    await waitFor(() =>
      expect(mocks.openCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          quantity: null,
          stripePriceId: 'price_pro',
        }),
      ),
    );
  });

  it('reports the page once a session, and leaving it for the drafts as skipped', () => {
    renderPlans().unmount();
    renderPlans();
    expect(capture.mock.calls).toEqual([
      ['onboarding_step', { action: 'entered', step: 'plans' }],
    ]);
    fireEvent.click(screen.getByRole('link', { name: 'Read my drafts first' }));
    expect(capture).toHaveBeenLastCalledWith('onboarding_step', {
      action: 'skipped',
      step: 'plans',
    });
  });

  it('reports a checkout that did not open', async () => {
    mocks.openCheckout.mockRejectedValue(new Error('refused'));
    renderPlans();
    fireEvent.click(screen.getByRole('button', { name: 'Pay $5' }));
    await waitFor(() =>
      expect(capture).toHaveBeenLastCalledWith('onboarding_step', {
        action: 'failed',
        step: 'plans',
      }),
    );
  });

  it('shows a paid organization the way into its workspace instead', () => {
    mocks.access.accessState = { isNeverPaid: false };
    renderPlans();

    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open my workspace' }),
    ).toHaveAttribute('href', '/acme/main/publishing/posts?status=draft');
  });

  it('offers a retry and the drafts when the access read failed', () => {
    mocks.access.accessState = null;
    renderPlans();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(mocks.access.refreshAccessState).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('link', { name: 'Read my drafts first' }),
    ).toHaveAttribute('href', '/acme/main/publishing/posts?status=draft');
  });

  it('names the organization the session pays for', async () => {
    renderPlans();

    expect(screen.getByText('You are paying for Acme.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Pay $5' }));
    await waitFor(() =>
      expect(mocks.openCheckout).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: 'org_acme' }),
      ),
    );
  });

  describe('with a payment link for one organization', () => {
    it('switches a person who is on another organization before checkout', async () => {
      mocks.search = 'organization=bravo';
      let finishSwitch: () => void = () => undefined;
      mocks.switchOrganization.mockImplementation(
        () =>
          new Promise((resolve) => {
            finishSwitch = () => {
              mocks.getMyOrganizations.mockResolvedValue(
                organizationsActiveOn('org_bravo'),
              );
              resolve({ organization: { id: 'org_bravo' } });
            };
          }),
      );
      renderPlans();

      await waitFor(() =>
        expect(mocks.switchOrganization).toHaveBeenCalledWith('org_bravo'),
      );
      expect(
        screen.queryByRole('button', { name: 'Pay $5' }),
      ).not.toBeInTheDocument();

      finishSwitch();

      expect(
        await screen.findByText('You are paying for Bravo.'),
      ).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Pay $5' }));
      await waitFor(() =>
        expect(mocks.openCheckout).toHaveBeenCalledWith(
          expect.objectContaining({ organizationId: 'org_bravo' }),
        ),
      );
    });

    it('refuses an organization the person does not belong to', async () => {
      mocks.search = 'plan=team&organization=someone-else';
      renderPlans();

      expect(
        await screen.findByRole('heading', {
          name: 'Organization unavailable',
        }),
      ).toBeVisible();
      expect(
        screen.queryByRole('button', { name: 'Pay $5' }),
      ).not.toBeInTheDocument();
      expect(mocks.switchOrganization).not.toHaveBeenCalled();
      expect(
        screen.getAllByRole('link').map((link) => link.getAttribute('href')),
      ).toEqual([
        '/onboarding/plans?plan=team&organization=acme',
        '/onboarding/plans?plan=team&organization=bravo',
      ]);
    });
  });
});
