import { ContentCampaignStatus } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import CampaignDetailOverview from '@/features/campaigns/detail/CampaignDetailOverview';
import '@testing-library/jest-dom/vitest';

vi.mock('@/features/campaigns/hooks/use-campaign', () => ({
  useCampaign: () => ({
    campaign: {
      brandId: 'brand-1',
      id: 'cmp-1',
      name: 'Autumn Reveal',
      status: ContentCampaignStatus.DRAFT,
    },
  }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brands: [{ id: 'brand-1', label: 'Acme' }] }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => path }),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@/features/campaigns/detail/CampaignAccounts', () => ({
  default: () => null,
}));

it('leaves the campaign name to the page header and still shows its status', () => {
  render(<CampaignDetailOverview campaignId="cmp-1" />);

  expect(screen.queryByText('Autumn Reveal')).not.toBeInTheDocument();
  expect(screen.getByText('Draft')).toBeInTheDocument();
  expect(screen.getByText('accounts.nextStep')).toBeInTheDocument();
});

it('shows one dash when the campaign has no dates', () => {
  render(<CampaignDetailOverview campaignId="cmp-1" />);

  expect(
    screen.getByText('columns.dates').nextElementSibling,
  ).toHaveTextContent(/^—$/);
});
