// @vitest-environment jsdom
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { Ingredient } from '@genfeedai/models/content/ingredient.model';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import IngredientTextTile from './IngredientTextTile';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('IngredientTextTile', () => {
  it('names an unnamed asset "Untitled asset" instead of showing its ID', () => {
    const ingredient = new Ingredient({
      category: IngredientCategory.TEXT,
      id: 'clx81f2aq0003',
      status: IngredientStatus.GENERATED,
    });

    const { container } = render(
      <IngredientTextTile ingredient={ingredient} />,
    );

    expect(screen.getByText('Untitled asset')).toBeInTheDocument();
    expect(container).not.toHaveTextContent('clx81f2a');
  });
});
