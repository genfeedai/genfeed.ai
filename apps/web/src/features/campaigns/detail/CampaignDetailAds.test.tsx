import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CampaignDetailAds from './CampaignDetailAds';
import '@testing-library/jest-dom/vitest';

const state = vi.hoisted(() => ({
  brandId: 'allowed',
  confirm: vi.fn(),
  prepare: vi.fn(),
}));
vi.mock('next-intl', async () => ({
  useTranslations: (await import('@app-tests/next-intl.stub'))
    .translateFromCatalog,
}));
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: state.confirm }) }),
);
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ prepareActivation: state.prepare }),
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => ({ success: vi.fn() }) },
}));
vi.mock('@/features/campaigns/hooks/use-campaign', () => ({
  useCampaign: () => ({ campaign: { id: 'campaign', brandId: state.brandId } }),
}));
vi.mock('@/features/campaigns/hooks/use-campaign-activations', () => ({
  useCampaignActivations: () => ({ activations: [], refetch: vi.fn() }),
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brands: [
      {
        id: 'allowed',
        credentials: [
          'facebook',
          'google_ads',
          'tiktok_ads',
          'x_ads',
          'linkedin_ads',
          'instagram',
        ].map((platform) => ({
          brandId: 'allowed',
          id: `credential-${platform}`,
          isConnected: true,
          platform,
          externalName: `Studio ${platform}`,
        })),
      },
    ],
    isReady: true,
    isBrandScopeResolved: true,
    selectedBrand: {
      id: 'other',
      credentials: [
        {
          id: 'wrong',
          platform: 'facebook',
          externalName: 'Unrelated',
          isConnected: true,
        },
      ],
    },
  }),
}));
vi.mock('@/features/ads/use-ads-manager-data', () => ({
  useAdAccounts: (login?: { id: string }) => ({
    data: login ? [{ name: 'Winter promotion', id: 'provider-account' }] : [],
  }),
}));
describe('Campaign advertising', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.brandId = 'allowed';
  });
  it.each([
    ['facebook', 'meta'],
    ['google_ads', 'google'],
    ['tiktok_ads', 'tiktok'],
    ['x_ads', 'x'],
    ['linkedin_ads', 'linkedin'],
  ])(
    'prepares only the confirmed %s account of the campaign brand',
    async (credential, platform) => {
      render(<CampaignDetailAds campaignId="campaign" />);
      fireEvent.click(
        screen.getByRole('combobox', { name: 'Connected account' }),
      );
      expect(screen.queryByText('Unrelated')).toBeNull();
      expect(screen.queryByText('Studio instagram')).toBeNull();
      fireEvent.click(await screen.findByText(`Studio ${credential}`));
      fireEvent.click(screen.getByRole('combobox', { name: 'Ad account' }));
      fireEvent.click(await screen.findByText('Winter promotion'));
      fireEvent.click(screen.getByRole('button', { name: /prepare/i }));
      expect(state.prepare).not.toHaveBeenCalled();
      await state.confirm.mock.calls[0][0].onConfirm();
      expect(state.prepare).toHaveBeenCalledWith('campaign', {
        credentialId: `credential-${credential}`,
        adAccountId: 'provider-account',
        platform,
      });
    },
  );
  it('clears the dependent choice when the login changes', async () => {
    const view = render(<CampaignDetailAds campaignId="campaign" />);
    const choose = async (name: string) => {
      fireEvent.click(
        screen.getByRole('combobox', { name: 'Connected account' }),
      );
      fireEvent.click(await screen.findByRole('option', { name }));
    };
    await choose('Studio facebook');
    fireEvent.click(screen.getByRole('combobox', { name: 'Ad account' }));
    fireEvent.click(await screen.findByText('Winter promotion'));
    expect(screen.getByRole('button', { name: /prepare/i })).toBeEnabled();
    await choose('Studio google_ads');
    expect(screen.getByRole('button', { name: /prepare/i })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }));
    fireEvent.change(screen.getByLabelText('Credential id'), {
      target: { value: 'organization-login' },
    });
    fireEvent.change(screen.getByLabelText('Ad account id'), {
      target: { value: 'manual-account' },
    });
    expect(screen.getByRole('button', { name: /prepare/i })).toBeEnabled();
    view.rerender(<CampaignDetailAds campaignId="another" />);
    expect(screen.getByRole('button', { name: /prepare/i })).toBeDisabled();
  });
  it('never falls back to the selected brand for a member without the campaign brand', () => {
    state.brandId = 'restricted';
    render(<CampaignDetailAds campaignId="campaign" />);
    expect(screen.queryByText('Unrelated')).toBeNull();
    expect(screen.getByRole('button', { name: /prepare/i })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Advanced' })).toBeNull();
  });
});
