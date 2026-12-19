// @vitest-environment jsdom
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import IngredientTileFrame from './IngredientTileFrame';

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));

vi.mock('@ui/dropdowns/status/DropdownStatus', () => ({
  default: () => <div data-testid="status-dropdown" />,
}));

describe('IngredientTileFrame', () => {
  it('applies content-visibility: auto and contain-intrinsic-size to skip offscreen layout/paint', () => {
    const ingredient = {
      category: IngredientCategory.TEXT,
      id: 'text-tile-1',
      metadataLabel: 'Caption',
      status: IngredientStatus.GENERATED,
    } as IIngredient;

    const { container } = render(
      <IngredientTileFrame ingredient={ingredient}>
        <span>Card body</span>
      </IngredientTileFrame>,
    );

    const card = container.querySelector('[data-masonry-item="true"]');
    expect(card).toHaveClass(
      '[content-visibility:auto]',
      '[contain-intrinsic-size:auto_220px]',
    );
  });

  it("names an unnamed asset in the reader's language", () => {
    render(
      <IngredientTileFrame
        ingredient={
          {
            category: IngredientCategory.TEXT,
            id: 'text-tile-1',
            status: IngredientStatus.GENERATED,
          } as IIngredient
        }
        onClickIngredient={vi.fn()}
      >
        <span>Card body</span>
      </IngredientTileFrame>,
    );

    expect(
      screen.getAllByLabelText(/ui\.assetLabel\.untitled/).length,
    ).toBeGreaterThan(0);
  });
});
