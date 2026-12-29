// @vitest-environment jsdom

import type { BrandCharacterListItem } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CharacterReferencesDialog from './character-references-dialog';

const references = vi.hoisted(() => ({
  add: vi.fn(),
  isBusy: false,
  isFull: false,
  move: vi.fn(),
  referenceIds: ['img-1', 'img-2'] as string[],
  remove: vi.fn(),
  upload: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  const translate = translateFromCatalog('common.settings.characters');
  return { useTranslations: () => translate };
});

vi.mock('./use-character-references', () => ({
  useCharacterReferences: () => references,
}));

vi.mock('@/hooks/media/use-ingredients-by-id', () => ({
  useIngredientsById: () => new Map(),
}));

function renderDialog() {
  render(
    <CharacterReferencesDialog
      character={{ label: 'Anna' } as BrandCharacterListItem}
      onChanged={vi.fn()}
      onClose={vi.fn()}
    />,
  );
}

describe('CharacterReferencesDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    references.isFull = false;
  });

  it('shows the pictures in order with the first as the main one', () => {
    renderDialog();

    expect(screen.getByTestId('character-reference-1')).toHaveTextContent(
      'Main',
    );
    expect(screen.getByTestId('character-reference-2')).not.toHaveTextContent(
      'Main',
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Move picture 2 earlier' }),
    );
    expect(references.move).toHaveBeenCalledWith(1, -1);
    expect(screen.getByText('2 of 14 pictures')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('raises the limit as an alert when the list is full', () => {
    references.isFull = true;
    renderDialog();

    expect(screen.getByRole('alert')).toHaveTextContent(
      'A character can have up to',
    );
    for (const name of ['Upload', 'Add from Library']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    expect(screen.queryByRole('button', { name: 'Add pictures' })).toBeNull();
  });
});
