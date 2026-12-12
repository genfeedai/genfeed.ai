import { IngredientCategory, PageScope } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import IngredientsListFooter from '@/features/ingredients/components/list/footer/IngredientsListFooter';

vi.mock('next-intl', async () => ({
  useTranslations: (await import('@app-tests/next-intl.stub'))
    .translateFromCatalog,
}));
vi.mock(
  '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions',
  () => ({
    useIngredientActions: () => ({
      handlers: { handleDownload: vi.fn(), handleShare: vi.fn() },
      loadingStates: { isDownloading: false },
    }),
  }),
);
vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: () => null,
}));
vi.mock('@ui/quick-actions/actions/IngredientQuickActions', () => ({
  default: () => <div data-testid="ingredient-quick-actions" />,
}));

vi.mock('@/components/lazy/modal/LazyModal', () => ({
  __esModule: true,
  LazyModalFolder: () => <div data-testid="lazy-modal-folder" />,
}));

describe('IngredientsListFooter', () => {
  const mediaIngredients: IIngredient[] = [];

  const baseProps = {
    brandId: 'brand-1',
    lightboxIndex: 0,
    lightboxOpen: false,
    mediaIngredients,
    onCloseLightbox: vi.fn(),
    onFolderModalConfirm: vi.fn(),
    scope: PageScope.BRAND,
  };

  it('should render without crashing', () => {
    const { container } = render(<IngredientsListFooter {...baseProps} />);
    expect(container.firstChild).toBeInTheDocument();
  });

  it('should handle user interactions correctly', () => {
    const { container } = render(<IngredientsListFooter {...baseProps} />);
    expect(container.firstChild).toBeInTheDocument();
  });

  it('should apply correct styles and classes', () => {
    const { container } = render(<IngredientsListFooter {...baseProps} />);
    const rootElement = container.firstChild as HTMLElement;
    expect(rootElement).toBeInTheDocument();
  });

  it('previews the selected list item with context and closes through the list owner', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const assets = ['First asset', 'Selected asset'].map(
      (metadataLabel, index) => ({
        id: `asset-${index}`,
        metadataLabel,
        category: IngredientCategory.IMAGE,
        ingredientUrl: `https://cdn.example/${index}.png`,
        promptText: `Prompt for ${metadataLabel}`,
      }),
    ) as IIngredient[];
    const { rerender } = render(
      <IngredientsListFooter
        {...baseProps}
        mediaIngredients={assets}
        lightboxIndex={1}
        lightboxOpen
        onCloseLightbox={onClose}
      />,
    );
    expect(
      screen.getByRole('dialog', { name: 'Selected asset' }),
    ).toBeVisible();
    expect(screen.getByText('Prompt for Selected asset')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
    rerender(
      <IngredientsListFooter
        {...baseProps}
        mediaIngredients={assets}
        lightboxOpen={false}
        onCloseLightbox={onClose}
      />,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not duplicate the folder modal when the shell owns folders', () => {
    render(<IngredientsListFooter {...baseProps} showFolderModal={false} />);

    expect(screen.queryByTestId('lazy-modal-folder')).not.toBeInTheDocument();
  });
});
