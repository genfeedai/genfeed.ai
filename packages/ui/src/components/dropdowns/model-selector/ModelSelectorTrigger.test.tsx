import { CostTier, ModelCategory, ModelProvider } from '@genfeedai/contracts';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { render, screen, within } from '@testing-library/react';
import ModelSelectorTrigger from '@ui/dropdowns/model-selector/ModelSelectorTrigger';
import { describe, expect, it } from 'vitest';

function createModel(
  overrides: Partial<IModel> & Pick<IModel, 'key' | 'label'>,
): IModel {
  return {
    category: ModelCategory.IMAGE,
    cost: 1,
    createdAt: '2026-01-01',
    id: overrides.key,
    isActive: true,
    isDefault: false,
    isDeleted: false,
    provider: ModelProvider.REPLICATE,
    updatedAt: '2026-01-01',
    ...overrides,
  } as IModel;
}

const imagen = createModel({
  cost: 17,
  costTier: CostTier.HIGH,
  key: 'google/imagen-3',
  label: 'Imagen 3',
});

describe('ModelSelectorTrigger', () => {
  it('shows the brand and name of an exact model', () => {
    render(
      <ModelSelectorTrigger isOpen={false} label="Imagen 3" model={imagen} />,
    );

    const button = screen.getByRole('button');
    expect(
      within(button).getByRole('img', { name: 'Google' }),
    ).toBeInTheDocument();
    expect(within(button).getByText('Imagen 3')).toBeInTheDocument();
    expect(button).toHaveAttribute('title', 'Imagen 3 · 17 credits');
  });

  it('reads as the choice and names the model behind it in the title', () => {
    render(<ModelSelectorTrigger isOpen={false} label="HD" model={imagen} />);

    const button = screen.getByRole('button');
    expect(within(button).getByText('HD')).toBeInTheDocument();
    expect(within(button).queryByText('Imagen 3')).not.toBeInTheDocument();
    expect(button).toHaveAttribute('title', 'HD · Imagen 3 · 17 credits');
    expect(within(button).getByText('$$$')).toHaveAttribute(
      'aria-label',
      '17 credits',
    );
  });

  it('shows no price or brand on Auto, on one truncated line', () => {
    render(<ModelSelectorTrigger isAutoSelected isOpen={false} label="Auto" />);

    const button = screen.getByRole('button');
    expect(button).toHaveClass('flex-nowrap', 'overflow-hidden');
    expect(within(button).getByText('Auto')).toHaveClass('truncate', 'min-w-0');
    expect(within(button).queryByText('$$$')).not.toBeInTheDocument();
    expect(
      within(button).queryByTestId('model-trigger-provider-icon'),
    ).not.toBeInTheDocument();
  });

  it('reflects the open state', () => {
    render(<ModelSelectorTrigger isOpen label="HD" model={imagen} />);

    expect(screen.getByRole('button')).toHaveAttribute('data-state', 'open');
  });
});
