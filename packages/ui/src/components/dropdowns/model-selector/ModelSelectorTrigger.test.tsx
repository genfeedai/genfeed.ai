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

describe('ModelSelectorTrigger', () => {
  it('shows model brand and selected label for a single selected model', () => {
    render(
      <ModelSelectorTrigger
        selectedModels={[
          createModel({
            key: 'google/nano-banana-pro',
            label: 'Nano Banana Pro',
          }),
        ]}
        isOpen={false}
      />,
    );

    const button = screen.getByRole('button');
    expect(
      within(button).getByRole('img', { name: 'Google' }),
    ).toBeInTheDocument();
    expect(
      within(button).getByRole('img', { name: 'Image' }),
    ).toBeInTheDocument();
    expect(within(button).getByText('Nano Banana Pro')).toBeInTheDocument();
    expect(
      within(button).getByTestId('model-trigger-provider-icon'),
    ).toBeInTheDocument();
  });

  it('keeps a loaded auto label on one truncated line', () => {
    render(
      <ModelSelectorTrigger
        autoLabel="Auto · Lowest Cost"
        isAutoSelected
        isOpen={false}
        selectedModels={[]}
      />,
    );

    const button = screen.getByRole('button');
    const label = within(button).getByText('Auto · Lowest Cost');

    expect(button).toHaveClass('flex-nowrap', 'overflow-hidden');
    expect(label).toHaveClass('truncate', 'min-w-0');
  });

  it('exposes the credit cost on the cost badge and trigger title without nesting interactive controls', () => {
    render(
      <ModelSelectorTrigger
        isOpen={false}
        selectedModels={[
          createModel({
            cost: 17,
            costTier: CostTier.HIGH,
            key: 'google/imagen-3',
            label: 'Imagen 3',
          }),
        ]}
      />,
    );

    const button = screen.getByRole('button');
    const costBadge = within(button).getByText('$$$');

    expect(costBadge).toHaveAttribute('title', '17 credits');
    expect(costBadge).toHaveAttribute('aria-label', '17 credits');
    expect(button).toHaveAttribute('title', 'Imagen 3 · 17 credits');
  });

  it('drops residual model price and icon when Auto is selected', () => {
    render(
      <ModelSelectorTrigger
        isAutoSelected
        isOpen={false}
        selectedModels={[
          createModel({
            cost: 17,
            costTier: CostTier.HIGH,
            key: 'google/imagen-3',
            label: 'Imagen 3',
          }),
        ]}
      />,
    );

    const button = screen.getByRole('button');

    expect(within(button).getByText('Auto')).toBeInTheDocument();
    expect(within(button).queryByText('Imagen 3')).not.toBeInTheDocument();
    expect(within(button).queryByText('$$$')).not.toBeInTheDocument();
    expect(
      within(button).queryByTestId('model-trigger-provider-icon'),
    ).not.toBeInTheDocument();
  });

  it('reflects open state and summarizes multi-model selections', () => {
    render(
      <ModelSelectorTrigger
        isOpen
        selectedModels={[
          createModel({ key: 'google/imagen-3', label: 'Imagen 3' }),
          createModel({ key: 'openai/gpt-image-1', label: 'GPT Image 1' }),
        ]}
      />,
    );

    const button = screen.getByRole('button');

    expect(button).toHaveAttribute('data-state', 'open');
    expect(within(button).getByText('2 models')).toBeInTheDocument();
    expect(button).toHaveAttribute('title', 'Imagen 3, GPT Image 1');
  });
});
