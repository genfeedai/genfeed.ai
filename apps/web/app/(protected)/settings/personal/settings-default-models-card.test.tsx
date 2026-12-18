import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SettingsDefaultModelsCardProps } from '@/features/settings/props/settings-default-models-card.props';
import SettingsDefaultModelsCard from './settings-default-models-card';

const mocks = vi.hoisted(() => ({ retiredKey: '' }));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({ settings: {} }),
}));
vi.mock('@/features/models/hooks/useEnabledTextModelOptions', () => ({
  useEnabledTextModelOptions: () => [{ label: 'Neon', value: 'text/neon' }],
}));
vi.mock('@/features/models/hooks/useRetiredModels', () => ({
  useRetiredModels: () => ({
    getRetiredModel: (key: string) =>
      key && key === mocks.retiredKey ? { key } : null,
  }),
}));
vi.mock('@/features/workflows/hooks/useWorkflowModelCatalog', () => ({
  useWorkflowModelCatalog: () => ({
    models: [
      { category: 'image-edit', key: 'new-edit', label: 'New Edit' },
      { category: 'voice', key: 'elevenlabs/eleven_v4', label: 'Speech' },
      { category: 'voice', key: 'heygen/avatar', label: 'Avatar' },
    ],
  }),
}));

const onChange = vi.fn();
const renderCard = (settings: SettingsDefaultModelsCardProps['settings']) =>
  render(
    <SettingsDefaultModelsCard
      isSaving={false}
      onChange={onChange}
      settings={settings}
    />,
  );
const pick = async (row: string, option: string) => {
  fireEvent.click(screen.getByRole('combobox', { name: row }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
};

describe('SettingsDefaultModelsCard', () => {
  beforeEach(() => {
    onChange.mockReset();
    mocks.retiredKey = '';
  });

  it('saves a model for one writing or media task', async () => {
    renderCard({});

    await pick('Copywriting', 'Neon');
    expect(onChange).toHaveBeenLastCalledWith({
      defaultCopywritingModel: 'text/neon',
    });
    await pick('Image edits', 'New Edit');
    expect(onChange).toHaveBeenLastCalledWith({
      defaultImageEditModel: 'new-edit',
    });
  });

  it('clears a saved model to follow the brand or organization again', async () => {
    renderCard({ defaultRewritingModel: 'text/neon' });

    await pick('Rewriting and edits', 'Use the brand or organization default');
    expect(onChange).toHaveBeenCalledWith({ defaultRewritingModel: null });
  });

  it('offers speech models only for voice', () => {
    renderCard({});
    fireEvent.click(screen.getByRole('combobox', { name: 'Voice' }));

    expect(screen.getByRole('option', { name: 'Speech' })).toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: 'Avatar' }),
    ).not.toBeInTheDocument();
  });

  it('says when the saved model was retired', () => {
    mocks.retiredKey = 'old-edit';
    renderCard({ defaultImageEditModel: 'old-edit' });

    expect(
      screen.getByText('This model is no longer available. Pick another one.'),
    ).toBeInTheDocument();
  });
});
