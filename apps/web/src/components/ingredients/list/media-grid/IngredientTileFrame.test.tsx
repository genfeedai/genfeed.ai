// @vitest-environment jsdom
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import IngredientTileFrame from './IngredientTileFrame';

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
});
