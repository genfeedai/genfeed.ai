import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ModalPostSimpleActions from './ModalPostSimpleActions';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('ModalPostSimpleActions', () => {
  it('gives the YouTube certification its own row above the buttons', () => {
    render(
      <ModalPostSimpleActions
        browserTimezone="UTC"
        composerStep="content"
        hasAccount
        hasPublishChoices
        isEditMode={false}
        isFormValid
        isOverLimit={false}
        isSubmitting={false}
        isThreadReply={false}
        isTitleError={false}
        onCancel={vi.fn()}
        onViewDetailsClick={vi.fn()}
        showViewDetailsButton={false}
        youtubeUpload={{ onMadeForKidsChange: vi.fn() }}
      />,
    );

    // A side-by-side footer squeezes the certification past the modal edge.
    const declaration = screen.getByRole('link').closest('p')?.parentElement;
    expect(declaration?.parentElement).toHaveClass('flex-col', 'items-stretch');
  });
});
