// @vitest-environment jsdom
'use client';

import { LibraryElementType } from '@genfeedai/contracts';
import type { CreateLibraryElementInput } from '@genfeedai/contracts/interfaces';
import {
  LibraryElement,
  type UpdateLibraryElementInput,
} from '@services/content/library-elements.service';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ElementDialog from './element-dialog';

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    <span data-src={src}>{alt}</span>
  ),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  const translate = translateFromCatalog('pages.library.references.elements');
  return { useTranslations: () => translate };
});

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useGalleryModal: () => ({ openGallery: vi.fn() }),
  }),
);

vi.mock('@/hooks/media/use-ingredients-by-id', () => ({
  useIngredientsById: () => new Map(),
}));

/** The dialog's callbacks write into plain lists, so specs read what was saved. */
function setup(element?: LibraryElement) {
  const created: CreateLibraryElementInput[] = [];
  const updated: Array<{ id: string; input: UpdateLibraryElementInput }> = [];
  let closeCount = 0;
  render(
    <ElementDialog
      element={element}
      isBusy={false}
      onClose={() => {
        closeCount += 1;
      }}
      onCreate={async (input) => {
        created.push(input);
        return true;
      }}
      onUpdate={async (id, input) => {
        updated.push({ id, input });
        return true;
      }}
    />,
  );
  return { closeCount: () => closeCount, created, updated };
}

describe('ElementDialog', () => {
  it('creates a prop with a normalized handle', async () => {
    const { closeCount, created } = setup();

    fireEvent.click(screen.getByRole('radio', { name: 'Prop' }));
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: ' Black mug ' },
    });
    fireEvent.change(screen.getByLabelText('Handle'), {
      target: { value: '@Black-Mug' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create element' }));

    await waitFor(() => expect(closeCount()).toBe(1));
    expect(created).toEqual([
      {
        description: '',
        handle: 'black-mug',
        label: 'Black mug',
        referenceIngredientIds: [],
        type: LibraryElementType.PROP,
      },
    ]);
  });

  it('asks for a name and a valid handle before saving', () => {
    const { created } = setup();

    fireEvent.change(screen.getByLabelText('Handle'), {
      target: { value: 'not a handle!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create element' }));

    expect(screen.getByText('Name is required.')).toBeInTheDocument();
    expect(
      screen.getByText(/Handle must be 2–32 characters/),
    ).toBeInTheDocument();
    expect(created).toEqual([]);
  });

  it('lists reference files as ordered rows with the first as cover', async () => {
    const { updated } = setup(
      new LibraryElement({
        handle: 'loft-studio',
        id: 'el-1',
        kind: 'LOCATION',
        label: 'Loft studio',
        referenceIngredientIds: ['img-1', 'img-2'],
      }),
    );

    expect(screen.getByTestId('element-reference-1')).toHaveTextContent(
      'Cover',
    );
    expect(screen.getByTestId('element-reference-2')).not.toHaveTextContent(
      'Cover',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Move file 2 up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updated).toHaveLength(1));
    expect(updated[0]?.input.referenceIngredientIds).toEqual([
      'img-2',
      'img-1',
    ]);
  });

  it('saves edits to an existing element without changing its type', async () => {
    const { updated } = setup(
      new LibraryElement({
        description: 'Brick walls',
        handle: 'loft-studio',
        id: 'el-1',
        kind: 'LOCATION',
        label: 'Loft studio',
        referenceIngredientIds: ['img-1'],
      }),
    );

    expect(
      screen.queryByRole('radio', { name: 'Prop' }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Loft studio, evening' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updated).toHaveLength(1));
    expect(updated[0]).toEqual({
      id: 'el-1',
      input: {
        description: 'Brick walls',
        handle: 'loft-studio',
        label: 'Loft studio, evening',
        referenceIngredientIds: ['img-1'],
      },
    });
  });
});
