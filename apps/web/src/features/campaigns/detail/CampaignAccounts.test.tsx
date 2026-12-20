import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import CampaignAccounts from './CampaignAccounts';

const refetch = vi.hoisted(() => vi.fn());

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});
vi.mock('@/features/campaigns/hooks/use-campaign-accounts', () => ({
  useCampaignAccounts: () => ({
    accounts: [],
    eligibleAccounts: [],
    isError: true,
    isPending: false,
    refetch,
  }),
}));
vi.mock('@/features/connectors/modal/use-connectors-modal', () => ({
  useConnectorsModalHref: () => () => '/connect',
}));

it('offers another try when the accounts cannot be loaded', () => {
  render(<CampaignAccounts brandId="brand-1" />);

  expect(
    screen.getByRole('heading', {
      name: 'Social accounts could not be loaded.',
    }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(refetch).toHaveBeenCalledTimes(1);
});
