import { IngredientCategory } from '@genfeedai/contracts';
import type { IMusic } from '@genfeedai/contracts/interfaces';
import {
  createIngredientFixture,
  createMetadataFixture,
} from '@genfeedai/helpers/testing/entity-fixtures';
import { fireEvent, render, screen } from '@testing-library/react';
import ListRowSound from '@ui/lists/row-sound/ListRowSound';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const mockIngredient: IMusic = {
  ...createIngredientFixture({
    category: IngredientCategory.MUSIC,
    id: 'test-id',
    metadata: createMetadataFixture({
      description: 'A test sound description',
      label: 'Test Sound',
    }),
    provider: 'elevenlabs',
  }),
  isPlaying: false,
};

describe('ListRowSound', () => {
  it('renders legacy ingredient content without crashing', () => {
    const { container } = render(
      <ListRowSound ingredient={mockIngredient} index={0} />,
    );
    expect(container.firstChild).toBeInTheDocument();
    expect(screen.getByText('Test Sound')).toBeInTheDocument();
  });

  it('names an unnamed sound as untitled instead of showing its ID', () => {
    const { container } = render(
      <ListRowSound
        ingredient={{ ...mockIngredient, metadata: undefined }}
        index={0}
      />,
    );
    expect(screen.getByText('Untitled asset')).toBeInTheDocument();
    expect(container).not.toHaveTextContent('test-id');
  });

  it('handles legacy row click interactions', () => {
    const mockOnClick = vi.fn();
    const mockOnPlay = vi.fn();
    render(
      <ListRowSound
        ingredient={mockIngredient}
        index={0}
        onClick={mockOnClick}
        onPlay={mockOnPlay}
      />,
    );
    const listItem = screen.getByRole('button', { name: /Test Sound/i });
    fireEvent.click(listItem);
    expect(mockOnClick).toHaveBeenCalledWith('test-id');
  });

  it('renders slot-based content and active state', () => {
    render(
      <ListRowSound
        actions={<button type="button">Action</button>}
        badges={<span>Catalog</span>}
        isActive={true}
        metaPrimary="English"
        stats="12K"
        subtitle="Narration"
        title="Rachel"
      />,
    );
    const rootElement = screen
      .getByText('Rachel')
      .closest('li')?.firstElementChild;
    expect(rootElement).toBeInTheDocument();
    expect(rootElement).toHaveClass('ring-primary/50');
    expect(rootElement?.firstElementChild).toHaveClass(
      'grid-cols-[auto_minmax(0,1fr)]',
      'lg:grid-cols-[auto_minmax(0,1fr)_auto]',
    );
    expect(screen.getByText('Rachel')).toBeInTheDocument();
    expect(screen.getByText('Narration')).toBeInTheDocument();
    expect(screen.getByText('Action')).toBeInTheDocument();
  });

  it('stacks metadata before restoring dense desktop columns', () => {
    render(
      <ListRowSound
        metaPrimary="English"
        stats="12K"
        subtitle="Narration"
        title="Rachel"
      />,
    );

    expect(screen.getByRole('button', { name: /Rachel/i })).toHaveClass(
      'grid-cols-1',
      'sm:grid-cols-[minmax(0,2.4fr)_minmax(8rem,1.4fr)]',
      'lg:grid-cols-[minmax(0,2.4fr)_minmax(11.25rem,1.4fr)_minmax(7.5rem,0.8fr)]',
    );
  });
});
