// @vitest-environment jsdom
'use client';

import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CharactersTable from './characters-table';

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    <span data-src={src}>{alt}</span>
  ),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  const translate = translateFromCatalog('common.settings.characters');
  return {
    useTranslations: () => translate,
  };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/main${path}` }),
}));

const mocks = vi.hoisted(() => ({
  ingredients: new Map<string, unknown>(),
}));

vi.mock('@/hooks/media/use-ingredients-by-id', () => ({
  useIngredientsById: () => mocks.ingredients,
}));

vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: (
    ingredient: {
      mediaDelivery?: { url: string | null };
    } | null,
  ) => ingredient?.mediaDelivery ?? null,
}));

// Covered by MadeWithAssets.test.tsx.
vi.mock('@/features/library/references/MadeWithAssets', () => ({
  default: ({ characterId }: { characterId: string }) => (
    <p>{`Assets of ${characterId}`}</p>
  ),
}));

describe('CharactersTable', () => {
  beforeEach(() => {
    mocks.ingredients = new Map();
  });

  it('shows avatar and references through the issued media grant', () => {
    mocks.ingredients = new Map([
      [
        'img-1',
        {
          id: 'img-1',
          mediaDelivery: { url: 'https://signed.test/img-1?sig=1' },
        },
      ],
    ]);
    render(
      <CharactersTable
        canManageSharing={false}
        characters={[
          {
            avatarIngredientId: 'img-1',
            id: 'p1',
            label: 'Anna',
            referenceIngredientIds: ['img-1', 'img-2'],
          },
        ]}
        isLoading={false}
        onCreate={vi.fn()}
        onManageAvailability={vi.fn()}
        onManageReferences={vi.fn()}
      />,
    );

    expect(screen.getByText('Anna', { selector: 'span' })).toHaveAttribute(
      'data-src',
      'https://signed.test/img-1?sig=1',
    );
    // A reference without a readable URL shows a placeholder, not a broken image.
    expect(
      screen.getByRole('img', { name: 'Reference 2 of Anna' }),
    ).not.toHaveAttribute('data-src');
  });

  it('renders the empty state with a CTA when there are no characters', () => {
    const onCreate = vi.fn();
    render(
      <CharactersTable
        canManageSharing={false}
        characters={[]}
        isLoading={false}
        onCreate={onCreate}
        onManageAvailability={vi.fn()}
        onManageReferences={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('New character'));
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(screen.getByText('No characters yet')).toBeInTheDocument();
  });

  it('says nothing matches when a search leaves the list empty', () => {
    render(
      <CharactersTable
        canManageSharing={false}
        characters={[]}
        isFiltered
        isLoading={false}
        onManageAvailability={vi.fn()}
        onManageReferences={vi.fn()}
      />,
    );

    expect(screen.getByText('No characters match')).toBeInTheDocument();
    expect(screen.queryByText('No characters yet')).not.toBeInTheDocument();
  });

  it('renders a row per character with avatar and handle', () => {
    render(
      <CharactersTable
        canManageSharing={false}
        onManageAvailability={vi.fn()}
        onManageReferences={vi.fn()}
        characters={[
          {
            avatarIngredientId: 'img-1',
            handle: 'anna',
            id: 'p1',
            label: 'Anna',
            referenceIngredientIds: ['img-1'],
          },
        ]}
        isLoading={false}
        onCreate={vi.fn()}
      />,
    );

    expect(screen.getAllByText('Anna').length).toBeGreaterThan(0);
    expect(screen.getByText('@anna')).toBeInTheDocument();
  });

  it('links each row to the Library filtered to that character', () => {
    render(
      <CharactersTable
        canManageSharing={false}
        characters={[
          { id: 'p1', label: 'Anna', referenceIngredientIds: [] },
          { id: 'p2', label: 'Vincent', referenceIngredientIds: [] },
        ]}
        isLoading={false}
        onCreate={vi.fn()}
        onManageAvailability={vi.fn()}
        onManageReferences={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('link', {
        name: 'View assets made with Anna in Library',
      }),
    ).toHaveAttribute('href', '/acme/main/library/assets?characters=p1');
    expect(
      screen.getByRole('link', {
        name: 'View assets made with Vincent in Library',
      }),
    ).toHaveAttribute('href', '/acme/main/library/assets?characters=p2');
  });

  it('shows the first four reference thumbnails and counts the rest', () => {
    mocks.ingredients = new Map(
      ['img-1', 'img-2', 'img-3', 'img-4'].map((id) => [
        id,
        { id, ingredientUrl: `https://cdn.test/${id}.jpg` },
      ]),
    );
    render(
      <CharactersTable
        canManageSharing={false}
        characters={[
          {
            avatarIngredientId: 'img-1',
            id: 'p1',
            label: 'Anna',
            referenceIngredientIds: [
              'img-1',
              'img-2',
              'img-3',
              'img-4',
              'img-5',
              'img-6',
            ],
          },
        ]}
        isLoading={false}
        onCreate={vi.fn()}
        onManageAvailability={vi.fn()}
        onManageReferences={vi.fn()}
      />,
    );

    expect(screen.getAllByText(/^Reference \d+ of Anna$/)).toHaveLength(4);
    expect(screen.getByText('+2')).toBeInTheDocument();
  });

  it('opens reference management from the row action', () => {
    const onManageReferences = vi.fn();
    const anna = { id: 'p1', label: 'Anna', referenceIngredientIds: [] };
    render(
      <CharactersTable
        canManageSharing={false}
        characters={[anna]}
        isLoading={false}
        onCreate={vi.fn()}
        onManageAvailability={vi.fn()}
        onManageReferences={onManageReferences}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Manage references for Anna' }),
    );
    expect(onManageReferences).toHaveBeenCalledWith(anna);
  });

  it('opens the character, its references and its assets in the sidebar on row click', () => {
    const onManageReferences = vi.fn();
    const anna = {
      handle: 'anna',
      id: 'p1',
      label: 'Anna',
      referenceIngredientIds: ['img-1'],
    };
    render(
      <ContextSidebarProvider>
        <CharactersTable
          canManageSharing={false}
          characters={[anna]}
          isLoading={false}
          onCreate={vi.fn()}
          onManageAvailability={vi.fn()}
          onManageReferences={onManageReferences}
        />
        <ContextSidebarOutlet testId="rail" />
      </ContextSidebarProvider>,
    );

    fireEvent.click(screen.getByText('@anna'));

    const rail = within(screen.getByTestId('rail'));
    expect(rail.getByRole('heading', { name: 'Anna' })).toBeVisible();
    expect(rail.getByText('@anna')).toBeVisible();
    expect(rail.getByText('Assets of p1')).toBeVisible();
    expect(rail.getByText('This brand only')).toBeVisible();
    fireEvent.click(
      rail.getByRole('button', { name: 'Manage references for Anna' }),
    );
    fireEvent.click(
      rail.getByRole('button', { name: 'Add references for Anna' }),
    );
    expect(onManageReferences.mock.calls).toEqual([[anna], [anna]]);
  });

  it('hides management actions in the row and the sidebar for a character the brand cannot manage', () => {
    const anna = {
      handle: 'anna',
      id: 'p1',
      label: 'Anna',
      referenceIngredientIds: [],
    };
    render(
      <ContextSidebarProvider>
        <CharactersTable
          canManageCharacter={() => false}
          canManageSharing
          characters={[anna]}
          isLoading={false}
          onManageAvailability={vi.fn()}
          onManageReferences={vi.fn()}
        />
        <ContextSidebarOutlet testId="rail" />
      </ContextSidebarProvider>,
    );

    expect(
      screen.queryByRole('button', { name: 'Manage references for Anna' }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Manage availability for Anna' }),
    ).toBeNull();

    fireEvent.click(screen.getByText('@anna'));

    const rail = within(screen.getByTestId('rail'));
    expect(
      rail.queryByRole('button', { name: 'Manage references for Anna' }),
    ).toBeNull();
    expect(
      rail.queryByRole('button', { name: 'Manage availability for Anna' }),
    ).toBeNull();
    expect(
      rail.queryByRole('button', { name: 'Add references for Anna' }),
    ).toBeNull();
    expect(rail.getByText('Assets of p1')).toBeVisible();
  });
});
