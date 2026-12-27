import '@testing-library/jest-dom/vitest';
import { ModelCategory } from '@genfeedai/contracts';
import type { BrandDetailDefaultModelsCardProps } from '@props/pages/brand-detail.props';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import BrandWritingModelsSection from '@/features/brands/components/sidebar/BrandWritingModelsSection';

const models = [
  {
    category: ModelCategory.TEXT,
    id: 'writer-id',
    key: 'vendor/writer',
    label: 'Writer',
  },
  {
    capabilities: ['brand-ocr'],
    category: ModelCategory.TEXT,
    id: 'ocr-id',
    key: 'vendor/ocr',
    label: 'Image reader',
  },
];

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));

vi.mock('@/features/workflows/hooks/useWorkflowModelCatalog', () => ({
  useWorkflowModelCatalog: () => ({ models }),
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({
    settings: { enabledModelIds: ['writer-id', 'ocr-id'] },
  }),
}));

it('lists no image reader and shows one saved earlier as inherited', async () => {
  render(
    <BrandWritingModelsSection
      brand={
        {
          defaultCopywritingModel: 'vendor/ocr',
          id: 'brand-1',
        } as BrandDetailDefaultModelsCardProps['brand']
      }
    />,
  );

  const [copywriting] = screen.getAllByRole('combobox');
  expect(copywriting).not.toHaveTextContent('vendor/ocr');
  expect(copywriting).not.toHaveTextContent('Image reader');
  fireEvent.click(copywriting);
  expect(
    await screen.findByRole('option', { name: 'Writer' }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole('option', { name: /Image reader|vendor\/ocr/ }),
  ).not.toBeInTheDocument();
});
