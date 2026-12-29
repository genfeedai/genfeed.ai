import type { StudioPlaygroundCapabilities } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import { act, renderHook } from '@testing-library/react';
import {
  setGenerationSetupField,
  useGenerationSetupStore,
} from '@ui/dropdowns/generation-setup/generation-setup.store';
import { AUTO_MODEL_OPTION_VALUE } from '@ui/dropdowns/model-selector/model-selector.constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStudioComposerSetup } from '@/features/studio/playground/hooks/useStudioComposerSetup';
import { getDefaultGenerationSetupValues } from '@/features/studio/playground/utils/studio-generation-setup-bridge';

const looks = vi.hoisted(() => ({
  saved: [] as { label: string; modelKey: string }[],
}));

vi.mock('@/features/studio/playground/hooks/useStudioLooks', () => ({
  presetToGenerationSetupValues: vi.fn(),
  useStudioLooks: () => ({
    deleteLook: vi.fn(),
    isLoading: false,
    looks: [],
    saveLook: async (label: string, values: { modelKey: string }) => {
      looks.saved.push({ label, modelKey: values.modelKey });
      return true;
    },
  }),
}));

vi.mock(
  '@/features/studio/playground/hooks/useStudioGenerationSetupLookOptions',
  () => ({ useStudioGenerationSetupLookOptions: () => ({}) }),
);

const SCOPE = 'studio:image';

function savePresetWith(modelKey: string) {
  const { result } = renderHook(() =>
    useStudioComposerSetup({
      capabilities: {} as StudioPlaygroundCapabilities,
      inputControls: undefined,
      modelKey,
      models: [],
      prompt: '',
      resolution: '1k',
      type: 'image',
    }),
  );
  act(() => result.current.handleSavePreset('My preset'));
  return looks.saved;
}

describe('useStudioComposerSetup saving a preset', () => {
  beforeEach(() => {
    looks.saved = [];
    useGenerationSetupStore.setState(
      useGenerationSetupStore.getInitialState(),
      true,
    );
  });

  it('keeps the model a picked result runs on', () => {
    setGenerationSetupField(
      SCOPE,
      'modelChoice',
      'hd',
      getDefaultGenerationSetupValues('image'),
    );

    expect(savePresetWith('google/nano-banana-3')).toEqual([
      { label: 'My preset', modelKey: 'google/nano-banana-3' },
    ]);
  });

  it('saves no model while a picked result has none to run on', () => {
    setGenerationSetupField(
      SCOPE,
      'modelChoice',
      'hd',
      getDefaultGenerationSetupValues('image'),
    );

    expect(savePresetWith(AUTO_MODEL_OPTION_VALUE)).toEqual([
      { label: 'My preset', modelKey: '' },
    ]);
  });

  it('does not save a default model the person never picked', () => {
    expect(savePresetWith('google/nano-banana-3')).toEqual([
      { label: 'My preset', modelKey: '' },
    ]);
  });
});
