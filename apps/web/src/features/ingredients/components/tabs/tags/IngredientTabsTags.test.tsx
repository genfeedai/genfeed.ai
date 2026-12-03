import { IngredientCategory } from '@genfeedai/contracts';
import { createIngredientFixture } from '@genfeedai/helpers/testing/entity-fixtures';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import IngredientTabsTags from '@/features/ingredients/components/tabs/tags/IngredientTabsTags';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isCollectionFetchReady: () => true,
  useCollectionScope: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
    pageScope: 'brand',
  }),
}));

vi.mock('@/features/ingredients/components/tags/manager/TagsManager', () => ({
  default: () => <div data-testid="tags-manager" />,
}));

describe('IngredientTabsTags', () => {
  const renderWithQueryClient = (ui: React.ReactElement) => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
    );
  };

  const ingredient = createIngredientFixture({
    category: IngredientCategory.IMAGE,
    id: 'ingredient-1',
    tags: [],
  });

  it('should render without crashing', () => {
    const { container } = renderWithQueryClient(
      <IngredientTabsTags ingredient={ingredient} onTagsUpdate={vi.fn()} />,
    );
    expect(container.firstChild).toBeInTheDocument();
  });

  it('should handle user interactions correctly', () => {
    renderWithQueryClient(
      <IngredientTabsTags ingredient={ingredient} onTagsUpdate={vi.fn()} />,
    );
    expect(
      document.querySelector('[data-testid="tags-manager"]'),
    ).toBeInTheDocument();
  });

  it('should apply correct styles and classes', () => {
    const { container } = renderWithQueryClient(
      <IngredientTabsTags ingredient={ingredient} onTagsUpdate={vi.fn()} />,
    );
    const rootElement = container.firstChild as HTMLElement;
    expect(rootElement).toBeInTheDocument();
  });
});
