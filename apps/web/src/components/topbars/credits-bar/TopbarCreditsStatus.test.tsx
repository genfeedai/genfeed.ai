vi.mock('next-intl', async () => {
  const { createTranslateFromCatalog } = await import(
    '@ui/tests/next-intl.stub'
  );
  const { default: ui } = await import('../../../../messages/en/ui.json');
  return {
    useTranslations: createTranslateFromCatalog({ ui }),
  };
});

const runtimeSnapshot = vi.hoisted(
  () => () =>
    accessState.server
      ? {
          status: 'ready',
          context: {
            selectedServerKind: accessState.server,
            generationExecution: 'remote',
          },
        }
      : { status: 'web', context: null },
);
vi.mock(
  '@genfeedai/services/core/desktop-runtime.service',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@genfeedai/services/core/desktop-runtime.service')
    >()),
    desktopRuntimeService: { getCurrentSnapshot: runtimeSnapshot },
  }),
);

vi.mock(
  '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context',
  () => ({
    useDesktopRuntimeContext: runtimeSnapshot,
  }),
);

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TopbarCreditsStatus from '@/components/topbars/credits-bar/TopbarCreditsStatus';

const mockUseSubscription = vi.fn();
const mockGetTopbarBalances = vi.fn();
const accessState = vi.hoisted(() => ({
  server: null as 'cloud' | 'self-hosted' | null,
  isLowBalanceWarningEnabled: true,
  isTrialUsedUp: false,
  lowCreditThreshold: 1000 as number | null,
}));

vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({
    useAccessState: () => ({
      accessState: {
        lowCreditThreshold: accessState.lowCreditThreshold,
      },
      isTrialUsedUp: accessState.isTrialUsedUp,
    }),
  }),
);

vi.mock('@/hooks/feature-flags/use-feature-flag', () => ({
  useFeatureFlag: () => accessState.isLowBalanceWarningEnabled,
}));

vi.mock('@/hooks/data/subscription/use-subscription/use-subscription', () => ({
  useSubscription: () => mockUseSubscription(),
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ organizationId: 'org-1' }),
}));
vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: () => ({
      confirmedOrganizationId: 'org-1',
      isRouteConfirmed: true,
    }),
  }),
);

vi.mock('@genfeedai/config/license', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@genfeedai/config/license')>();
  return {
    ...actual,
    hasOrganizationBillingHint: () => !accessState.server,
    shouldShowCreditsNav: (
      context: Parameters<typeof actual.shouldShowCreditsNav>[0],
    ) => !accessState.server || actual.shouldShowCreditsNav(context),
  };
});

vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    isLoaded: true,
    isSignedIn: true,
    orgId: 'org-1',
    sessionId: 'session_1',
    userId: 'user_1',
  }),
}));

vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    getTopbarBalances: mockGetTopbarBalances,
  }),
}));

vi.mock('@genfeedai/services/billing/credits.service', () => ({
  CreditsService: {
    getInstance: vi.fn(),
  },
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
  useParams: () => ({
    brandSlug: 'brand-1',
    orgSlug: 'test-org',
  }),
}));

describe('TopbarCreditsStatus', () => {
  // The pill reads the GEN wallet through the shared topbar-balances query, so
  // every case needs a cache. One client per case keeps them isolated, and the
  // rerender below reuses it so a re-render does not drop the cache.
  let queryClient: QueryClient;

  function renderPill(ui: ReactElement) {
    const utils = render(
      <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
    );

    return {
      ...utils,
      rerender: (next: ReactElement) =>
        utils.rerender(
          <QueryClientProvider client={queryClient}>
            {next}
          </QueryClientProvider>,
        ),
    };
  }

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { gcTime: 0, retry: false } },
    });
    accessState.server = null;
    accessState.isLowBalanceWarningEnabled = true;
    accessState.isTrialUsedUp = false;
    // The server-computed threshold (10% of a 10,000-credit plan here).
    accessState.lowCreditThreshold = 1000;
    mockUseSubscription.mockReset();
    mockGetTopbarBalances.mockReset();
    mockGetTopbarBalances.mockResolvedValue({ segments: [] });
  });

  it('shows the low cloud wallet on desktop without a web billing hint', async () => {
    accessState.server = 'cloud';
    mockGetTopbarBalances.mockResolvedValue({
      segments: [{ balance: 42, provider: 'genfeed' }],
    });
    renderPill(<TopbarCreditsStatus />);
    const link = await screen.findByRole('link');
    expect(link).toHaveTextContent('Usage running low');
    expect(link).not.toHaveTextContent(/\d/);
    expect(mockUseSubscription).not.toHaveBeenCalled();
  });

  it('keeps self-hosted desktop wallets out of the topbar', () => {
    accessState.server = 'self-hosted';
    accessState.isTrialUsedUp = true;
    renderPill(<TopbarCreditsStatus />);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows one Top up link without a credit total when usage runs low', () => {
    mockUseSubscription.mockReturnValue({
      creditsBreakdown: { total: 250 },
    });

    renderPill(<TopbarCreditsStatus />);

    const link = screen.getByRole('link');
    expect(link).toHaveTextContent('Usage running low');
    expect(link).not.toHaveTextContent(/\d/);
    expect(link).toHaveTextContent('Top up');
    expect(link).toHaveAttribute(
      'href',
      expect.stringContaining('settings=organization%2Fcredits'),
    );
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  function weeklyPlan(percentUsed: number, total: number, extraUsageUsd = 0) {
    return {
      creditsBreakdown: {
        total,
        usage: {
          extraUsageUsd,
          included: {
            percentUsed,
            period: 'week',
            resetsAt: '2026-11-23T08:27:00.000Z',
          },
        },
      },
    };
  }

  it('names a reached weekly limit even while the low-balance flag is off', () => {
    accessState.isLowBalanceWarningEnabled = false;
    mockUseSubscription.mockReturnValue(weeklyPlan(100, 0));

    renderPill(<TopbarCreditsStatus />);

    expect(screen.getByRole('link')).toHaveTextContent('Weekly limit reached');
  });

  it('stays quiet early in the week and when extra usage covers the limit', () => {
    mockUseSubscription.mockReturnValue(weeklyPlan(40, 250));
    const { rerender } = renderPill(<TopbarCreditsStatus />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();

    mockUseSubscription.mockReturnValue(weeklyPlan(100, 5000, 50));
    rerender(<TopbarCreditsStatus />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows nothing while the balance is above the server threshold', () => {
    accessState.lowCreditThreshold = 50;
    mockUseSubscription.mockReturnValue({
      creditsBreakdown: { total: 250 },
    });

    const { rerender } = renderPill(<TopbarCreditsStatus />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();

    mockUseSubscription.mockReturnValue({
      creditsBreakdown: { total: 40 },
    });
    rerender(<TopbarCreditsStatus />);
    expect(screen.getByRole('link')).toHaveTextContent('Usage running low');
  });

  it('shows no ordinary low warning without a server threshold, but still the empty state', () => {
    accessState.lowCreditThreshold = null;
    mockUseSubscription.mockReturnValue({
      creditsBreakdown: { total: 5 },
    });

    const { rerender } = renderPill(<TopbarCreditsStatus />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();

    mockUseSubscription.mockReturnValue({
      creditsBreakdown: { total: 0 },
    });
    rerender(<TopbarCreditsStatus />);
    expect(screen.getByRole('link')).toHaveTextContent('No usage left');
  });

  it('shows the empty state from the topbar GEN wallet when the breakdown is missing', async () => {
    mockUseSubscription.mockReturnValue({
      creditsBreakdown: null,
    });
    mockGetTopbarBalances.mockResolvedValue({
      segments: [{ balance: 0, provider: 'genfeed' }],
    });

    renderPill(<TopbarCreditsStatus />);

    await waitFor(() => {
      expect(screen.getByRole('link')).toHaveTextContent('No usage left');
    });
  });

  it('shows one Buy credits action once the balance cannot pay for a generation', () => {
    accessState.isTrialUsedUp = true;
    mockUseSubscription.mockReturnValue({
      creditsBreakdown: { total: 5 },
    });

    renderPill(<TopbarCreditsStatus />);

    const link = screen.getByRole('link');
    expect(link).toHaveTextContent('Not enough usage left');
    expect(link).not.toHaveTextContent(/\d/);
    expect(link).toHaveTextContent('Buy credits');
    expect(link).toHaveAttribute(
      'href',
      expect.stringContaining('settings=organization%2Fcredits'),
    );
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('shows the paywall state even when the low-balance warning flag is off', () => {
    accessState.isLowBalanceWarningEnabled = false;
    accessState.isTrialUsedUp = true;
    mockUseSubscription.mockReturnValue({
      creditsBreakdown: { total: 5 },
    });

    renderPill(<TopbarCreditsStatus />);

    expect(screen.getByRole('link')).toHaveTextContent('Not enough usage left');
  });

  it('hides the ordinary balance warnings when the flag is off', () => {
    accessState.isLowBalanceWarningEnabled = false;
    mockUseSubscription.mockReturnValue({
      creditsBreakdown: { total: 50 },
    });

    const { rerender } = renderPill(<TopbarCreditsStatus />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();

    mockUseSubscription.mockReturnValue({
      creditsBreakdown: { total: 0 },
    });
    rerender(<TopbarCreditsStatus />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
