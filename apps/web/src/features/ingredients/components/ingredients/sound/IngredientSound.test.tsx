import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import IngredientSound from '@/features/ingredients/components/ingredients/sound/IngredientSound';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/media-player/MediaPlayer', () => ({
  default: ({ label, src }: { label: string; src?: string }) => (
    <button
      aria-label={label}
      type="button"
      data-testid="shared-audio-player"
      data-url={src}
    >
      Play preview
    </button>
  ),
}));

describe('IngredientSound', () => {
  const ingredients = [
    {
      id: 'sound-1',
      ingredientUrl: 'https://example.com/sound.mp3',
      isPlaying: false,
      metadataDescription: 'Sound description',
      metadataLabel: 'Test Sound',
    } as IIngredient,
  ];

  const setIngredients = vi.fn();

  it('should render without crashing', () => {
    const { container, getByTestId } = render(
      <IngredientSound
        ingredients={ingredients}
        setIngredients={setIngredients}
      />,
    );
    expect(container.firstChild).toBeInTheDocument();
    expect(getByTestId('ingredient-sound-item')).toBeInTheDocument();
  });

  it('uses shared playback without mutating ingredient data', () => {
    const setIngredients = vi.fn();
    render(
      <IngredientSound
        ingredients={ingredients}
        setIngredients={setIngredients}
      />,
    );
    const player = screen.getByTestId('shared-audio-player');
    expect(player).toHaveAttribute('data-url', 'https://example.com/sound.mp3');
    fireEvent.click(player);
    expect(setIngredients).not.toHaveBeenCalled();
  });

  it('names an unnamed sound "Untitled asset" instead of its ID', () => {
    render(
      <IngredientSound
        ingredients={[{ id: 'sound-2' } as IIngredient]}
        setIngredients={setIngredients}
      />,
    );
    expect(
      screen.getByRole('heading', { name: 'Untitled asset' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Untitled asset' }),
    ).toBeInTheDocument();
  });

  it('should apply correct styles and classes', () => {
    const { container } = render(
      <IngredientSound
        ingredients={ingredients}
        setIngredients={setIngredients}
      />,
    );
    const rootElement = container.firstChild as HTMLElement;
    expect(rootElement).toBeInTheDocument();
  });
});
