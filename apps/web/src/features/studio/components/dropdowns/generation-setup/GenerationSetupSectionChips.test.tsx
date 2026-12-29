import '@testing-library/jest-dom/vitest';
import {
  ModalEnum,
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
  QualityTier,
  RouterPriority,
} from '@genfeedai/contracts';
import type { IModel } from '@genfeedai/contracts/interfaces';
import {
  closeModal,
  isModalOpen,
} from '@genfeedai/helpers/ui/modal/modal.helper';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GenerationSetupSectionChips from '@/features/studio/components/dropdowns/generation-setup/GenerationSetupSectionChips';
import type { GenerationSetupSectionChipsProps } from '@/features/studio/props/generation-setup.props';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const props: GenerationSetupSectionChipsProps = {
  capabilities: {
    hasAspectRatio: true,
    hasBrandEnrichment: false,
    hasDuration: false,
    hasIdentity: false,
    hasInstrumentalToggle: false,
    hasLook: false,
    hasLyrics: false,
    hasModelSelection: true,
    hasOutputs: true,
    hasReferences: false,
    hasSpeech: false,
    hasStyle: false,
  },
  favoriteModelKeys: [],
  lookOptions: {},
  models: [],
  onApplyPreset: vi.fn(),
  onClearPreset: vi.fn(),
  onFavoriteToggle: vi.fn(),
  onResetField: vi.fn(),
  onSavePreset: vi.fn(),
  onSetField: vi.fn(),
  presets: [],
  reasons: {},
  setup: {
    sources: {},
    values: {
      type: 'image',
      aspectRatio: '1:1',
      modelKey: '',
      isPromptEnhanceEnabled: false,
      outputs: 2,
      brandingMode: 'off',
      prioritize: RouterPriority.BALANCED,
    },
  },
};

function createModel(overrides: Partial<IModel>): IModel {
  return {
    category: ModelCategory.IMAGE,
    cost: 4,
    createdAt: '2026-12-01',
    id: 'draft',
    isActive: true,
    isDefault: false,
    isDeleted: false,
    key: 'sample/draft',
    label: 'Sample draft model',
    lifecycle: ModelLifecycle.RECOMMENDED,
    provider: ModelProvider.REPLICATE,
    qualityTier: QualityTier.BASIC,
    updatedAt: '2026-12-01',
    ...overrides,
  };
}

const models = [
  createModel({}),
  createModel({
    cost: 12,
    id: 'hd',
    key: 'sample/hd',
    label: 'Sample HD model',
    qualityTier: QualityTier.HIGH,
  }),
];

// jsdom ships no ResizeObserver; Radix and cmdk measure on mount.
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

describe('GenerationSetupSectionChips', () => {
  it('puts each Advanced section on the row and opens only that section', () => {
    render(<GenerationSetupSectionChips {...props} showPresets />);

    expect(
      screen.getByRole('button', { name: 'Configure Model' }),
    ).toHaveTextContent('Auto');
    const outputChip = screen.getByRole('button', {
      name: 'Configure Output',
    });
    expect(outputChip).toHaveTextContent('x2');
    expect(
      screen.getByRole('button', { name: 'Configure Aspect ratio' }),
    ).toHaveTextContent('1:1');
    expect(screen.queryByRole('button', { name: 'Configure Look' })).toBeNull();

    fireEvent.keyDown(
      screen.getByRole('button', { name: 'Configure Presets' }),
      {
        key: 'Enter',
      },
    );
    expect(
      screen.getByRole('menu', { name: 'Configure Presets' }),
    ).toBeInTheDocument();

    // Opening another chip closes the one that was open.
    fireEvent.keyDown(outputChip, { key: 'Enter' });
    expect(
      screen.queryByRole('menu', { name: 'Configure Presets' }),
    ).toBeNull();
    expect(screen.getByRole('slider', { name: 'Outputs' })).toBeInTheDocument();
  });

  it('opens the aspect ratio options straight from their own chip', () => {
    const onSetField = vi.fn();
    render(<GenerationSetupSectionChips {...props} onSetField={onSetField} />);

    fireEvent.keyDown(
      screen.getByRole('button', { name: 'Configure Aspect ratio' }),
      { key: 'Enter' },
    );
    fireEvent.click(screen.getByRole('menuitemradio', { name: '16:9' }));

    expect(onSetField).toHaveBeenCalledWith('aspectRatio', '16:9');
  });

  it('shows a Duration chip only for a setup that has a duration', () => {
    const { rerender } = render(<GenerationSetupSectionChips {...props} />);
    expect(
      screen.queryByRole('button', { name: 'Configure Duration' }),
    ).toBeNull();

    rerender(
      <GenerationSetupSectionChips
        {...props}
        capabilities={{ ...props.capabilities, hasDuration: true }}
        setup={{
          ...props.setup,
          values: { ...props.setup.values, duration: 5, type: 'video' },
        }}
      />,
    );
    const durationChip = screen.getByRole('button', {
      name: 'Configure Duration',
    });
    expect(durationChip).toHaveTextContent('5s');

    fireEvent.keyDown(durationChip, { key: 'Enter' });
    expect(
      screen.getByRole('slider', { name: 'Duration' }),
    ).toBeInTheDocument();
  });

  it('keeps the labels in the tooltip, and folds the chips into a More setup menu', () => {
    render(<GenerationSetupSectionChips {...props} showPresets />);

    // Width decides what shows (container queries); both ways in are always
    // in the tree, and the chip's label stays in its tooltip.
    const outputChip = screen.getByRole('button', {
      name: 'Configure Output',
    });
    expect(outputChip.getAttribute('title')).toContain('Output');

    fireEvent.keyDown(screen.getByRole('button', { name: 'More setup' }), {
      key: 'Enter',
    });
    expect(screen.getByRole('menuitem', { name: /Model/ })).toBeInTheDocument();
    expect(
      screen.getByRole('menuitem', { name: /Output/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('menuitem', { name: /Presets/ }),
    ).toBeInTheDocument();
  });

  describe('Model dialog', () => {
    const openDialog = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Configure Model' }));

    it('asks for a result and saves the picked one', () => {
      const onSetField = vi.fn();
      render(
        <GenerationSetupSectionChips
          {...props}
          models={models}
          onSetField={onSetField}
        />,
      );
      expect(screen.queryByRole('dialog')).toBeNull();

      openDialog();
      fireEvent.click(screen.getByRole('radio', { name: /^HD/ }));

      expect(onSetField.mock.calls).toEqual([['modelChoice', 'hd']]);
    });

    it('names the picked result on the chip, and Auto clears it', () => {
      const onSetField = vi.fn();
      render(
        <GenerationSetupSectionChips
          {...props}
          models={models}
          onSetField={onSetField}
          setup={{
            ...props.setup,
            values: { ...props.setup.values, modelChoice: 'hd' },
          }}
        />,
      );
      expect(
        screen.getByRole('button', { name: 'Configure Model' }),
      ).toHaveTextContent('HD');

      openDialog();
      fireEvent.click(screen.getByRole('radio', { name: /^Auto/ }));

      expect(onSetField.mock.calls).toEqual([
        ['modelKey', ''],
        ['prioritize', RouterPriority.BALANCED],
      ]);
    });

    it('opens from the More setup menu on a narrow composer', async () => {
      render(<GenerationSetupSectionChips {...props} models={models} />);

      fireEvent.keyDown(screen.getByRole('button', { name: 'More setup' }), {
        key: 'Enter',
      });
      fireEvent.click(screen.getByRole('menuitem', { name: /Model/ }));

      expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });
  });

  describe('Presets menu', () => {
    const systemPresets = [
      {
        aspectRatio: '21:9',
        coverUrl:
          'https://cdn.genfeed.ai/assets/cards/presets/studio-banner.webp',
        id: 'cpresetbuiltinstudiobanner',
        label: 'Banner',
      },
      { id: 'cpresetbuiltinstudioeditretouch', label: 'Retouch' },
    ];
    const savedLook = { id: 'look-1', label: 'Product teaser' };
    const openPresets = () =>
      fireEvent.keyDown(
        screen.getByRole('button', { name: 'Configure Presets' }),
        { key: 'Enter' },
      );

    afterEach(() => closeModal(ModalEnum.PROMPT_GALLERY));

    it('lists the built-in presets with the ratio each sets, and applies one on pick', () => {
      const onApplySystemPreset = vi.fn();
      render(
        <GenerationSetupSectionChips
          {...props}
          onApplySystemPreset={onApplySystemPreset}
          showPresets
          systemPresets={systemPresets}
        />,
      );

      openPresets();
      const banner = screen.getByRole('menuitem', {
        name: 'Apply preset Banner',
      });
      expect(banner).toHaveTextContent('21:9');
      expect(
        screen.getByRole('menuitem', { name: 'Apply preset Retouch' }),
      ).not.toHaveTextContent(':');

      fireEvent.click(banner);
      expect(onApplySystemPreset).toHaveBeenCalledWith(
        'cpresetbuiltinstudiobanner',
      );
      expect(
        screen.queryByRole('menu', { name: 'Configure Presets' }),
      ).toBeNull();
    });

    it('shows the picked preset on the chip', () => {
      render(
        <GenerationSetupSectionChips
          {...props}
          setup={{
            ...props.setup,
            presetId: 'cpresetbuiltinstudiobanner',
          }}
          showPresets
          systemPresets={systemPresets}
        />,
      );

      expect(
        screen.getByRole('button', { name: 'Configure Presets' }),
      ).toHaveTextContent('Banner');
    });

    it('applies and deletes a saved preset, under its own heading', () => {
      const onApplyPreset = vi.fn();
      const onDeletePreset = vi.fn();
      render(
        <GenerationSetupSectionChips
          {...props}
          onApplyPreset={onApplyPreset}
          onDeletePreset={onDeletePreset}
          presets={[savedLook as never]}
          showPresets
          systemPresets={systemPresets}
        />,
      );

      openPresets();
      expect(screen.getByText('Saved')).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', { name: 'Delete preset Product teaser' }),
      );
      expect(onDeletePreset).toHaveBeenCalledWith('look-1');
      expect(onApplyPreset).not.toHaveBeenCalled();

      fireEvent.click(
        screen.getByRole('menuitem', { name: 'Apply preset Product teaser' }),
      );
      expect(onApplyPreset).toHaveBeenCalledWith(savedLook);
    });

    it('opens a seasonal collection separately from everyday presets and applies a look', () => {
      const onApplySystemPreset = vi.fn();
      render(
        <GenerationSetupSectionChips
          {...props}
          showPresets
          systemPresets={systemPresets}
          onApplySystemPreset={onApplySystemPreset}
          seasonalCollections={[
            {
              id: 'christmas',
              label: 'Christmas',
              presets: [{ id: 'seasonal-card', label: 'Christmas card' }],
            },
          ]}
        />,
      );
      openPresets();
      expect(
        screen.queryByRole('menuitem', { name: 'Apply preset Christmas card' }),
      ).toBeNull();
      fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Christmas' }), {
        key: 'ArrowRight',
      });
      fireEvent.click(
        screen.getByRole('menuitem', { name: 'Apply preset Christmas card' }),
      );
      expect(onApplySystemPreset).toHaveBeenCalledWith('seasonal-card');
    });

    it('saves the current setup under a typed name and closes the menu', () => {
      const onSavePreset = vi.fn();
      render(
        <GenerationSetupSectionChips
          {...props}
          onSavePreset={onSavePreset}
          showPresets
          systemPresets={systemPresets}
        />,
      );

      openPresets();
      fireEvent.change(screen.getByPlaceholderText('Save as preset…'), {
        target: { value: '  My banner ' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      expect(onSavePreset).toHaveBeenCalledWith('My banner');
      expect(
        screen.queryByRole('menu', { name: 'Configure Presets' }),
      ).toBeNull();
    });

    it('opens the prompt gallery from the menu header', () => {
      render(
        <GenerationSetupSectionChips
          {...props}
          showPresets
          systemPresets={systemPresets}
        />,
      );

      openPresets();
      expect(isModalOpen(ModalEnum.PROMPT_GALLERY)).toBe(false);
      fireEvent.click(screen.getByRole('button', { name: 'Prompt gallery' }));

      expect(isModalOpen(ModalEnum.PROMPT_GALLERY)).toBe(true);
      expect(
        screen.queryByRole('menu', { name: 'Configure Presets' }),
      ).toBeNull();
    });

    it('offers Unpin preset only while one is pinned', () => {
      const onClearPreset = vi.fn();
      const { rerender } = render(
        <GenerationSetupSectionChips
          {...props}
          onClearPreset={onClearPreset}
          showPresets
          systemPresets={systemPresets}
        />,
      );
      openPresets();
      expect(
        screen.queryByRole('menuitem', { name: 'Unpin preset' }),
      ).toBeNull();
      fireEvent.keyDown(
        screen.getByRole('menu', { name: 'Configure Presets' }),
        {
          key: 'Escape',
        },
      );

      rerender(
        <GenerationSetupSectionChips
          {...props}
          onClearPreset={onClearPreset}
          setup={{ ...props.setup, presetId: 'cpresetbuiltinstudiobanner' }}
          showPresets
          systemPresets={systemPresets}
        />,
      );
      openPresets();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Unpin preset' }));
      expect(onClearPreset).toHaveBeenCalledTimes(1);
    });

    it('offers Reset to defaults in the menu', () => {
      const onResetAll = vi.fn();
      render(
        <GenerationSetupSectionChips
          {...props}
          onResetAll={onResetAll}
          showPresets
        />,
      );

      openPresets();
      fireEvent.click(
        screen.getByRole('menuitem', { name: 'Reset to defaults' }),
      );
      expect(onResetAll).toHaveBeenCalledTimes(1);
    });
  });
});
