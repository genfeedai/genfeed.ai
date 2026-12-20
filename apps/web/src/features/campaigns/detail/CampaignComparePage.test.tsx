import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CampaignComparePage from '@/features/campaigns/detail/CampaignComparePage';
import '@testing-library/jest-dom/vitest';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/demo${path}` }),
}));

describe('CampaignComparePage', () => {
  it('asks for two campaigns in plain words and links back to the list', () => {
    render(<CampaignComparePage />);

    expect(
      screen.getByRole('heading', {
        name: 'Choose at least two campaigns to compare',
      }),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Back to Campaigns' }),
    ).toHaveAttribute('href', '/acme/demo/publishing/campaigns');
  });
});
