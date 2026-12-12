import { BRAND_SUBSCRIBER_IMPORT_MAX_BYTES } from '@genfeedai/contracts/constants';
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import NewsletterImportDialog from '@/features/newsletter/subscribers/NewsletterImportDialog';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@/features/newsletter/hooks/use-newsletter-module', () => ({
  useNewsletterService: () => async () => null,
}));

describe('NewsletterImportDialog', () => {
  it('rejects a CSV over the size limit in an alert', () => {
    render(
      <NewsletterImportDialog
        brandId="brand-1"
        onClose={vi.fn()}
        onDone={vi.fn()}
      />,
    );
    const file = new File(['email'], 'readers.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'size', {
      value: BRAND_SUBSCRIBER_IMPORT_MAX_BYTES + 1,
    });

    fireEvent.change(screen.getByLabelText('CSV file'), {
      target: { files: [file] },
    });

    expect(
      screen
        .getByRole('alert')
        .querySelector('[data-slot="alert-description"]'),
    ).toBeInTheDocument();
  });
});
