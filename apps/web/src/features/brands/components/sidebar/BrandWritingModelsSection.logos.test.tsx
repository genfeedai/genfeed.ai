import { expectModelLogo } from '@app-tests/model-logo.helpers';
import type { BrandDetailDefaultModelsCardProps } from '@props/pages/brand-detail.props';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import BrandWritingModelsSection from '@/features/brands/components/sidebar/BrandWritingModelsSection';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));

vi.mock('@/features/models/hooks/useEnabledTextModelOptions', () => ({
  useEnabledTextModelOptions: () => [
    { label: 'Grok 4.3', value: 'x-ai/grok-4.3' },
  ],
  useWritingModelValue: () => (savedKey: string) => savedKey,
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({ settings: {} }),
}));

it('shows the maker logo of a saved writing model in the control and the list', async () => {
  render(
    <BrandWritingModelsSection
      brand={
        {
          defaultCopywritingModel: 'x-ai/grok-4.3',
          id: 'brand-1',
        } as BrandDetailDefaultModelsCardProps['brand']
      }
    />,
  );

  const [copywriting] = screen.getAllByRole('combobox');
  expect(copywriting).toHaveTextContent('Grok 4.3');
  expectModelLogo(copywriting, 'xai');
  fireEvent.click(copywriting);
  expectModelLogo(
    await screen.findByRole('option', { name: 'Grok 4.3' }),
    'xai',
  );
});
