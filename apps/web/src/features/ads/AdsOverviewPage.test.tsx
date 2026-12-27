import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdsOverviewPage from '@/features/ads/AdsOverviewPage';
import type { SeriesChartProps } from '@/props/analytics/series-chart.props';

const state = vi.hoisted(() => ({
  brand: {} as Record<string, unknown>,
  gateway: {
    listAccounts: vi.fn(),
    listAdsByIds: vi.fn(),
    listDailyResults: vi.fn(),
    listResults: vi.fn(),
  },
  query: '',
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'demo', orgSlug: 'acme' }),
  usePathname: () => '/acme/demo/ads/overview',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(state.query),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => state.brand,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ orgId: 'org-1', userId: 'user-1' }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => state.gateway,
}));

vi.mock('@genfeedai/hooks/navigation/use-settings-href', () => ({
  useSettingsModalHref: () => (tab: string) => `/settings-modal/${tab}`,
}));

// jsdom has no layout, so the chart draws nothing there.
vi.mock('@/components/analytics/charts/series/series-chart', () => ({
  SeriesChart: ({ ariaLabel, series }: SeriesChartProps) => (
    <p>{`${ariaLabel}: ${series.map(({ label }) => label).join(', ')}`}</p>
  ),
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const result = (entityId: string, insights: Record<string, number>) => ({
  entityId,
  insights: {
    clicks: 50,
    cpc: 1,
    cpm: 1,
    ctr: 1,
    dateStart: '2026-01-01',
    dateStop: '2026-01-31',
    impressions: 5000,
    platform: 'meta',
    spend: 10,
    ...insights,
  },
});

const login = (
  id: string,
  platform: string,
  adsCapability = 'ok',
): Record<string, unknown> => ({
  adsCapability,
  id,
  isConnected: true,
  isDeleted: false,
  platform,
});

const account = (
  id: string,
  name: string,
  platform: string,
  currency = 'EUR',
) => ({ currency, id, name, platform, status: '1', timezone: 'UTC' });

function connect(...credentials: ReturnType<typeof login>[]): void {
  state.brand = {
    credentials,
    credentialsError: null,
    credentialsLoading: false,
    isBrandScopeResolved: true,
    isReady: true,
    refreshBrands: vi.fn(),
    selectedBrand: { credentials },
  };
}

/** Campaign results per account: this period first, then the one before. */
function report(
  spends: Record<string, [number | undefined, number | undefined]>,
  revenues: Record<string, number> = {},
): void {
  const seen = new Map<string, string>();
  state.gateway.listResults.mockImplementation(
    async (
      { adAccountId }: { adAccountId: string },
      { level, timeRange }: { level: string; timeRange: { since: string } },
    ) => {
      if (level === 'ad') return [];
      const first = seen.get(adAccountId) ?? timeRange.since;
      seen.set(adAccountId, first);
      const spend = spends[adAccountId]?.[timeRange.since === first ? 0 : 1];
      if (spend === undefined) throw new Error('refused');
      // Nothing ran, so the platform has no row to send.
      if (spend === 0) return [];
      const revenue = revenues[adAccountId];
      return [result('campaign', { spend, ...(revenue ? { revenue } : {}) })];
    },
  );
}

function show(query = '') {
  state.query = query;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AdsOverviewPage />
    </QueryClientProvider>,
  );
}

const total = (label: string) => {
  const tile = screen
    .getAllByTestId('metric-card')
    .find((card) => within(card).queryByText(label));
  if (!tile) throw new Error(`No total for ${label}`);
  return tile;
};

describe('AdsOverviewPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    connect(login('meta-login', 'facebook'), login('x-login', 'x_ads'));
    state.gateway.listAccounts.mockImplementation(async (platform: string) =>
      platform === 'meta'
        ? [account('act_1', 'Demo shop', 'meta')]
        : [account('x1', 'Demo on X', 'x')],
    );
    state.gateway.listDailyResults.mockResolvedValue([]);
    state.gateway.listAdsByIds.mockResolvedValue([]);
    report({ act_1: [30, 20], x1: [15, 10] });
  });

  it('adds up all accounts and compares them with the period before', async () => {
    show();
    expect(await screen.findByText('€45.00')).toBeInTheDocument();
    expect(within(total('Spend')).getByText('+50%')).toHaveClass(
      'text-muted-foreground',
    );
    expect(
      screen.getByText('Compared with the 30 days before.'),
    ).toBeInTheDocument();
  });

  it('counts a Facebook login that has no Page and only reads ads', async () => {
    connect({
      ...login('meta-login', 'facebook'),
      externalId: null,
      externalName: 'Sample Person',
    });
    // The brand context keeps such a login out of its list of channels.
    state.brand.credentials = [];
    show();
    expect(await screen.findByText('Demo shop')).toBeInTheDocument();
    expect(within(total('Spend')).getByText('€30.00')).toBeInTheDocument();
  });

  it('shows results the platforms did not return as missing', async () => {
    show();
    await screen.findByText('€45.00');
    expect(within(total('ROAS')).getByText('—')).toBeInTheDocument();
  });

  it('makes no comparison when a period before could not be read', async () => {
    report({ act_1: [30, 20], x1: [15, undefined] });
    show();
    expect(await screen.findByText('€45.00')).toBeInTheDocument();
    expect(screen.getByText(/^No comparison/)).toBeInTheDocument();
    expect(total('Spend').textContent).not.toContain('%');
  });

  it('names an account the totals leave out and shows its results as missing', async () => {
    report({ act_1: [30, 20], x1: [undefined, undefined] });
    show();
    expect(
      await screen.findByText(
        'Results could not be loaded for Demo on X, so the totals leave them out.',
      ),
    ).toBeInTheDocument();
    const row = screen.getByText('Demo on X').closest('tr');
    expect(row?.textContent).toContain('—');
    expect(row?.textContent).not.toContain('€');
  });

  it('charts the platforms that report by day and names the rest', async () => {
    show();
    expect(await screen.findByText('Spend per day: Meta')).toBeInTheDocument();
    expect(
      screen.getByText(/does not report by day here: Demo on X\.$/),
    ).toBeInTheDocument();
  });

  it('never adds up spend, revenue or return across currencies', async () => {
    state.gateway.listAccounts.mockImplementation(async (platform: string) =>
      platform === 'meta'
        ? [account('act_1', 'Demo shop', 'meta')]
        : [account('x1', 'Demo on X', 'x', 'USD')],
    );
    report({ act_1: [30, 20], x1: [15, 10] }, { act_1: 300, x1: 30 });
    show('currency=USD');
    await screen.findByText('Demo shop');
    expect(screen.getByText(/cover the accounts in USD/)).toBeInTheDocument();
    expect(within(total('Spend')).getByText('$15.00')).toBeInTheDocument();
    // 30 / 15. Both accounts together would give 7.3x.
    expect(within(total('ROAS')).getByText('2x')).toBeInTheDocument();
    expect(screen.getByText('Demo shop').closest('tr')?.textContent).toContain(
      '€30.00',
    );
  });

  it('names a platform whose accounts could not be read, above the totals', async () => {
    state.gateway.listAccounts.mockImplementation(async (platform: string) => {
      if (platform === 'x') throw new Error('refused');
      return [account('act_1', 'Demo shop', 'meta')];
    });
    show();
    await screen.findByText('Demo shop');
    const note = screen.getByText(
      'Some ad accounts are missing: X Ads could not be read.',
    );
    expect(
      note.compareDocumentPosition(total('Spend')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows no zero totals when no account of the currency could be read', async () => {
    state.gateway.listAccounts.mockImplementation(async (platform: string) =>
      platform === 'meta'
        ? [account('act_1', 'Demo shop', 'meta')]
        : [account('x1', 'Demo on X', 'x', 'USD')],
    );
    report({ act_1: [30, 20], x1: [undefined, undefined] });
    show('currency=USD');
    await screen.findByText('Demo shop');
    expect(
      screen.getByText(/could not be loaded for Demo on X/),
    ).toBeInTheDocument();
    expect(screen.queryAllByTestId('metric-card')).toEqual([]);
  });

  it('gives no percentage when nothing ran in the period before', async () => {
    report({ act_1: [30, 0], x1: [15, 0] });
    show();
    await screen.findByText('Demo shop');
    expect(
      screen.getByText(/^No ads ran in the 30 days before/),
    ).toBeInTheDocument();
    for (const label of ['Spend', 'Impressions', 'Clicks', 'Conversions'])
      expect(total(label).textContent).not.toContain('%');
    // CTR is a percentage itself, so only a change would add a second one.
    expect(total('CTR').textContent?.match(/%/g)).toHaveLength(1);
  });

  it('does not call failed daily results a period without ads', async () => {
    state.gateway.listDailyResults.mockRejectedValue(new Error('refused'));
    show();
    expect(
      await screen.findByText(/daily results could not be loaded: Demo shop/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Spend per day/)).toBeNull();
  });

  it('counts only the chosen accounts', async () => {
    show('accounts=x:x1');
    await screen.findByText('Demo on X');
    expect(within(total('Spend')).getByText('€15.00')).toBeInTheDocument();
    expect(screen.queryByText('Demo shop')).toBeNull();
  });

  it('opens the campaigns of an account through its own login', async () => {
    show('range=last_7d');
    const link = await screen.findByRole('link', {
      name: 'Open the campaigns of Demo shop',
    });
    const url = new URL(link.getAttribute('href') ?? '', 'https://app.test');
    expect(url.pathname).toBe('/acme/demo/ads/campaigns');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      account: 'act_1',
      credential: 'meta-login',
      range: 'last_7d',
    });
  });

  it('shows the other platforms while one login needs ads access', async () => {
    connect(
      login('meta-login', 'facebook', 'reconnect'),
      login('x-login', 'x_ads'),
    );
    show();
    expect(
      await screen.findByText('Facebook is connected, but without ads access'),
    ).toBeInTheDocument();
    expect(await screen.findByText('Demo on X')).toBeInTheDocument();
    expect(state.gateway.listAccounts.mock.calls.map(([name]) => name)).toEqual(
      ['x'],
    );
  });

  it('does not call a failed read a brand without ad accounts', async () => {
    state.gateway.listAccounts.mockRejectedValue(new Error('refused'));
    show();
    expect(
      await screen.findByText('Could not load your ad results'),
    ).toBeInTheDocument();
    expect(screen.queryByText('No ad accounts on your connections')).toBeNull();
  });

  it('offers to connect when there is no ad login', async () => {
    connect();
    show();
    expect(
      await screen.findByText('Connect an ad platform to see your ads'),
    ).toBeInTheDocument();
  });
});
