import { expectModelLogo } from '@app-tests/model-logo.helpers';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import AdvancedRoutingCard from './advanced-routing-card';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

it('shows the maker logo of an override in the control and the list', async () => {
  render(
    <AdvancedRoutingCard
      agentModelAccess={null}
      allowAdvancedOverrides
      generationModelOptions={[]}
      generationModelOverride=""
      generationModelOverrideUnresolvedKey={null}
      isModelCatalogLoading={false}
      isSaving={false}
      modelCostEstimates={{}}
      onAllowAdvancedOverridesChange={vi.fn()}
      onGenerationModelOverrideChange={vi.fn()}
      onReviewModelOverrideChange={vi.fn()}
      onThinkingModelOverrideChange={vi.fn()}
      reviewModelOptions={[]}
      reviewModelOverride=""
      reviewModelOverrideUnresolvedKey={null}
      thinkingModelOptions={[
        { label: 'Claude Opus 5.5', value: 'anthropic/claude-opus-5.5' },
      ]}
      thinkingModelOverride="anthropic/claude-opus-5.5"
      thinkingModelOverrideUnresolvedKey={null}
    />,
  );

  const [thinking] = screen.getAllByRole('combobox');
  expect(thinking).toHaveTextContent('Claude Opus 5.5');
  expectModelLogo(thinking, 'anthropic');
  fireEvent.click(thinking);
  expectModelLogo(
    await screen.findByRole('option', { name: 'Claude Opus 5.5' }),
    'anthropic',
  );
});
