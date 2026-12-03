import { describe, expect, it } from 'vitest';
import { groupCameraOptions } from '@/features/studio/playground/utils/group-camera-options';

const labels = { angle: 'Angle', lens: 'Lens and look', shotSize: 'Shot size' };

function option(key: string) {
  return { key, label: key };
}

describe('groupCameraOptions', () => {
  it('puts angles, then shot sizes, then everything else, each in its own order', () => {
    const grouped = groupCameraOptions(
      [
        option('close-up'),
        option('macro'),
        option('low-angle'),
        option('medium-shot'),
        option('eye-level'),
        option('establishing'),
      ],
      labels,
    );

    expect(grouped.map(({ group, key }) => [group, key])).toEqual([
      ['Angle', 'eye-level'],
      ['Angle', 'low-angle'],
      ['Shot size', 'establishing'],
      ['Shot size', 'medium-shot'],
      ['Shot size', 'close-up'],
      ['Lens and look', 'macro'],
    ]);
  });

  it('keeps an organization camera in the last section, in catalog order', () => {
    const grouped = groupCameraOptions(
      [option('studio-hero'), option('pov'), option('crane-top')],
      labels,
    );

    expect(grouped.map(({ group, key }) => [group, key])).toEqual([
      ['Angle', 'pov'],
      ['Lens and look', 'studio-hero'],
      ['Lens and look', 'crane-top'],
    ]);
  });

  it('keeps every other field of the option', () => {
    const [first] = groupCameraOptions(
      [
        {
          description: 'Neutral',
          isPlatformDefault: true,
          key: 'eye-level',
          label: 'Eye Level',
        },
      ],
      labels,
    );

    expect(first).toEqual({
      description: 'Neutral',
      group: 'Angle',
      isPlatformDefault: true,
      key: 'eye-level',
      label: 'Eye Level',
    });
  });
});
