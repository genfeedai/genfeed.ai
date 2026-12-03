import { RouterPriority } from '@genfeedai/contracts';
import type { GenerationSetup } from '@genfeedai/contracts/interfaces/studio/generation-setup.interface';
import {
  applyGenerationSetupRecommendation,
  getGenerationSetup,
  setGenerationSetupField,
  useGenerationSetupStore,
} from '@ui/dropdowns/generation-setup/generation-setup.store';
import { describe, expect, it, vi } from 'vitest';
import { buildLookPickChips } from '@/features/studio/playground/utils/build-look-pick-chips';

function setupWith(
  values: Partial<GenerationSetup['values']>,
): GenerationSetup {
  return {
    sources: {},
    values: {
      aspectRatio: '1:1',
      brandingMode: 'off',
      isPromptEnhanceEnabled: false,
      modelKey: '',
      outputs: 1,
      prioritize: RouterPriority.BALANCED,
      type: 'video',
      ...values,
    },
  };
}

const lookOptions = {
  camera: [{ key: 'low-angle', label: 'Low Angle' }],
  cameraMovement: [{ key: 'truck', label: 'Truck' }],
  mood: [{ key: 'dreamy', label: 'Dreamy' }],
  style: [{ key: 'surrealism', label: 'Surrealism' }],
};

describe('buildLookPickChips', () => {
  it('lists the picked style, camera and camera move in that order', () => {
    const group = buildLookPickChips({
      lookOptions,
      onSetField: vi.fn(),
      removeLabel: (label) => `Remove ${label}`,
      setup: setupWith({
        camera: 'low-angle',
        cameraMovement: 'truck',
        mood: 'dreamy',
        style: 'surrealism',
      }),
    });

    expect(group.items.map((item) => item.label)).toEqual([
      'Surrealism',
      'Low Angle',
      'Truck',
    ]);
    expect(group.items.map((item) => item.removeLabel)).toEqual([
      'Remove Surrealism',
      'Remove Low Angle',
      'Remove Truck',
    ]);
  });

  it('shows nothing for a pick that is unset or no longer offered', () => {
    const group = buildLookPickChips({
      lookOptions,
      onSetField: vi.fn(),
      removeLabel: (label) => `Remove ${label}`,
      setup: setupWith({ camera: 'retired-key' }),
    });

    expect(group.items).toEqual([]);
  });

  it('clears a removed pick and preserves the other picks across recommendations', () => {
    useGenerationSetupStore.setState({ reasonsByScope: {}, setupByScope: {} });
    const scope = 'studio:video';
    const defaults = setupWith({}).values;
    setGenerationSetupField(scope, 'camera', 'low-angle', defaults);
    setGenerationSetupField(scope, 'style', 'surrealism', defaults);
    const group = buildLookPickChips({
      lookOptions,
      onSetField: (key, value) =>
        setGenerationSetupField(scope, key, value, defaults),
      removeLabel: (label) => `Remove ${label}`,
      setup: getGenerationSetup(scope, defaults),
    });

    group.items.find((item) => item.id === 'look-pick-camera')?.onRemove?.();

    expect(getGenerationSetup(scope, defaults).values).toMatchObject({
      camera: '',
      style: 'surrealism',
    });
    applyGenerationSetupRecommendation(
      scope,
      {
        reasons: {},
        values: { camera: 'low-angle' },
      },
      defaults,
    );
    expect(getGenerationSetup(scope, defaults).values.camera).toBe('');
  });
});
