import type { IDesktopRuntimeContext } from '@genfeedai/contracts/desktop';
import type { DesktopRuntimeSnapshot } from '@genfeedai/services/core/desktop-runtime.service';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsCreditsPage from './content';

const permission = vi.hoisted(() => ({ role: 'user', update: vi.fn() }));
vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => permission.role,
}));
vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({
    settings: {},
    updateSettings: permission.update,
    isLoading: false,
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

const {
  hasOrganizationBillingMock,
  isSelfHostedMock,
  paygMock,
  useSubscriptionMock,
  hostedCheckoutMock,
  managedCheckoutMock,
} = vi.hoisted(() => ({
  hasOrganizationBillingMock: vi.fn(),
  isSelfHostedMock: vi.fn(),
  paygMock: vi.fn(),
  useSubscriptionMock: vi.fn(),
  hostedCheckoutMock: vi.fn(),
  managedCheckoutMock: vi.fn(),
}));

vi.mock('@genfeedai/config/deployment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config/deployment')>()),
  isSelfHostedDeployment: () => isSelfHostedMock(),
  isSaaS: () => !isSelfHostedMock(),
}));

vi.mock('@genfeedai/config/license', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config/license')>()),
  hasOrganizationBillingHint: () => hasOrganizationBillingMock(),
}));

vi.mock('@/hooks/data/subscription/use-subscription/use-subscription', () => ({
  useSubscription: () => useSubscriptionMock(),
}));

const accessStateMock = vi.hoisted(() => ({
  value: { lowCreditThreshold: 590 } as { lowCreditThreshold: number } | null,
}));
vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({ useAccessState: () => ({ accessState: accessStateMock.value }) }),
);

const billingAccountMock = vi.hoisted(() => ({
  account: null as { callerRole: string | null } | null,
}));
vi.mock(
  '@genfeedai/hooks/data/use-billing-account/use-billing-account',
  () => ({
    useBillingAccount: () => ({
      account: billingAccountMock.account,
      isLoading: false,
    }),
  }),
);

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    plans: {
      get payg() {
        return paygMock();
      },
    },
  },
}));

vi.mock('../billing/add-credits-card', () => ({
  default: () => {
    hostedCheckoutMock();
    return <div data-testid="hosted-credits-card">Hosted credits</div>;
  },
}));

vi.mock('./managed-credits-checkout-card', () => ({
  default: () => {
    managedCheckoutMock();
    return <div data-testid="managed-credits-card">Managed credits</div>;
  },
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgHref: (path: string) => `/acme/~${path}` }),
}));

function renderCreditsPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(<SettingsCreditsPage />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

describe('SettingsCreditsPage', () => {
  beforeEach(() => {
    billingAccountMock.account = null;
    permission.role = 'user';
    permission.update.mockReset();
    mockCreditsRuntime.mockReturnValue({ status: 'web', context: null });
    isSelfHostedMock.mockReset();
    hasOrganizationBillingMock.mockReset();
    paygMock.mockReset();
    useSubscriptionMock.mockReset();
    isSelfHostedMock.mockReturnValue(true);
    hasOrganizationBillingMock.mockReturnValue(false);
    paygMock.mockReturnValue(undefined);
    useSubscriptionMock.mockReturnValue({
      creditsBreakdown: null,
      isLoading: false,
    });
  });

  it.each(['owner', 'admin'])(
    'offers an off-by-default switch to the %s',
    async (role) => {
      permission.role = role;
      renderCreditsPage();
      const toggle = screen.getByRole('switch', {
        name: 'Members can buy on the marketplace',
      });
      expect(toggle).not.toBeChecked();
      fireEvent.click(toggle);
      await waitFor(() =>
        expect(permission.update).toHaveBeenCalledWith(
          'isMarketplaceMemberPurchaseEnabled',
          true,
        ),
      );
    },
  );

  it('hides the spending switch from members', () => {
    renderCreditsPage();
    expect(
      screen.queryByText('Members can buy on the marketplace'),
    ).not.toBeInTheDocument();
  });

  it('renders section chrome immediately while the subscription query loads', () => {
    useSubscriptionMock.mockReturnValue({
      creditsBreakdown: null,
      isLoading: true,
    });

    renderCreditsPage();

    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(screen.getByTestId('managed-credits-card')).toBeInTheDocument();
    expect(screen.getByTestId('credits-balance-loading')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('renders managed credits for self-hosted installs', () => {
    renderCreditsPage();

    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(screen.getByTestId('managed-credits-card')).toBeInTheDocument();
    expect(screen.queryByTestId('hosted-credits-card')).not.toBeInTheDocument();
  });

  it('shows bought credits as a share left, never as a total', () => {
    useSubscriptionMock.mockReturnValue({
      creditsBreakdown: {
        credits: [],
        cycleTotal: 2526.4,
        planLimit: 0,
        remainingPercent: 28,
        total: 709.96,
      },
      isLoading: false,
      refreshCreditsBreakdown: vi.fn(),
    });

    renderCreditsPage();

    expect(
      screen.getByRole('progressbar', { name: '28% left' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/709|710|2,526/)).not.toBeInTheDocument();
    // Bought credits do not come back, so there is no date to promise.
    expect(screen.queryByText(/^Resets/)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'This is what is left of the credits added to your account. It does not reset.',
      ),
    ).toBeInTheDocument();
  });

  it.each([
    { label: 'Usage running low', total: 100 },
    { label: 'No usage left', total: 0 },
  ])('warns with "$label" when $total credits remain', ({ label, total }) => {
    useSubscriptionMock.mockReturnValue({
      creditsBreakdown: {
        credits: [],
        cycleTotal: 2000,
        planLimit: 0,
        remainingPercent: total / 20,
        total,
      },
      isLoading: false,
      refreshCreditsBreakdown: vi.fn(),
    });

    renderCreditsPage();

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('explains balance failures without showing stale totals or private errors', () => {
    useSubscriptionMock.mockReturnValue({
      creditsBreakdown: { total: 5461.8 },
      error: 'private provider response',
      isLoading: false,
      refreshCreditsBreakdown: vi.fn(),
    });

    renderCreditsPage();

    expect(
      screen.getByText('Your usage could not be loaded.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/5,461\.8/)).not.toBeInTheDocument();
    expect(
      screen.queryByText('private provider response'),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('managed-credits-card')).toBeInTheDocument();
  });

  it('disables balance retry until the read settles', async () => {
    let finishRetry: (() => void) | undefined;
    const refreshCreditsBreakdown = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRetry = resolve;
        }),
    );
    useSubscriptionMock.mockReturnValue({
      creditsBreakdown: null,
      error: 'Temporarily unavailable',
      isLoading: false,
      refreshCreditsBreakdown,
    });

    renderCreditsPage();
    const retry = screen.getByRole('button', { name: 'Retry' });
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(refreshCreditsBreakdown).toHaveBeenCalledTimes(1);
    expect(retry).toBeDisabled();
    finishRetry?.();
    await waitFor(() => expect(retry).toBeEnabled());
  });

  it('renders hosted credit top-ups for hosted installs', () => {
    isSelfHostedMock.mockReturnValue(false);

    renderCreditsPage();

    expect(screen.getByTestId('hosted-credits-card')).toBeInTheDocument();
    expect(
      screen.queryByTestId('managed-credits-card'),
    ).not.toBeInTheDocument();
  });

  it('links to the dedicated referrals page when organization billing is enabled', () => {
    isSelfHostedMock.mockReturnValue(false);
    hasOrganizationBillingMock.mockReturnValue(true);

    renderCreditsPage();

    expect(
      screen.getByRole('link', { name: 'View affiliates' }),
    ).toHaveAttribute(
      'href',
      expect.stringContaining('settings=organization%2Freferrals'),
    );
    expect(screen.queryByLabelText('Affiliate link')).not.toBeInTheDocument();
  });

  it.each([
    { callerRole: null, isShown: false },
    { callerRole: 'viewer', isShown: true },
  ])(
    'offers affiliates by billing account role ($callerRole)',
    ({ callerRole, isShown }) => {
      isSelfHostedMock.mockReturnValue(false);
      hasOrganizationBillingMock.mockReturnValue(true);
      billingAccountMock.account = { callerRole };

      renderCreditsPage();

      expect(
        Boolean(screen.queryByRole('link', { name: 'View affiliates' })),
      ).toBe(isShown);
      expect(screen.getByTestId('hosted-credits-card')).toBeInTheDocument();
    },
  );

  it('shows a subscriber the share of the plan used and the reset date', () => {
    useSubscriptionMock.mockReturnValue({
      creditsBreakdown: {
        credits: [],
        cycleTotal: 6000,
        cycleUsed: 538.2,
        planLimit: 5900,
        remainingPercent: 91.03,
        total: 5361.8,
        usage: {
          extraUsageUsd: 0,
          included: {
            percentUsed: 9.12,
            period: 'month',
            resetsAt: '2026-07-01T12:00:00.000Z',
          },
        },
      },
      isLoading: false,
    });

    renderCreditsPage();

    expect(
      screen.getByRole('progressbar', { name: '9% used' }),
    ).toHaveAttribute('aria-valuenow', '9');
    expect(screen.getByText(/^Resets/)).toHaveTextContent(/Jul 1/);
    expect(screen.queryByText(/5,361|5,900|6,000/)).not.toBeInTheDocument();
  });
});

const mockCreditsRuntime = vi.hoisted(() =>
  vi.fn<() => DesktopRuntimeSnapshot>(),
);
vi.mock(
  '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context',
  () => ({
    useDesktopRuntimeContext: mockCreditsRuntime,
  }),
);

const creditsCloudContext: IDesktopRuntimeContext = {
  version: 1,
  runtimeId: 'credits-runtime',
  revision: 1,
  status: 'ready',
  selectedServerId: 'credits-cloud',
  selectedServerKind: 'cloud',
  selectedApiEndpoint: 'https://example.invalid/v1',
  generationExecution: 'remote',
};
const creditsRuntimeCases = [
  {
    name: 'cloud web',
    runtime: { status: 'web', context: null },
    allowed: true,
    selfHosted: false,
    billing: true,
    price: undefined,
  },
  {
    name: 'community self-host web',
    runtime: { status: 'web', context: null },
    allowed: true,
    selfHosted: true,
    billing: false,
    price: undefined,
  },
  {
    name: 'licensed self-host web',
    runtime: { status: 'web', context: null },
    allowed: true,
    selfHosted: true,
    billing: true,
    price: undefined,
  },
  {
    name: 'configured PAYG self-host web',
    runtime: { status: 'web', context: null },
    allowed: true,
    selfHosted: true,
    billing: false,
    price: 'price_fixture',
  },
  {
    name: 'confirmed desktop cloud without billing hint',
    runtime: { status: 'ready', context: creditsCloudContext },
    allowed: true,
    selfHosted: false,
    billing: false,
    price: undefined,
  },
  {
    name: 'desktop self-host server',
    runtime: {
      status: 'ready',
      context: {
        ...creditsCloudContext,
        selectedServerId: 'credits-self-host',
        selectedServerKind: 'self-hosted',
      },
    },
    allowed: false,
    selfHosted: true,
    billing: true,
    price: undefined,
  },
  {
    name: 'cloud execution unconfirmed',
    runtime: {
      status: 'ready',
      context: { ...creditsCloudContext, generationExecution: 'unknown' },
    },
    allowed: false,
    selfHosted: false,
    billing: true,
    price: undefined,
  },
  {
    name: 'loading',
    runtime: { status: 'loading', context: null },
    allowed: false,
    selfHosted: false,
    billing: true,
    price: undefined,
  },
  {
    name: 'unavailable',
    runtime: { status: 'unavailable', context: null },
    allowed: false,
    selfHosted: false,
    billing: true,
    price: undefined,
  },
  {
    name: 'switching with old cloud context',
    runtime: { status: 'switching', context: creditsCloudContext },
    allowed: false,
    selfHosted: false,
    billing: true,
    price: undefined,
  },
] satisfies {
  name: string;
  runtime: DesktopRuntimeSnapshot;
  allowed: boolean;
  selfHosted: boolean;
  billing: boolean;
  price: string | undefined;
}[];
const creditsRuntimeTransitions: DesktopRuntimeSnapshot[] = [
  { status: 'loading', context: null },
  {
    status: 'ready',
    context: { ...creditsCloudContext, generationExecution: 'unknown' },
  },
  { status: 'ready', context: creditsCloudContext },
  { status: 'switching', context: creditsCloudContext },
  {
    status: 'ready',
    context: { ...creditsCloudContext, generationExecution: 'unknown' },
  },
  { status: 'ready', context: creditsCloudContext },
];

describe('desktop Credits route boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    billingAccountMock.account = null;
    isSelfHostedMock.mockReturnValue(false);
    hasOrganizationBillingMock.mockReturnValue(true);
    paygMock.mockReturnValue(undefined);
    useSubscriptionMock.mockReturnValue({
      creditsBreakdown: { total: 750, cycleTotal: 1000 },
      error: 'unavailable',
      isLoading: false,
      refreshCreditsBreakdown: vi.fn(),
    });
  });
  function expectDenied() {
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Usage unavailable');
    expect(status).toHaveTextContent(
      'Usage is unavailable for the current runtime.',
    );
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(useSubscriptionMock).not.toHaveBeenCalled();
    expect(hostedCheckoutMock).not.toHaveBeenCalled();
    expect(managedCheckoutMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('hosted-credits-card')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('managed-credits-card'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Retry' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'View affiliates' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Your usage could not be loaded.'),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  }
  it.each(creditsRuntimeCases)(
    '$name',
    ({ runtime, allowed, selfHosted, billing, price }) => {
      mockCreditsRuntime.mockReturnValue(runtime);
      isSelfHostedMock.mockReturnValue(selfHosted);
      hasOrganizationBillingMock.mockReturnValue(billing);
      paygMock.mockReturnValue(price);
      const { unmount } = renderCreditsPage();
      if (allowed) {
        expect(useSubscriptionMock).toHaveBeenCalled();
        const managed = selfHosted && !billing && !price;
        expect(
          screen.getByTestId(
            managed ? 'managed-credits-card' : 'hosted-credits-card',
          ),
        ).toBeInTheDocument();
        expect(
          managed ? managedCheckoutMock : hostedCheckoutMock,
        ).toHaveBeenCalled();
        expect(
          screen.getByRole('button', { name: 'Retry' }),
        ).toBeInTheDocument();
        expect(
          Boolean(screen.queryByRole('link', { name: 'View affiliates' })),
        ).toBe(billing);
      } else expectDenied();
      unmount();
    },
  );
  it('unmounts data during denied transitions and remounts it when cloud is confirmed', () => {
    mockCreditsRuntime.mockReturnValue(creditsRuntimeTransitions[0]);
    const { rerender, unmount } = renderCreditsPage();
    expectDenied();
    creditsRuntimeTransitions.slice(1).forEach((runtime, offset) => {
      useSubscriptionMock.mockClear();
      hostedCheckoutMock.mockClear();
      managedCheckoutMock.mockClear();
      mockCreditsRuntime.mockReturnValue(runtime);
      rerender(<SettingsCreditsPage />);
      if (offset === 1 || offset === 4) {
        expect(useSubscriptionMock).toHaveBeenCalled();
        expect(hostedCheckoutMock).toHaveBeenCalled();
        expect(screen.getByTestId('hosted-credits-card')).toBeInTheDocument();
      } else expectDenied();
    });
    unmount();
  });
});
