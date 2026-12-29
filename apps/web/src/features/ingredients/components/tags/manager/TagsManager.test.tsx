import {
  createIngredientFixture,
  createTagFixture,
} from '@genfeedai/helpers/testing/entity-fixtures';
import { resourceDocument } from '@genfeedai/services/__mocks__/http.mock';
import { installFakeHttpRoutes } from '@genfeedai/services/__mocks__/http-routes.fake';
import { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { TagsService } from '@genfeedai/services/content/tags.service';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import TagsManager from '@/features/ingredients/components/tags/manager/TagsManager';

vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('tags-manager-token'),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isCollectionFetchReady: () => true,
  useCollectionScope: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
    pageScope: 'brand',
  }),
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: vi.fn(() => ({
    data: [],
    error: null,
    isFetching: false,
    isLoading: false,
    refetch: vi.fn(),
  })),
}));

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

describe('TagsManager', () => {
  it("shows the ingredient's tags with an Add Tag action", () => {
    render(
      <TagsManager
        ingredient={createIngredientFixture({
          id: 'ingredient_1',
          tags: [createTagFixture({ id: 'tag-1', label: 'Launch' })],
        })}
        ingredientCategory="image"
        onTagsChange={vi.fn()}
      />,
    );

    expect(screen.getByText('Launch')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add Tag/ })).toBeInTheDocument();
  });

  it('attaches a newly created tag to the ingredient', async () => {
    const user = userEvent.setup();
    const onTagsChange = vi.fn();
    installFakeHttpRoutes(TagsService.getInstance('tags-manager-token'), {
      'POST ': resourceDocument(
        { label: 'Spring drop' },
        { id: 'tag-2', type: 'tag' },
      ),
    });
    const ingredientHttp = installFakeHttpRoutes(
      IngredientsService.getInstance('tags-manager-token'),
      {
        'PATCH ingredient_1/tags': resourceDocument(
          {},
          { id: 'ingredient_1', type: 'ingredient' },
        ),
      },
    );
    render(
      <TagsManager
        ingredient={createIngredientFixture({
          id: 'ingredient_1',
          tags: [createTagFixture({ id: 'tag-1', label: 'Launch' })],
        })}
        ingredientCategory="image"
        onTagsChange={onTagsChange}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Add Tag/ }));
    await user.click(screen.getByRole('button', { name: /Create New Tag/ }));
    await user.type(screen.getByRole('textbox'), 'Spring drop');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByText('Spring drop')).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(ingredientHttp.bodies['PATCH ingredient_1/tags']).toEqual([
        { data: { attributes: { tags: ['tag-1', 'tag-2'] } } },
      ]),
    );
  });
});
