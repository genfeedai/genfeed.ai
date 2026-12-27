import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdsAccountsPage from '@/features/ads/AdsAccountsPage';

const state = vi.hoisted(() => ({
  brand: {} as Record<string, unknown>,
  connect: vi.fn(),
  gateway: { listAccounts: vi.fn() },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});
vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'demo', orgSlug: 'acme' }),
  usePathname: () => '/acme/demo/ads/accounts',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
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
vi.mock('@ui/layout/container/Container', () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const meta = {
  adsCapability: 'ok',
  adsEditCapability: 'ok',
  id: 'meta-login',
  isConnected: true,
  isDeleted: false,
  label: 'Demo Facebook',
  platform: 'facebook',
};
const google = {
  id: 'google-login',
  isConnected: true,
  isDeleted: false,
  label: 'Demo Google',
  platform: 'google_ads',
};
const shop = {
  currency: 'EUR',
  id: 'act_1',
  name: 'Demo shop',
  platform: 'meta',
  status: '1',
  timezone: 'Europe/Paris',
};

function show(...credentials: Record<string, unknown>[]) {
  state.brand = {
    isBrandScopeResolved: true,
    isReady: true,
    refreshBrands: vi.fn(),
    selectedBrand: { credentials },
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <AdsAccountsPage />
    </QueryClientProvider>,
  );
}

const card = (id: string) => within(screen.getByTestId(`ads-connection-${id}`));

describe('AdsAccountsPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    state.connect.mockResolvedValue(undefined);
    state.gateway.listAccounts.mockResolvedValue([shop]);
  });

  it('lists the ad accounts of a working connection', async () => {
    show(meta);
    expect(
      await screen.findByRole('link', { name: /Demo shop/ }),
    ).toHaveAttribute(
      'href',
      '/acme/demo/ads/campaigns?account=act_1&credential=meta-login',
    );
    const login = card('meta-login');
    for (const text of ['Working', 'Active', 'EUR', 'Europe/Paris'])
      expect(login.getByText(text)).toBeInTheDocument();
    expect(login.queryByRole('button', { name: 'Reconnect' })).toBeNull();
  });

  it('names what is wrong with an account and leaves missing facts missing', async () => {
    state.gateway.listAccounts.mockResolvedValue([
      { ...shop, currency: '', status: '3', timezone: '' },
      { ...shop, id: 'act_2', name: 'Demo outlet', status: '' },
    ]);
    show(meta);
    expect(await screen.findByText('Payment due')).toBeInTheDocument();
    expect(screen.queryByText('Active')).toBeNull();
    // No currency, no time zone, and no status for the second account.
    expect(screen.getAllByText('—')).toHaveLength(3);
  });

  it.each([
    ['a lapsed connection', { isConnected: false }, 'Disconnected'],
    [
      'a login without ads access',
      { adsCapability: 'reconnect' },
      'No ads access',
    ],
  ])(
    'offers to reconnect %s without asking the platform',
    async (_name, patch, label) => {
      show({ ...meta, ...patch });
      expect(await screen.findByText(label)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
      expect(state.connect).toHaveBeenCalledWith('facebook', {
        credentialId: 'meta-login',
      });
      expect(state.gateway.listAccounts).not.toHaveBeenCalled();
    },
  );

  it('says when a login may read ads but not change them', async () => {
    show({ ...meta, adsEditCapability: 'reconnect' });
    expect(await screen.findByText('View only')).toBeInTheDocument();
    expect(screen.getByText('Demo shop')).toBeInTheDocument();
  });

  it('shows one broken connection next to a working one', async () => {
    state.gateway.listAccounts.mockImplementation(async (platform: string) => {
      if (platform === 'google') throw new Error('refused');
      return [shop];
    });
    show(meta, google);
    expect(await screen.findByText('Not working')).toBeInTheDocument();
    expect(await screen.findByText('Demo shop')).toBeInTheDocument();
    const broken = card('google-login');
    fireEvent.click(broken.getByRole('button', { name: 'Reconnect' }));
    expect(state.connect).toHaveBeenCalledWith('google_ads', {
      credentialId: 'google-login',
    });
  });

  it('asks to connect an ad platform when the brand has none', async () => {
    show({ ...meta, platform: 'instagram' });
    expect(
      await screen.findByRole('button', { name: 'Connect an ad account' }),
    ).toBeInTheDocument();
  });
});
