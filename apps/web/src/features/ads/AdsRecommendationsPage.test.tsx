import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdsRecommendationsPage from '@/features/ads/AdsRecommendationsPage';

const state = vi.hoisted(() => ({
  brand: {} as Record<string, unknown>,
  gateway: {
    listAccounts: vi.fn(),
    listAdSets: vi.fn(),
    listAdsByIds: vi.fn(),
    listCampaigns: vi.fn(),
    listResults: vi.fn(),
    updateAd: vi.fn(),
    updateAdSet: vi.fn(),
  },
  notify: { error: vi.fn(), success: vi.fn() },
  openConfirm: vi.fn(),
  role: 'admin',
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});
vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'demo', orgSlug: 'acme' }),
  usePathname: () => '/acme/demo/ads/recommendations',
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
  () => ({ usePlatformOAuthConnect: () => vi.fn() }),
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
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const scope = {
  adAccountId: 'act_1',
  credentialId: 'meta-login',
  platform: 'meta',
};
const results = (entityId: string, spend: number, roas: number) => ({
  entityId,
  insights: { clicks: 200, ctr: 2, impressions: 10_000, roas, spend },
});
const adSet = {
  campaignId: 'c1',
  dailyBudget: 15,
  id: 's1',
  name: 'Parents',
  status: 'ACTIVE',
};

function show(adsEditCapability = 'ok') {
  state.brand = {
    isBrandScopeResolved: true,
    isReady: true,
    refreshBrands: vi.fn(),
    selectedBrand: {
      credentials: [
        {
          adsCapability: 'ok',
          adsEditCapability,
          id: 'meta-login',
          isConnected: true,
          isDeleted: false,
          label: 'Demo Facebook',
          platform: 'facebook',
        },
      ],
    },
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <AdsRecommendationsPage />
    </QueryClientProvider>,
  );
}

const confirm = () => state.openConfirm.mock.lastCall?.[0].onConfirm();

describe('AdsRecommendationsPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    state.role = 'admin';
    state.gateway.listAccounts.mockResolvedValue([
      { currency: 'EUR', id: 'act_1', name: 'Demo shop', status: '1' },
    ]);
    state.gateway.listCampaigns.mockResolvedValue([
      { id: 'c1', name: 'Summer', status: 'ACTIVE' },
    ]);
    state.gateway.listAdSets.mockResolvedValue([adSet]);
    state.gateway.listAdsByIds.mockResolvedValue([
      { adSetId: 's1', id: 'a1', name: 'Beach video', status: 'ACTIVE' },
    ]);
    state.gateway.listResults.mockImplementation(
      async (_scope: unknown, { level }: { level: string }) =>
        ({ ad: [results('a1', 40, 0.6)], adset: [results('s1', 105, 3)] })[
          level
        ] ?? [],
    );
  });

  it('raises a budget only after showing the current and the new amount', async () => {
    show();
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Raise to €18.00 a day: Parents',
      }),
    );
    expect(state.openConfirm.mock.lastCall?.[0]).toMatchObject({
      label: 'Raise the budget of Parents?',
      message: 'Daily budget: €15.00 to €18.00. This applies right away.',
    });
    expect(state.gateway.updateAdSet).not.toHaveBeenCalled();

    state.gateway.listAdSets.mockResolvedValue([{ ...adSet, dailyBudget: 18 }]);
    await confirm();
    expect(state.gateway.updateAdSet).toHaveBeenCalledWith(scope, 's1', {
      dailyBudget: 18,
      expected: { dailyBudget: 15 },
    });
    await waitFor(() => expect(screen.queryByText('Parents')).toBeNull());
    expect(state.notify.success).toHaveBeenCalledWith('Parents is updated');
  });

  it('says so when the budget changed on the platform meanwhile', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: /^Raise/ }));
    state.gateway.updateAdSet.mockRejectedValue({
      response: { data: { errors: [{ status: 409 }] }, status: 409 },
    });
    await confirm();
    expect(state.notify.error).toHaveBeenCalledWith(
      expect.stringContaining('nothing was saved'),
    );
    expect(state.notify.success).not.toHaveBeenCalled();
  });

  it('pauses an ad after a confirmation', async () => {
    show();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Pause: Beach video' }),
    );
    expect(state.gateway.updateAd).not.toHaveBeenCalled();
    await confirm();
    expect(state.gateway.updateAd).toHaveBeenCalledWith(scope, 'a1', {
      status: 'PAUSED',
    });
  });

  it.each([
    ['another role', 'analytics', 'ok'],
    ['a login that may only read', 'admin', 'reconnect'],
  ])('shows the advice without buttons to %s', async (_name, role, edit) => {
    state.role = role;
    show(edit);
    expect(
      await screen.findByText('Raise to €18.00 a day'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Raise|Pause)/ })).toBeNull();
  });

  it('says when nothing needs to change', async () => {
    state.gateway.listResults.mockResolvedValue([]);
    show();
    expect(
      await screen.findByText('Nothing to change right now'),
    ).toBeInTheDocument();
  });

  it('gives no advice when a part of the results is missing', async () => {
    state.gateway.listAdSets.mockRejectedValue(new Error('refused'));
    show();
    expect(
      await screen.findByText('Could not work out recommendations'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
