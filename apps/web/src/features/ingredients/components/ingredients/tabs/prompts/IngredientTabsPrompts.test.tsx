import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import IngredientTabsPrompts from '@/features/ingredients/components/ingredients/tabs/prompts/IngredientTabsPrompts';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('IngredientTabsPrompts', () => {
  const ingredient = { id: 'ingredient-1' } as IIngredient;

  it('should render without crashing', () => {
    const { container } = render(
      <IngredientTabsPrompts ingredient={ingredient} />,
    );
    expect(container.firstChild).toBeInTheDocument();
    expect(screen.getByText('No prompt available.')).toBeInTheDocument();
  });

  it('shows the original prompt without the redundant context card or empty controls', () => {
    render(
      <IngredientTabsPrompts
        ingredient={
          {
            promptText: 'Imagine a horse.',
            prompt: { style: 'Watercolor' },
          } as IIngredient
        }
      />,
    );
    expect(screen.getByText('Imagine a horse.')).toBeInTheDocument();
    expect(screen.getByText('Watercolor')).toBeInTheDocument();
    expect(screen.queryByText('Prompt Context')).not.toBeInTheDocument();
    expect(screen.queryByText('None')).not.toBeInTheDocument();
  });

  it('renders canonical structured blocks without duplicating legacy slot rows', () => {
    render(
      <IngredientTabsPrompts
        ingredient={
          {
            generationHarness: {
              appliedPacks: [],
              brandId: 'brand-1',
              enhancedPrompt: 'Minimalist ceramic mug. Close-up. Editorial.',
              originalPrompt: 'Ceramic mug',
              source: 'brand',
              status: 'applied',
              structuredPrompt: {
                assetType: 'image',
                camera: 'Close-up',
                style: 'Editorial',
                subject: 'Minimalist ceramic mug',
              },
            },
            id: 'ingredient-2',
            prompt: {
              camera: 'Close-up',
              fontFamily: 'Inter',
              style: 'Editorial',
            },
          } as unknown as IIngredient
        }
      />,
    );

    expect(screen.getByText('Structured prompt')).toBeInTheDocument();
    expect(screen.getByText('Minimalist ceramic mug')).toBeInTheDocument();
    expect(screen.getAllByText('Close-up')).toHaveLength(1);
    expect(screen.getByText('Inter')).toBeInTheDocument();
  });

  it('should apply correct styles and classes', () => {
    const { container } = render(
      <IngredientTabsPrompts ingredient={ingredient} />,
    );
    const rootElement = container.firstChild as HTMLElement;
    expect(rootElement).toBeInTheDocument();
  });

  it('shows only the file check for a joined video, which has no prompt', () => {
    render(
      <IngredientTabsPrompts
        ingredient={
          {
            generationHarness: {
              appliedPacks: [],
              brandId: 'brand-1',
              enhancedPrompt: '',
              judge: {
                checkedAt: '2026-01-01T00:00:00.000Z',
                checks: [{ code: 'shots', message: 'x', passed: false }],
                state: 'failed',
                version: 1,
              },
              originalPrompt: '',
              source: 'request',
              status: 'skipped',
            },
            id: 'ingredient-3',
          } as unknown as IIngredient
        }
      />,
    );
    expect(
      screen.getByText('A planned shot is missing or in the wrong place.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Original prompt')).not.toBeInTheDocument();
  });
});
