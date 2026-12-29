// @vitest-environment jsdom
'use client';

import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReferencesTable from './references-table';

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    <span data-src={src}>{alt}</span>
  ),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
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

function readMenu(name: string) {
  fireEvent.keyDown(
    screen.getByRole('button', { name: `More actions for ${name}` }),
    { key: 'Enter' },
  );
  return screen.getAllByRole('menuitem').map((item) => item.textContent);
}

describe('ReferencesTable', () => {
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
      <ReferencesTable
        canManageSharing={false}
        references={[
          {
            avatarIngredientId: 'img-1',
            id: 'p1',
            kind: 'CHARACTER' as const,
            label: 'Anna',
            referenceIngredientIds: ['img-1', 'img-2'],
          },
        ]}
        isLoading={false}
        onEditElement={vi.fn()}
        onManageAvailability={vi.fn()}
        onManageReferences={vi.fn()}
        onMerge={vi.fn()}
        onRemove={vi.fn()}
        onRemoveElement={vi.fn()}
      />,
    );

    expect(screen.getByText('Anna', { selector: 'span' })).toHaveAttribute(
      'data-src',
      'https://signed.test/img-1?sig=1',
    );
    // A reference without a readable URL shows a placeholder, not a broken image.
    expect(
      screen.getAllByRole('img', { name: 'Picture 2 of Anna' })[0],
    ).not.toHaveAttribute('data-src');
  });

  it('says the list is empty when there are no references', () => {
    render(
      <ReferencesTable
        canManageSharing={false}
        isLoading={false}
        onEditElement={vi.fn()}
        onManageAvailability={vi.fn()}
        onManageReferences={vi.fn()}
        onMerge={vi.fn()}
        onRemove={vi.fn()}
        onRemoveElement={vi.fn()}
        references={[]}
      />,
    );

    expect(screen.getByText('No references yet')).toBeInTheDocument();
  });

  it('says nothing matches when a search leaves the list empty', () => {
    render(
      <ReferencesTable
        canManageSharing={false}
        references={[]}
        isFiltered
        isLoading={false}
        onEditElement={vi.fn()}
        onManageAvailability={vi.fn()}
        onManageReferences={vi.fn()}
        onMerge={vi.fn()}
        onRemove={vi.fn()}
        onRemoveElement={vi.fn()}
      />,
    );

    expect(screen.getByText('No references match')).toBeInTheDocument();
    expect(screen.queryByText('No references yet')).not.toBeInTheDocument();
  });

  it('renders a row per character with avatar and handle', () => {
    render(
      <ReferencesTable
        canManageSharing={false}
        onEditElement={vi.fn()}
        onManageAvailability={vi.fn()}
        onManageReferences={vi.fn()}
        onMerge={vi.fn()}
        onRemove={vi.fn()}
        onRemoveElement={vi.fn()}
        references={[
          {
            avatarIngredientId: 'img-1',
            handle: 'anna',
            id: 'p1',
            kind: 'CHARACTER' as const,
            label: 'Anna',
            referenceIngredientIds: ['img-1'],
          },
        ]}
        isLoading={false}
      />,
    );

    expect(screen.getAllByText('Anna').length).toBeGreaterThan(0);
    expect(screen.getByText('@anna')).toBeInTheDocument();
  });

  it('links each row to the Library filtered to that character', () => {
    render(
      <ReferencesTable
        canManageSharing={false}
        references={[
          {
            id: 'p1',
            kind: 'CHARACTER' as const,
            label: 'Anna',
            referenceIngredientIds: [],
          },
          {
            id: 'p2',
            kind: 'CHARACTER' as const,
            label: 'Vincent',
            referenceIngredientIds: [],
          },
        ]}
        isLoading={false}
        onEditElement={vi.fn()}
        onManageAvailability={vi.fn()}
        onManageReferences={vi.fn()}
        onMerge={vi.fn()}
        onRemove={vi.fn()}
        onRemoveElement={vi.fn()}
      />,
    );

    for (const [name, id] of [
      ['Anna', 'p1'],
      ['Vincent', 'p2'],
    ]) {
      readMenu(name);
      const link = screen.getByRole('menuitem', { name: 'View in Library' });
      expect(link).toHaveAttribute(
        'href',
        `/acme/main/library/assets?characters=${id}`,
      );
      fireEvent.keyDown(link, { key: 'Escape' });
    }
  });

  it('shows the first four reference thumbnails and counts the rest', () => {
    mocks.ingredients = new Map(
      ['img-1', 'img-2', 'img-3', 'img-4'].map((id) => [
        id,
        { id, ingredientUrl: `https://cdn.test/${id}.jpg` },
      ]),
    );
    render(
      <ReferencesTable
        canManageSharing={false}
        references={[
          {
            avatarIngredientId: 'img-1',
            id: 'p1',
            kind: 'CHARACTER' as const,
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
        onEditElement={vi.fn()}
        onManageAvailability={vi.fn()}
        onManageReferences={vi.fn()}
        onMerge={vi.fn()}
        onRemove={vi.fn()}
        onRemoveElement={vi.fn()}
      />,
    );

    const pictures = within(screen.getByRole('cell', { name: /^Picture 1/ }));
    expect(pictures.getAllByText(/^Picture \d+ of Anna$/)).toHaveLength(4);
    expect(pictures.getByText('+2')).toBeInTheDocument();
    expect(pictures.getByText('6 of 14 pictures')).toBeInTheDocument();
  });

  it('opens the pictures from the add tile', () => {
    const onManageReferences = vi.fn();
    const anna = {
      id: 'p1',
      kind: 'CHARACTER' as const,
      label: 'Anna',
      referenceIngredientIds: [],
    };
    render(
      <ReferencesTable
        canManageSharing={false}
        references={[anna]}
        isLoading={false}
        onEditElement={vi.fn()}
        onManageAvailability={vi.fn()}
        onManageReferences={onManageReferences}
        onMerge={vi.fn()}
        onRemove={vi.fn()}
        onRemoveElement={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Add pictures of Anna' })[0],
    );
    expect(onManageReferences).toHaveBeenCalledWith(anna);
  });

  it('opens the character, its references and its assets in the sidebar on row click', () => {
    const onManageReferences = vi.fn();
    const anna = {
      handle: 'anna',
      id: 'p1',
      kind: 'CHARACTER' as const,
      label: 'Anna',
      referenceIngredientIds: ['img-1'],
    };
    render(
      <ContextSidebarProvider>
        <ReferencesTable
          canManageSharing={false}
          references={[anna]}
          isLoading={false}
          onEditElement={vi.fn()}
          onManageAvailability={vi.fn()}
          onManageReferences={onManageReferences}
          onMerge={vi.fn()}
          onRemove={vi.fn()}
          onRemoveElement={vi.fn()}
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
      rail.getByRole('button', { name: 'Manage pictures of Anna' }),
    );
    fireEvent.click(rail.getByRole('button', { name: 'Add pictures of Anna' }));
    expect(onManageReferences.mock.calls).toEqual([[anna], [anna]]);
  });

  it('hides management actions in the row and the sidebar for a character the brand cannot manage', () => {
    const anna = {
      handle: 'anna',
      id: 'p1',
      kind: 'CHARACTER' as const,
      label: 'Anna',
      referenceIngredientIds: [],
    };
    render(
      <ContextSidebarProvider>
        <ReferencesTable
          canManageCharacter={() => false}
          canManageSharing
          references={[anna]}
          isLoading={false}
          onEditElement={vi.fn()}
          onManageAvailability={vi.fn()}
          onManageReferences={vi.fn()}
          onMerge={vi.fn()}
          onRemove={vi.fn()}
          onRemoveElement={vi.fn()}
        />
        <ContextSidebarOutlet testId="rail" />
      </ContextSidebarProvider>,
    );

    expect(
      screen.queryByRole('button', { name: 'Add pictures of Anna' }),
    ).toBeNull();
    expect(readMenu('Anna')).toEqual(['View in Library']);
    // An open menu hides the rest of the page from the queries below.
    fireEvent.keyDown(screen.getByRole('menuitem'), { key: 'Escape' });

    fireEvent.click(screen.getByText('@anna'));

    const rail = within(screen.getByTestId('rail'));
    expect(
      rail.queryByRole('button', { name: 'Manage pictures of Anna' }),
    ).toBeNull();
    expect(
      rail.queryByRole('button', { name: 'Manage availability for Anna' }),
    ).toBeNull();
    expect(
      rail.queryByRole('button', { name: 'Add pictures of Anna' }),
    ).toBeNull();
    expect(rail.getByText('Assets of p1')).toBeVisible();
  });

  it('shows an element beside a character and edits or removes it', () => {
    const loft = {
      avatarIngredientId: 'img-1',
      description: 'Bright loft',
      handle: 'loft-studio',
      id: 'el-1',
      kind: 'LOCATION' as const,
      label: 'Loft studio',
      referenceIngredientIds: ['img-1'],
    };
    const edited: unknown[] = [];
    const removed: unknown[] = [];
    render(
      <ContextSidebarProvider>
        <ReferencesTable
          canManageSharing
          isLoading={false}
          onEditElement={(element) => edited.push(element)}
          onManageAvailability={vi.fn()}
          onManageReferences={vi.fn()}
          onMerge={vi.fn()}
          onRemove={vi.fn()}
          onRemoveElement={(element) => removed.push(element)}
          references={[
            {
              id: 'p1',
              kind: 'CHARACTER',
              label: 'Anna',
              referenceIngredientIds: [],
            },
            loft,
          ]}
        />
        <ContextSidebarOutlet testId="rail" />
      </ContextSidebarProvider>,
    );

    expect(screen.getByText('Character')).toBeInTheDocument();
    expect(screen.getByText('Location')).toBeInTheDocument();
    expect(readMenu('Loft studio')).toEqual(['Edit', 'Remove']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    readMenu('Loft studio');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(edited).toEqual([loft]);
    expect(removed).toEqual([loft]);

    fireEvent.click(screen.getByText('@loft-studio'));
    const rail = within(screen.getByTestId('rail'));
    expect(rail.getByText('Bright loft')).toBeVisible();
    expect(rail.queryByText('Assets of el-1')).toBeNull();
  });
});
