import '@testing-library/jest-dom/vitest';
import { ModelCategory, RouterPriority } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';
import type {
  GenerationSetup,
  GenerationSetupValues,
} from '@genfeedai/contracts/interfaces/studio/generation-setup.interface';
import type { StudioPlaygroundCapabilities } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import GenerationSetupOutputMenu from '@/features/studio/components/dropdowns/generation-setup/GenerationSetupOutputMenu';
import { resolveGenerationSetupOutputFields } from '@/features/studio/components/dropdowns/generation-setup/generation-setup.output-fields';
import type { GenerationSetupOutputSection } from '@/features/studio/props/generation-setup.props';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const MUSIC_CAPABILITIES: StudioPlaygroundCapabilities = {
  hasAspectRatio: false,
  hasBrandEnrichment: false,
  hasDuration: true,
  hasIdentity: false,
  hasInstrumentalToggle: true,
  hasLook: false,
  hasLyrics: true,
  hasModelSelection: true,
  hasOutputs: true,
  hasReferences: false,
  hasSpeech: false,
  hasStyle: true,
};

function buildSetup(
  values: Partial<GenerationSetupValues> = {},
  sources: GenerationSetup['sources'] = {},
): GenerationSetup {
  return {
    sources,
    values: {
      aspectRatio: '1:1',
      brandingMode: 'off',
      duration: 30,
      instrumental: false,
      isPromptEnhanceEnabled: true,
      lyrics: '',
      modelKey: MODEL_KEYS.FAL_ELEVENLABS_MUSIC,
      outputs: 1,
      prioritize: RouterPriority.BALANCED,
      style: '',
      type: 'music',
      ...values,
    },
  };
}

function renderMenu(
  overrides: {
    capabilities?: Partial<StudioPlaygroundCapabilities>;
    section?: GenerationSetupOutputSection;
    setup?: GenerationSetup;
  } = {},
) {
  const onSetField = vi.fn();
  const onResetField = vi.fn();
  render(
    <DropdownMenu modal={false} open>
      <DropdownMenuTrigger>open</DropdownMenuTrigger>
      <DropdownMenuContent>
        <GenerationSetupOutputMenu
          capabilities={{ ...MUSIC_CAPABILITIES, ...overrides.capabilities }}
          onResetField={onResetField}
          onSetField={onSetField}
          section={overrides.section ?? 'rest'}
          setup={overrides.setup ?? buildSetup()}
        />
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  return { onResetField, onSetField };
}

/** The labelled tiles of a ratio grid. */
function optionLabels(group: string): string[] {
  return Array.from(
    screen
      .getByRole('group', { name: group })
      .querySelectorAll('[role=menuitemradio]'),
  ).map((item) => item.textContent?.trim() ?? '');
}

/** The value labels under a step slider's stops, in order. */
function stepLabels(group: string): string[] {
  return Array.from(
    screen.getByRole('group', { name: group }).querySelectorAll('[data-step]'),
  ).map((step) => step.textContent?.trim() ?? '');
}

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

describe('GenerationSetupOutputMenu — aspect ratio', () => {
  it('says a source-sized video model follows its image, not the picked ratio', () => {
    renderMenu({
      capabilities: { hasAspectRatio: true },
      section: 'aspectRatio',
      setup: buildSetup({
        aspectRatio: '9:16',
        modelKey: MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3_FAST,
        type: 'video',
      }),
    });

    expect(screen.getByRole('note')).toHaveTextContent(
      'sizes the video from your source image',
    );
  });

  it('shows no note for a model that honors the picked ratio', () => {
    renderMenu({
      capabilities: { hasAspectRatio: true },
      section: 'aspectRatio',
      setup: buildSetup({ aspectRatio: '9:16', type: 'image' }),
    });

    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });
});

describe('GenerationSetupOutputMenu — music controls', () => {
  it('renders Style, Instrumental, and Lyrics for a music-capable setup', () => {
    renderMenu();

    expect(screen.getByLabelText('Style')).toBeInTheDocument();
    expect(screen.getByLabelText('Instrumental')).toBeInTheDocument();
    expect(screen.getByLabelText('Lyrics')).toBeInTheDocument();
  });

  it('hides Style, Instrumental, and Lyrics when the type capabilities disable them', () => {
    renderMenu({
      capabilities: {
        hasInstrumentalToggle: false,
        hasLyrics: false,
        hasStyle: false,
      },
    });

    expect(screen.queryByLabelText('Style')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Instrumental')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Lyrics')).not.toBeInTheDocument();
  });

  it('disables the Lyrics field once Instrumental is on', () => {
    renderMenu({ setup: buildSetup({ instrumental: true }) });

    expect(screen.getByLabelText('Lyrics')).toBeDisabled();
  });

  it("offers only the selected model's own duration grid (Eleven Music: 10-90s)", () => {
    renderMenu({
      section: 'duration',
      setup: buildSetup({ modelKey: MODEL_KEYS.FAL_ELEVENLABS_MUSIC }),
    });

    expect(stepLabels('Duration')).toEqual([
      '10s',
      '15s',
      '20s',
      '30s',
      '45s',
      '60s',
      '90s',
    ]);
  });

  it("narrows to MusicGen's own 5-30s grid instead of the cross-provider superset", () => {
    renderMenu({
      section: 'duration',
      setup: buildSetup({ modelKey: MODEL_KEYS.REPLICATE_META_MUSICGEN }),
    });

    expect(stepLabels('Duration')).toEqual(['5s', '10s', '15s', '30s']);
  });

  it('moves duration along the steps with the keyboard, one stop at a time', () => {
    const { onSetField } = renderMenu({
      section: 'duration',
      setup: buildSetup({
        duration: 10,
        modelKey: MODEL_KEYS.REPLICATE_META_MUSICGEN,
      }),
    });

    const slider = screen.getByRole('slider', { name: 'Duration' });
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(onSetField).toHaveBeenCalledWith('duration', 15);
  });

  it('hides the Duration chip for a model with no duration parameter (Lyria 3 Pro)', () => {
    const fields = resolveGenerationSetupOutputFields({
      capabilities: MUSIC_CAPABILITIES,
      setup: buildSetup({ modelKey: MODEL_KEYS.FAL_LYRIA3_PRO }),
    });

    expect(fields.showDuration).toBe(false);
  });

  it('offers the ratios on the selected model row, without provider modes', () => {
    const fields = resolveGenerationSetupOutputFields({
      capabilities: { ...MUSIC_CAPABILITIES, hasAspectRatio: true },
      models: [
        {
          aspectRatios: ['match_input_image', '21:9', '16:9', '9:16'],
          key: 'acme/new-image',
        } as IModel,
      ],
      setup: buildSetup({ modelKey: 'acme/new-image', type: 'image' }),
    });

    expect(fields.ratios).toEqual(['21:9', '16:9', '9:16']);
  });

  it('shows no Duration chip for an image setup', () => {
    const fields = resolveGenerationSetupOutputFields({
      capabilities: { ...MUSIC_CAPABILITIES, hasDuration: false },
      setup: buildSetup({ type: 'image' }),
    });

    expect(fields.showDuration).toBe(false);
  });

  it('does not rewrite the duration on render', () => {
    const { onSetField } = renderMenu({
      setup: buildSetup({
        duration: 90,
        modelKey: MODEL_KEYS.REPLICATE_META_MUSICGEN,
      }),
    });

    expect(onSetField).not.toHaveBeenCalled();
  });

  it('sets outputs from a step slider with no nested list', () => {
    const { onSetField } = renderMenu();

    expect(stepLabels('Outputs')).toEqual(['x1', 'x2', 'x3', 'x4']);
    expect(screen.queryByRole('menuitem', { name: /Outputs/ })).toBeNull();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Outputs' }), {
      key: 'ArrowRight',
    });
    expect(onSetField).toHaveBeenCalledWith('outputs', 2);
  });

  it('keeps typing in Style out of the menu typeahead', () => {
    const { onSetField } = renderMenu();
    const style = screen.getByLabelText('Style');

    fireEvent.change(style, { target: { value: 'lofi' } });
    expect(onSetField).toHaveBeenCalledWith('style', 'lofi');
  });
});

describe('GenerationSetupOutputMenu — aspect ratio', () => {
  const imageCapabilities = { hasAspectRatio: true, hasDuration: false };

  it('offers Auto first, with a drawn frame for each ratio', () => {
    renderMenu({
      capabilities: imageCapabilities,
      section: 'aspectRatio',
      setup: buildSetup({ type: 'image' }),
    });

    const labels = optionLabels('Aspect ratio');
    expect(labels[0]).toBe('Auto');
    expect(labels).toContain('16:9');
    expect(
      screen
        .getByRole('group', { name: 'Aspect ratio' })
        .querySelectorAll('[role=menuitemradio] [aria-hidden] > span').length,
    ).toBe(labels.length);
  });

  it('hands Auto back to the agent when the model has no auto value', () => {
    const { onResetField, onSetField } = renderMenu({
      capabilities: imageCapabilities,
      section: 'aspectRatio',
      setup: buildSetup({ type: 'image' }, { aspectRatio: 'user' }),
    });

    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Auto' }));
    expect(onResetField).toHaveBeenCalledWith('aspectRatio');
    expect(onSetField).not.toHaveBeenCalled();
  });

  it('checks the ratio the chip shows, not Auto, when the agent owns it', () => {
    renderMenu({
      capabilities: imageCapabilities,
      section: 'aspectRatio',
      setup: buildSetup({ aspectRatio: '1:1', type: 'image' }),
    });

    const checkedLabels = screen
      .getAllByRole('menuitemradio', { checked: true })
      .map((item) => item.textContent);
    expect(checkedLabels).toEqual(['1:1']);
  });

  it('sets a concrete ratio', () => {
    const { onSetField } = renderMenu({
      capabilities: imageCapabilities,
      section: 'aspectRatio',
      setup: buildSetup({ type: 'image' }),
    });

    fireEvent.click(screen.getByRole('menuitemradio', { name: '16:9' }));
    expect(onSetField).toHaveBeenCalledWith('aspectRatio', '16:9');
  });
});

describe('sanity: music capability models used above', () => {
  it('are music models (guards against silent catalog drift)', async () => {
    const { MODEL_OUTPUT_CAPABILITIES } = await import(
      '@genfeedai/contracts/constants'
    );
    for (const key of [
      MODEL_KEYS.REPLICATE_META_MUSICGEN,
      MODEL_KEYS.FAL_ELEVENLABS_MUSIC,
      MODEL_KEYS.FAL_LYRIA3_PRO,
    ]) {
      expect(MODEL_OUTPUT_CAPABILITIES[key]?.category).toBe(
        ModelCategory.MUSIC,
      );
    }
  });
});
