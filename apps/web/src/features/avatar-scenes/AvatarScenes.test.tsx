// @vitest-environment jsdom
import { IngredientCategory } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AvatarScenes from './AvatarScenes';

const mocks = vi.hoisted(() => ({ images: [] as IIngredient[] }));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ refreshBrands: vi.fn() }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));

vi.mock('@hooks/auth/use-authed-query/use-authed-query', () => ({
  useAuthedQuery: () => ({
    data: mocks.images,
    isError: false,
    isLoading: false,
  }),
}));

describe('AvatarScenes', () => {
  beforeEach(() => {
    mocks.images = [];
  });

  it.each([
    ['Studio desk', 'Studio desk'],
    [undefined, 'Untitled asset'],
  ])('offers a scene labelled %s as %s', (metadataLabel, name) => {
    const url = 'https://cdn.example/scene-1.jpg';
    mocks.images = [
      {
        brandId: 'brand-1',
        category: IngredientCategory.IMAGE,
        id: 'scene-1',
        ingredientUrl: url,
        metadataLabel,
      } as IIngredient,
    ];
    const onSelect = vi.fn();
    render(
      <AvatarScenes
        brandId="brand-1"
        onSelect={onSelect}
        presenter="presenter-1"
        scenes={[{ ingredientId: 'scene-1', presenter: 'presenter-1' }]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Change scene' }));
    fireEvent.click(screen.getByRole('button', { name }));

    expect(onSelect).toHaveBeenCalledWith(url);
  });
});
