import '@testing-library/jest-dom/vitest';
import { expectModelLogo } from '@app-tests/model-logo.helpers';
import { resolveWritingChoiceModelKey } from '@genfeedai/contracts/constants';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SettingsDefaultModelsCardProps } from '@/features/settings/props/settings-default-models-card.props';
import SettingsDefaultModelsCard from './settings-default-models-card';

const mocks = vi.hoisted(() => ({
  retiredKey: '',
  textOptions: [] as { label: string; value: string }[],
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({ settings: {} }),
}));
vi.mock(
  '@/features/models/hooks/useEnabledTextModelOptions',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/models/hooks/useEnabledTextModelOptions')
    >()),
    useEnabledTextModelOptions: () => mocks.textOptions,
  }),
);
vi.mock('@/features/models/hooks/useRetiredModels', () => ({
  useRetiredModels: () => ({
    getRetiredModel: (key: string) =>
      key && key === mocks.retiredKey ? { key } : null,
  }),
}));
vi.mock('@/features/workflows/hooks/useWorkflowModelCatalog', () => ({
  useWorkflowModelCatalog: () => ({
    models: [
      {
        category: 'image',
        cost: 4,
        createdAt: '2026-11-01',
        isActive: true,
        key: 'maker/small',
        label: 'Small One',
        lifecycle: 'RECOMMENDED',
        qualityTier: 'standard',
      },
      {
        category: 'image',
        cost: 12,
        createdAt: '2026-11-01',
        isActive: true,
        key: 'maker/large',
        label: 'Large One',
        lifecycle: 'RECOMMENDED',
        qualityTier: 'high',
      },
      { category: 'image-edit', key: 'new-edit', label: 'New Edit' },
      { capabilities: ['brand-ocr'], category: 'text', key: 'vendor/ocr' },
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
    mocks.textOptions = [{ label: 'Neon', value: 'text/neon' }];
  });

  it('keeps the model picker off until this person turns it on', () => {
    const view = renderCard({});
    const picker = screen.getByRole('switch', { name: 'Choose models myself' });

    expect(picker).not.toBeChecked();
    fireEvent.click(picker);
    expect(onChange).toHaveBeenCalledWith({ isAdvancedMode: true });

    view.unmount();
    renderCard({ isAdvancedMode: true });
    expect(
      screen.getByRole('switch', { name: 'Choose models myself' }),
    ).toBeChecked();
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

  it('saves a result instead of the model behind it', async () => {
    renderCard({});

    await pick('Image', 'HD, now Large One');
    expect(onChange).toHaveBeenCalledWith({ defaultImageModel: 'choice:hd' });
  });

  it('shows the maker logo of a saved model in the control and the list', async () => {
    renderCard({ defaultVoiceModel: 'elevenlabs/eleven_v4' });

    const control = screen.getByRole('combobox', { name: 'Voice' });
    expectModelLogo(control, 'elevenlabs');
    fireEvent.click(control);
    expectModelLogo(
      await screen.findByRole('option', { name: 'Speech' }),
      'elevenlabs',
    );
  });

  it('offers only the writing results whose model this organization uses', () => {
    mocks.textOptions = [
      {
        label: 'Finishing Model',
        value: resolveWritingChoiceModelKey('finished') ?? '',
      },
    ];
    renderCard({});
    fireEvent.click(screen.getByRole('combobox', { name: 'Copywriting' }));

    expect(
      screen.getByRole('option', { name: /^Finished, now/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: /^Draft/ }),
    ).not.toBeInTheDocument();
  });

  it('names a saved result no model serves here, never its stored key', () => {
    renderCard({ defaultVoiceModel: 'choice:hd' });

    expect(screen.getByRole('combobox', { name: 'Voice' })).toHaveTextContent(
      /^HD$/,
    );
  });

  it('keeps exact models only for image edits, which have no results', () => {
    renderCard({});
    fireEvent.click(screen.getByRole('combobox', { name: 'Image edits' }));

    expect(screen.queryByText('Recommended')).not.toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: 'New Edit' }),
    ).toBeInTheDocument();
  });

  it('clears a saved model to follow the brand or organization again', async () => {
    renderCard({ defaultRewritingModel: 'text/neon' });

    await pick('Rewriting and edits', 'Use the brand or organization default');
    expect(onChange).toHaveBeenCalledWith({ defaultRewritingModel: null });
  });

  it('shows a saved image-reading model as unset', () => {
    renderCard({ defaultCopywritingModel: 'vendor/ocr' });

    expect(
      screen.getByRole('combobox', { name: 'Copywriting' }),
    ).not.toHaveTextContent('vendor/ocr');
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
