import '@testing-library/jest-dom/vitest';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdsCreativesPage from '@/features/ads/AdsCreativesPage';

const state = vi.hoisted(() => ({
  brand: {} as Record<string, unknown> & {
    selectedBrand: { credentials: unknown[] };
  },
  gateway: {
    listAccounts: vi.fn(),
    listAdsByIds: vi.fn(),
    listResults: vi.fn(),
  },
  openRemix: vi.fn(),
  query: '',
  replace: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'demo', orgSlug: 'acme' }),
  usePathname: () => '/acme/demo/ads/creatives',
  useRouter: () => ({ push: vi.fn(), replace: state.replace }),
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

vi.mock('@/features/research/remix/DiscoveryRemixProvider', () => ({
  DiscoveryRemixProvider: ({ children }: { children: ReactNode }) => children,
  useDiscoveryRemix: () => ({ openRemix: state.openRemix }),
}));

vi.mock('@/features/research/remix/RemixBriefInspector', () => ({
  default: () => null,
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    right,
  }: {
    children: ReactNode;
    right?: ReactNode;
  }) => (
    <main>
      {right}
      {children}
    </main>
  ),
}));

const result = (entityId: string, insights: Record<string, number>) => ({
  entityId,
  insights: {
    clicks: 10,
    cpc: 1,
    cpm: 1,
    ctr: 1,
    dateStart: '2026-01-01',
    dateStop: '2026-01-31',
    impressions: 5000,
    platform: 'meta',
    spend: 1,
    ...insights,
  },
});

const ad = (id: string, name: string) => ({
  creative: { imageUrl: `https://example.com/${id}.png` },
  id,
  name,
  platform: 'meta',
  status: 'ACTIVE',
});

function connect(platform: string, adPlatform: string): void {
  state.brand = {
    credentialsError: null,
    credentialsLoading: false,
    isBrandScopeResolved: true,
    isReady: true,
    refreshBrands: vi.fn(),
    selectedBrand: {
      credentials: [
        {
          adsCapability: 'ok',
          id: 'login-1',
          isConnected: true,
          isDeleted: false,
          platform,
        },
      ],
    },
  };
  state.gateway.listAccounts.mockResolvedValue([
    {
      currency: 'EUR',
      id: 'act_1',
      name: 'Demo shop',
      platform: adPlatform,
      status: '1',
      timezone: 'UTC',
    },
  ]);
}

function show(query = '') {
  state.query = query;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ContextSidebarProvider>
        <AdsCreativesPage />
        <ContextSidebarOutlet testId="sidebar" />
      </ContextSidebarProvider>
    </QueryClientProvider>,
  );
}

const tileOrder = () =>
  screen
    .getAllByTestId(/^ads-creative-/)
    .map((tile) => tile.dataset.testid?.replace('ads-creative-', ''));

describe('AdsCreativesPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    connect('facebook', 'meta');
    state.gateway.listResults.mockResolvedValue([
      result('low', { roas: 4, spend: 5 }),
      result('high', { spend: 50 }),
    ]);
    state.gateway.listAdsByIds.mockImplementation(
      async (_account: unknown, ids: string[]) =>
        ids.map((id) => ad(id, `Ad ${id}`)),
    );
  });

  it('shows every ad of the account that ran, highest spend first', async () => {
    show('range=last_7d');
    await screen.findByAltText('Creative for Ad high');
    expect(tileOrder()).toEqual(['high', 'low']);
    expect(state.gateway.listResults.mock.calls[0]?.[1]).toEqual({
      datePreset: 'last_7d',
      level: 'ad',
    });
  });

  it('offers a Facebook login that has no Page and only reads ads', async () => {
    // The brand context keeps such a login out of its list of channels.
    state.brand.credentials = [];
    state.brand.selectedBrand.credentials = [
      {
        adsCapability: 'ok',
        externalId: null,
        externalName: 'Sample Person',
        id: 'login-ads-only',
        isConnected: true,
        isDeleted: false,
        platform: 'facebook',
      },
    ];
    show();
    expect(
      await screen.findByAltText('Creative for Ad high'),
    ).toBeInTheDocument();
  });

  it.each([
    ['spend', 'highest spend first'],
    ['roas', 'highest ROAS first'],
  ])('says how ads are ranked by %s', async (sort, order) => {
    show(`sort=${sort}`);
    expect(
      await screen.findByText(`Every ad that ran in these dates, ${order}.`),
    ).toBeInTheDocument();
  });

  it('puts ads without the chosen result last and shows it as missing', async () => {
    show('sort=roas');
    await screen.findByAltText('Creative for Ad low');
    expect(tileOrder()).toEqual(['low', 'high']);
    const last = within(screen.getByTestId('ads-creative-high'));
    expect(last.getByText('ROAS —')).toBeInTheDocument();
  });

  it('asks for the pictures of the ads on the current page only', async () => {
    state.gateway.listResults.mockResolvedValue(
      Array.from({ length: 30 }, (_, index) =>
        result(`ad${index}`, { spend: 100 - index }),
      ),
    );
    show('page=2');
    await screen.findByAltText('Creative for Ad ad24');
    expect(tileOrder()).toEqual([
      'ad24',
      'ad25',
      'ad26',
      'ad27',
      'ad28',
      'ad29',
    ]);
    expect(state.gateway.listAdsByIds.mock.calls[0]?.[1]).toHaveLength(6);
  });

  it('keeps an ad whose picture the platform no longer has', async () => {
    state.gateway.listAdsByIds.mockResolvedValue([ad('low', 'Ad low')]);
    show();
    const tile = within(await screen.findByTestId('ads-creative-high'));
    expect(
      tile.getByText('The ad platform returned no picture for this ad.'),
    ).toBeInTheDocument();
    expect(tile.getByText('Spend €50.00')).toBeInTheDocument();
  });

  it('still shows results when the pictures cannot be loaded', async () => {
    state.gateway.listAdsByIds.mockRejectedValue(new Error('refused'));
    show();
    expect(
      await screen.findByText(
        'Could not load the ad pictures. Results are still shown below.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Spend €50.00')).toBeInTheDocument();
  });

  it('does not call a failed report an account without ads', async () => {
    state.gateway.listResults.mockRejectedValue(new Error('refused'));
    show();
    expect(
      await screen.findByText('Could not load results for these ads'),
    ).toBeInTheDocument();
    expect(screen.queryByText('No ads ran in these dates')).toBeNull();
  });

  it('opens the results of an ad without offering to change it', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Open Ad low' }));
    const sidebar = within(await screen.findByTestId('sidebar'));
    expect(await sidebar.findByText('€5.00')).toBeInTheDocument();
    expect(
      sidebar.getByRole('link', { name: 'Open in Meta Ads Manager' }),
    ).toBeInTheDocument();
    expect(sidebar.queryByRole('button', { name: 'Pause' })).toBeNull();
  });

  it('remixes the ad it was asked to, through the login that shows it', async () => {
    show();
    const tile = within(await screen.findByTestId('ads-creative-low'));
    fireEvent.click(await tile.findByRole('button', { name: 'Remix' }));
    expect(state.openRemix).toHaveBeenCalledWith({
      adAccountId: 'act_1',
      adId: 'low',
      credentialId: 'login-1',
      kind: 'connected_ad',
      platform: 'meta',
    });
  });

  it('offers no remix for LinkedIn ads, which cannot be remade yet', async () => {
    connect('linkedin_ads', 'linkedin');
    show();
    await screen.findByAltText('Creative for Ad low');
    expect(screen.queryByRole('button', { name: 'Remix' })).toBeNull();
  });
});
