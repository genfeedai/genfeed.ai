// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import GeneratePlanDialog from './GeneratePlanDialog';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ brandId: 'brand-1' }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/brand${path}` }),
}));

vi.mock('./useGeneratePlanDialog', () => ({
  useGeneratePlanDialog: () => ({
    form: {
      advertiserIds: [],
      isImportedHistoryIncluded: true,
      isPatternsIncluded: true,
      itemCount: '7',
      periodEnd: '2026-01-08',
      periodStart: '2026-01-01',
      sourceIds: [],
      topics: '',
    },
    handleSubmit: vi.fn(),
    isLoadingSummary: false,
    seedPreview: {
      advertisers: [],
      importedPostCount: 0,
      isColdStart: true,
      patternCount: 0,
      sources: [],
    },
    setForm: vi.fn(),
    setIsImportedHistoryIncluded: vi.fn(),
    setIsPatternsIncluded: vi.fn(),
    summary: null,
    toggleAdvertiser: vi.fn(),
    toggleSource: vi.fn(),
  }),
}));

describe('GeneratePlanDialog', () => {
  it('labels the plan fields', () => {
    render(
      <GeneratePlanDialog
        isOpen
        isSubmitting={false}
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Period start')).toHaveValue('2026-01-01');
    expect(screen.getByLabelText('Period end')).toHaveValue('2026-01-08');
    expect(screen.getByLabelText('Items')).toHaveValue(7);
    expect(screen.getByLabelText('Topics (optional)')).toBeVisible();
  });

  it('shows each empty seed list as an empty state with its way out', () => {
    render(
      <GeneratePlanDialog
        isOpen
        isSubmitting={false}
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    const [advertisers, sources] = screen.getAllByTestId('empty-state');
    expect(advertisers).toHaveTextContent('No watched advertisers yet');
    expect(sources).toHaveTextContent('No followed creators yet');
    expect(
      screen.getAllByRole('link', { name: 'Browse Discovery' }),
    ).toHaveLength(2);
  });
});
