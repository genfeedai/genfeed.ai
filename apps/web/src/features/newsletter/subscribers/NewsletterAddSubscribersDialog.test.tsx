import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import NewsletterAddSubscribersDialog from '@/features/newsletter/subscribers/NewsletterAddSubscribersDialog';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@/features/newsletter/hooks/use-newsletter-module', () => ({
  useNewsletterService: () => async () => ({
    addSubscribers: async () => {
      throw new Error('refused');
    },
  }),
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

describe('NewsletterAddSubscribersDialog', () => {
  it('reports a refused add in an alert and keeps the dialog open', async () => {
    const onDone = vi.fn();
    render(
      <NewsletterAddSubscribersDialog
        brandId="brand-1"
        onClose={vi.fn()}
        onDone={onDone}
      />,
    );

    fireEvent.change(screen.getByLabelText('Email addresses'), {
      target: { value: 'reader@example.com' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Send confirmation emails' }),
    );

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(
      screen
        .getByRole('alert')
        .querySelector('[data-slot="alert-description"]'),
    ).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });
});
