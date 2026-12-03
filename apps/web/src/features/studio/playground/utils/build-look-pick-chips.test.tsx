import { RouterPriority } from '@genfeedai/contracts';
import type { GenerationSetup } from '@genfeedai/contracts/interfaces/studio/generation-setup.interface';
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
      onReset: vi.fn(),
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
      onReset: vi.fn(),
      removeLabel: (label) => `Remove ${label}`,
      setup: setupWith({ camera: 'retired-key' }),
    });

    expect(group.items).toEqual([]);
  });

  it('hands the field back when a chip is removed', () => {
    const onReset = vi.fn();
    const group = buildLookPickChips({
      lookOptions,
      onReset,
      removeLabel: (label) => `Remove ${label}`,
      setup: setupWith({ camera: 'low-angle' }),
    });

    group.items[0]?.onRemove?.();

    expect(onReset).toHaveBeenCalledWith('camera');
  });
});
