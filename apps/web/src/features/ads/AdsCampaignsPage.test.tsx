import '@testing-library/jest-dom/vitest';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdsCampaignsPage from '@/features/ads/AdsCampaignsPage';

const state = vi.hoisted(() => ({
  brand: {} as Record<string, unknown> & {
    selectedBrand: { credentials: unknown[] };
  },
  connect: vi.fn(),
  gateway: {
    listAccounts: vi.fn(),
    listAdSets: vi.fn(),
    listAds: vi.fn(),
    listCampaigns: vi.fn(),
    listResults: vi.fn(),
    updateAd: vi.fn(),
    updateAdSet: vi.fn(),
    updateCampaign: vi.fn(),
  },
  notify: { error: vi.fn(), success: vi.fn() },
  openConfirm: vi.fn(),
  push: vi.fn(),
  query: '',
  replace: vi.fn(),
  role: 'admin',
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

vi.mock('@genfeedai/hooks/navigation/use-settings-href', () => ({
  useSettingsModalHref: () => (tab: string) => `/settings-modal/${tab}`,
}));

vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => state.role,
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: state.openConfirm }) }),
);

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => state.notify },
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    leading,
    refresh,
    right,
  }: {
    children: ReactNode;
    leading?: ReactNode;
    refresh?: ReactNode;
    right?: ReactNode;
  }) => (
    <main>
      {leading}
      {refresh}
      {right}
      {children}
    </main>
  ),
}));

const login = {
  adsCapability: 'ok',
  adsEditCapability: 'ok',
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
      <ContextSidebarProvider>
        <AdsCampaignsPage />
        <ContextSidebarOutlet />
      </ContextSidebarProvider>
    </QueryClientProvider>,
  );
}

const rowNamed = async (name: string) => {
  const row = (await screen.findByText(name)).closest('tr');
  if (!row) throw new Error(`${name} is not in a table row`);
  return within(row);
};

const account = {
  adAccountId: 'act_1',
  credentialId: 'login-1',
  platform: 'meta',
};

/** The name itself is a link further down; the rest of the row opens it. */
const open = async (name: string) =>
  fireEvent.click((await rowNamed(name)).getByText('Active'));

/** Answers the confirmation on screen with yes. */
const confirm = () =>
  act(async () => {
    await state.openConfirm.mock.lastCall?.[0].onConfirm();
  });

describe('AdsCampaignsPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    state.role = 'admin';
    state.connect.mockResolvedValue(undefined);
    state.brand = {
      credentialsError: null,
      credentialsLoading: false,
      isBrandScopeResolved: true,
      isReady: true,
      refreshBrands: vi.fn(),
      selectedBrand: { credentials: [login] },
    };
    state.gateway.listAccounts.mockResolvedValue([
      {
        currency: 'EUR',
        id: 'act_1',
        name: 'Demo shop',
        platform: 'meta',
        status: '1',
        timezone: 'Europe/Paris',
      },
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

  it('offers a Facebook login that has no Page and only reads ads', async () => {
    // The brand context keeps such a login out of its list of channels.
    state.brand.credentials = [];
    state.brand.selectedBrand.credentials = [
      {
        ...login,
        externalId: null,
        externalName: 'Sample Person',
        id: 'login-ads-only',
      },
    ];
    show();
    expect(await rowNamed('Summer')).toBeDefined();
  });

  it('shows the reach Meta sent per campaign, never a zero or a total', async () => {
    state.gateway.listResults.mockResolvedValue([
      { entityId: 'c1', insights: { ...delivered, reach: 640 } },
      { entityId: 'c2', insights: delivered },
    ]);
    show();
    const reachOf = async (name: string) => {
      await rowNamed(name);
      const column = screen
        .getAllByRole('columnheader')
        .findIndex((header) => header.textContent?.includes('Reach'));
      return screen.getByText(name).closest('tr')?.cells[column]?.textContent;
    };
    expect(await screen.findByText('640')).toBeInTheDocument();
    expect(await reachOf('Summer')).toBe('640');
    expect(await reachOf('Winter')).toBe('—');
    // Only the column is named Reach: people can be in several campaigns.
    expect(screen.getAllByText('Reach')).toHaveLength(1);

    fireEvent.click((await rowNamed('Winter')).getByText('Paused'));
    const label = (await screen.findAllByText('Reach')).at(-1);
    expect(label?.parentElement?.textContent).toBe('Reach—');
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

  it('offers to connect an ad platform when there is no login', async () => {
    state.brand.selectedBrand.credentials = [{ ...login, platform: 'twitter' }];
    show();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Connect an ad account' }),
    );
    expect(state.push).toHaveBeenCalledWith('/settings-modal/brand/accounts');
  });

  it('reads nothing from a login without ads access and reconnects that login', async () => {
    state.brand.selectedBrand.credentials = [
      { ...login, adsCapability: 'reconnect' },
    ];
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
    state.brand.selectedBrand.credentials = [
      { ...login, adsCapability: 'unknown', adsEditCapability: 'unknown' },
    ];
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
      await screen.findByText('No ad accounts on this Meta connection'),
    ).toBeInTheDocument();
  });

  it('tells an empty filter apart from an empty account', async () => {
    show('q=nothing');
    expect(
      await screen.findByText('Nothing matches your search or filters'),
    ).toBeInTheDocument();
  });

  it('pauses a campaign only after the person confirms, then reads it again', async () => {
    show();
    await open('Summer');
    fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    expect(state.openConfirm.mock.lastCall?.[0].label).toBe('Pause Summer?');
    expect(state.gateway.updateCampaign).not.toHaveBeenCalled();
    state.gateway.listCampaigns.mockResolvedValue([
      { dailyBudget: 25, id: 'c1', name: 'Summer', status: 'PAUSED' },
    ]);
    await confirm();
    expect(state.gateway.updateCampaign).toHaveBeenCalledWith(account, 'c1', {
      status: 'PAUSED',
    });
    expect(state.notify.success).toHaveBeenCalledWith('Summer is paused');
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Pause' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });

  it('shows the old and new budget before saving, and sends only the budget', async () => {
    show();
    await open('Summer');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const save = screen.getByRole('button', { name: 'Review changes' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Daily budget/), {
      target: { value: '40' },
    });
    fireEvent.click(save);
    expect(state.openConfirm.mock.lastCall?.[0].message).toBe(
      'Daily budget: €25.00 to €40.00. This applies right away.',
    );
    expect(state.gateway.updateCampaign).not.toHaveBeenCalled();
    await confirm();
    expect(state.gateway.updateCampaign).toHaveBeenCalledWith(account, 'c1', {
      dailyBudget: 40,
      expected: { dailyBudget: 25 },
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps what was typed when the platform refuses, and says why', async () => {
    state.gateway.updateAd.mockRejectedValue({
      response: { data: { errors: [{ detail: 'This name is taken.' }] } },
    });
    show('campaign=c1&adset=s1');
    await open('Beach video');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.queryByLabelText(/budget/i)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Name/), {
      target: { value: 'Beach cut' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
    await confirm();
    expect(await screen.findByText('This name is taken.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Name/)).toHaveValue('Beach cut');
    expect(state.notify.success).not.toHaveBeenCalled();
  });

  it('reports a pause that failed', async () => {
    state.gateway.updateCampaign.mockRejectedValue({});
    show();
    await open('Summer');
    fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    await confirm();
    expect(state.notify.error).toHaveBeenCalledWith(
      'Could not confirm that Summer was paused. Check its status before trying again.',
    );
  });

  it('explains a login that may read ads but not change them', async () => {
    state.brand.selectedBrand.credentials = [
      { ...login, adsEditCapability: 'reconnect' },
    ];
    show();
    expect(
      await screen.findByText('Facebook is connected, but can’t change ads'),
    ).toBeInTheDocument();
    await open('Summer');
    expect(
      await screen.findByRole('link', { name: /Open in Meta/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Edit' }),
    ).not.toBeInTheDocument();
  });

  it('offers no changes to someone who may only read ads', async () => {
    state.role = 'analytics';
    show();
    await open('Summer');
    expect(
      await screen.findByRole('link', { name: /Open in Meta/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Pause' }),
    ).not.toBeInTheDocument();
  });

  it('closes an open editor instead of saving its draft to another campaign on browser navigation', async () => {
    state.gateway.listCampaigns.mockResolvedValue([
      { dailyBudget: 25, id: 'c1', name: 'Summer', status: 'ACTIVE' },
      { dailyBudget: 80, id: 'c2', name: 'Autumn', status: 'ACTIVE' },
    ]);
    window.history.replaceState(
      null,
      '',
      '/acme/demo/ads/campaigns?selected=c1',
    );
    try {
      show();
      fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
      expect(
        screen.getByRole('dialog', { name: 'Edit Summer' }),
      ).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText(/Daily budget/), {
        target: { value: '40' },
      });

      act(() => {
        window.history.replaceState(
          null,
          '',
          '/acme/demo/ads/campaigns?selected=c2',
        );
        window.dispatchEvent(new PopStateEvent('popstate'));
      });

      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
      );
      expect(state.gateway.updateCampaign).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('clears an open row sidebar when switching ad accounts', async () => {
    state.gateway.listAccounts.mockResolvedValue([
      {
        currency: 'EUR',
        id: 'act_1',
        name: 'Shop A',
        platform: 'meta',
        status: '1',
        timezone: 'Europe/Paris',
      },
      {
        currency: 'EUR',
        id: 'act_2',
        name: 'Shop B',
        platform: 'meta',
        status: '1',
        timezone: 'Europe/Paris',
      },
    ]);
    state.gateway.listCampaigns.mockImplementation(
      async ({ adAccountId }: { adAccountId: string }) =>
        adAccountId === 'act_2'
          ? [{ dailyBudget: 50, id: 'c2', name: 'Winter', status: 'ACTIVE' }]
          : [{ dailyBudget: 25, id: 'c1', name: 'Summer', status: 'ACTIVE' }],
    );

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const renderTree = () => (
      <QueryClientProvider client={client}>
        <ContextSidebarProvider>
          <AdsCampaignsPage />
          <ContextSidebarOutlet />
        </ContextSidebarProvider>
      </QueryClientProvider>
    );
    state.query = 'account=act_1';
    const view = render(renderTree());

    await open('Summer');
    expect(
      await screen.findByRole('button', { name: 'Pause' }),
    ).toBeInTheDocument();

    state.query = 'account=act_2';
    view.rerender(renderTree());
    expect(await screen.findByText('Winter')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Pause' }),
    ).not.toBeInTheDocument();
  });

  it('edits and pauses a Google Ads campaign with loginCustomerId and keeps ad groups read-only', async () => {
    state.brand.selectedBrand.credentials = [
      {
        id: 'cred-google',
        isConnected: true,
        isDeleted: false,
        platform: 'google_ads',
      },
    ];
    state.gateway.listAccounts.mockResolvedValue([
      {
        currency: 'USD',
        id: '3333333333',
        loginCustomerId: '2222222222',
        name: 'Managed Google Shop',
        platform: 'google',
        status: 'ACTIVE',
        timezone: 'America/New_York',
      },
    ]);
    state.gateway.listCampaigns.mockResolvedValue([
      { dailyBudget: 50, id: 'g1', name: 'Search Brand', status: 'ENABLED' },
    ]);
    state.gateway.listAdSets.mockResolvedValue([
      { campaignId: 'g1', id: 'ag1', name: 'Exact Match', status: 'ENABLED' },
    ]);

    const expectedScope = {
      adAccountId: '3333333333',
      credentialId: 'cred-google',
      loginCustomerId: '2222222222',
      platform: 'google',
    };

    const view = show();
    expect(await screen.findByText('Search Brand')).toBeInTheDocument();
    expect(state.gateway.listAccounts).toHaveBeenCalledWith(
      'google',
      'cred-google',
      expect.any(AbortSignal),
    );
    expect(state.gateway.listCampaigns).toHaveBeenCalledWith(
      expectedScope,
      expect.any(AbortSignal),
    );

    fireEvent.click((await rowNamed('Search Brand')).getByText('Enabled'));
    expect(
      await screen.findByRole('link', { name: 'Open in Google Ads' }),
    ).toHaveAttribute('href', 'https://ads.google.com/');

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText(/Daily budget/), {
      target: { value: '75' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
    expect(state.openConfirm.mock.lastCall?.[0].message).toBe(
      'Daily budget: $50.00 to $75.00. This applies right away.',
    );
    await confirm();
    expect(state.gateway.updateCampaign).toHaveBeenCalledWith(
      expectedScope,
      'g1',
      { dailyBudget: 75, expected: { dailyBudget: 50 } },
    );

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(state.openConfirm.mock.lastCall?.[0].message).toContain(
      'Google Ads',
    );
    await confirm();
    expect(state.gateway.updateCampaign).toHaveBeenCalledWith(
      expectedScope,
      'g1',
      { status: 'PAUSED' },
    );

    view.unmount();
    show('campaign=g1');
    fireEvent.click((await rowNamed('Exact Match')).getByText('Enabled'));
    expect(
      await screen.findByRole('link', { name: 'Open in Google Ads' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Edit' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Pause' }),
    ).not.toBeInTheDocument();
  });

  it.each([
    {
      accountId: 'tt-1',
      campaignStatus: 'ENABLE',
      credentialPlatform: 'tiktok_ads',
      expectedManager: 'TikTok Ads Manager',
      gatewayPlatform: 'tiktok',
      statusText: 'Enable',
    },
    {
      accountId: 'x-1',
      campaignStatus: 'ACTIVE',
      credentialPlatform: 'x_ads',
      expectedManager: 'X Ads',
      gatewayPlatform: 'x',
      statusText: 'Active',
    },
    {
      accountId: 'li-1',
      campaignStatus: 'ACTIVE',
      credentialPlatform: 'linkedin_ads',
      expectedManager: 'LinkedIn Campaign Manager',
      gatewayPlatform: 'linkedin',
      statusText: 'Active',
    },
  ])(
    'pauses a $gatewayPlatform campaign after confirmation naming $expectedManager',
    async ({
      accountId,
      campaignStatus,
      credentialPlatform,
      expectedManager,
      gatewayPlatform,
      statusText,
    }) => {
      state.brand.selectedBrand.credentials = [
        {
          id: `cred-${gatewayPlatform}`,
          isConnected: true,
          isDeleted: false,
          platform: credentialPlatform,
        },
      ];
      state.gateway.listAccounts.mockResolvedValue([
        {
          currency: 'USD',
          id: accountId,
          name: `${expectedManager} Account`,
          platform: gatewayPlatform,
          status: 'ACTIVE',
          timezone: 'UTC',
        },
      ]);
      state.gateway.listCampaigns.mockResolvedValue([
        {
          dailyBudget: 30,
          id: 'camp-1',
          name: 'Spring Push',
          status: campaignStatus,
        },
      ]);

      show();
      fireEvent.click((await rowNamed('Spring Push')).getByText(statusText));
      fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));
      expect(state.openConfirm.mock.lastCall?.[0].message).toContain(
        expectedManager,
      );
      await confirm();
      expect(state.gateway.updateCampaign).toHaveBeenCalledWith(
        {
          adAccountId: accountId,
          credentialId: `cred-${gatewayPlatform}`,
          platform: gatewayPlatform,
        },
        'camp-1',
        { status: 'PAUSED' },
      );
    },
  );

  it('allows editing a LinkedIn draft without offering Pause', async () => {
    state.brand.selectedBrand.credentials = [
      {
        id: 'cred-linkedin',
        isConnected: true,
        isDeleted: false,
        platform: 'linkedin_ads',
      },
    ];
    state.gateway.listAccounts.mockResolvedValue([
      {
        currency: 'USD',
        id: 'li-1',
        name: 'LinkedIn Org',
        platform: 'linkedin',
        status: 'ACTIVE',
        timezone: 'UTC',
      },
    ]);
    state.gateway.listCampaigns.mockResolvedValue([
      { dailyBudget: 40, id: 'draft-1', name: 'Draft Launch', status: 'DRAFT' },
    ]);

    show();
    fireEvent.click((await rowNamed('Draft Launch')).getByText('Draft'));
    expect(
      await screen.findByRole('button', { name: 'Edit' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Pause' }),
    ).not.toBeInTheDocument();
  });

  it('starts a new ad in the account on screen', async () => {
    show();
    expect(await screen.findByRole('link', { name: 'New ad' })).toHaveAttribute(
      'href',
      '/acme/demo/ads/create?account=act_1&credential=login-1',
    );
  });

  it('offers no new ad to someone who may only read', async () => {
    state.role = 'analytics';
    show();
    await screen.findByText('Summer');
    expect(screen.queryByRole('link', { name: 'New ad' })).toBeNull();
  });

  it('reads no ads through a login that has lapsed', async () => {
    state.brand = {
      ...state.brand,
      selectedBrand: { credentials: [{ ...login, isConnected: false }] },
    };
    show();
    expect(
      await screen.findByRole('button', { name: 'Connect an ad account' }),
    ).toBeInTheDocument();
    expect(state.gateway.listAccounts).not.toHaveBeenCalled();
  });
});
