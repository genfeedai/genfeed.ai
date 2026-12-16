import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdsCampaignsPage from '@/features/ads/AdsCampaignsPage';

const state = vi.hoisted(() => ({
  brand: {} as Record<string, unknown>,
  connect: vi.fn(),
  gateway: {
    listAccounts: vi.fn(),
    listAdSets: vi.fn(),
    listAds: vi.fn(),
    listCampaigns: vi.fn(),
    listResults: vi.fn(),
  },
  push: vi.fn(),
  query: '',
  replace: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'demo', orgSlug: 'acme' }),
  usePathname: () => '/acme/demo/ads/campaigns',
  useRouter: () => ({ push: state.push, replace: state.replace }),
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

vi.mock(
  '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect',
  () => ({ usePlatformOAuthConnect: () => state.connect }),
);

vi.mock('@/features/connectors/modal/use-connectors-modal', () => ({
  useConnectorsModalHref: () => (tab: string) => `/connectors/${tab}`,
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    leading,
    refresh,
  }: {
    children: ReactNode;
    leading?: ReactNode;
    refresh?: ReactNode;
  }) => (
    <main>
      {leading}
      {refresh}
      {children}
    </main>
  ),
}));

const login = {
  adsCapability: 'ok',
  id: 'login-1',
  isConnected: true,
  isDeleted: false,
  platform: 'facebook',
};

const delivered = {
  clicks: 20,
  cpc: 0.5,
  cpm: 10,
  ctr: 2,
  dateStart: '2026-01-01',
  dateStop: '2026-01-31',
  impressions: 1000,
  spend: 10,
};

function show(query = '') {
  state.query = query;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AdsCampaignsPage />
    </QueryClientProvider>,
  );
}

const rowNamed = async (name: string) => {
  const row = (await screen.findByText(name)).closest('tr');
  if (!row) throw new Error(`${name} is not in a table row`);
  return within(row);
};

describe('AdsCampaignsPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    state.connect.mockResolvedValue(undefined);
    state.brand = {
      credentials: [login],
      credentialsError: null,
      credentialsLoading: false,
      isBrandScopeResolved: true,
      isReady: true,
      refreshBrands: vi.fn(),
    };
    state.gateway.listAccounts.mockResolvedValue([
      { currency: 'EUR', id: 'act_1', name: 'Demo shop', status: '1' },
    ]);
    state.gateway.listCampaigns.mockResolvedValue([
      { dailyBudget: 25, id: 'c1', name: 'Summer', status: 'ACTIVE' },
      { id: 'c2', name: 'Winter', status: 'PAUSED' },
    ]);
    state.gateway.listAdSets.mockResolvedValue([
      { id: 's1', name: 'Parents', status: 'ACTIVE' },
    ]);
    state.gateway.listAds.mockResolvedValue([
      { id: 'a1', name: 'Beach video', status: 'ACTIVE' },
    ]);
    state.gateway.listResults.mockResolvedValue([
      { entityId: 'c1', insights: delivered },
    ]);
  });

  it('shows campaigns with their budget and results, and links to their ad sets', async () => {
    show('range=last_7d');
    const summer = await rowNamed('Summer');
    expect(await summer.findByText('€10.00')).toBeInTheDocument();
    expect(summer.getByText('€25.00 a day')).toBeInTheDocument();
    expect(
      summer.getByRole('link', { name: 'Open ad sets in Summer' }),
    ).toHaveAttribute(
      'href',
      '/acme/demo/ads/campaigns?range=last_7d&campaign=c1',
    );
    const winter = await rowNamed('Winter');
    expect(winter.getByText('Set on ad sets')).toBeInTheDocument();
    expect(winter.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('reads the ads of the ad set in the URL and names where it sits', async () => {
    show('campaign=c1&adset=s1');
    expect(await screen.findByText('Beach video')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Summer' })).toHaveAttribute(
      'href',
      '/acme/demo/ads/campaigns?campaign=c1',
    );
    expect(screen.getByText('Parents')).toBeInTheDocument();
    expect(state.gateway.listResults.mock.calls[0]?.slice(0, 2)).toEqual([
      { adAccountId: 'act_1', credentialId: 'login-1', platform: 'meta' },
      { datePreset: 'last_30d', level: 'ad', parentId: 's1' },
    ]);
  });

  it('keeps the campaigns on screen when results fail, and retries only those', async () => {
    state.gateway.listResults.mockRejectedValueOnce(new Error('rate limited'));
    show();
    expect(
      await screen.findByText(
        'Could not load results. Your ads are still listed below.',
      ),
    ).toBeInTheDocument();
    const summer = await rowNamed('Summer');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await summer.findByText('€10.00')).toBeInTheDocument();
  });

  it('offers to connect Facebook when there is no login', async () => {
    state.brand.credentials = [{ ...login, platform: 'twitter' }];
    show();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Connect Facebook' }),
    );
    expect(state.push).toHaveBeenCalledWith('/connectors/socials');
  });

  it('reads nothing from a login without ads access and reconnects that login', async () => {
    state.brand.credentials = [{ ...login, adsCapability: 'reconnect' }];
    show();
    expect(
      await screen.findByText('Facebook is connected, but without ads access'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect Facebook' }));
    expect(state.connect).toHaveBeenCalledWith('facebook', {
      credentialId: 'login-1',
    });
    expect(state.gateway.listAccounts).not.toHaveBeenCalled();
  });

  it('still shows ads when the login is too old to say what it may do', async () => {
    state.brand.credentials = [{ ...login, adsCapability: 'unknown' }];
    show();
    expect(
      await screen.findByText('Reconnect Facebook to edit'),
    ).toBeInTheDocument();
    expect(await screen.findByText('Summer')).toBeInTheDocument();
  });

  it('says so when the login has no ad accounts', async () => {
    state.gateway.listAccounts.mockResolvedValue([]);
    show();
    expect(
      await screen.findByText('No ad accounts on this Facebook login'),
    ).toBeInTheDocument();
  });

  it('tells an empty filter apart from an empty account', async () => {
    show('q=nothing');
    expect(
      await screen.findByText('Nothing matches your search or filters'),
    ).toBeInTheDocument();
  });
});
