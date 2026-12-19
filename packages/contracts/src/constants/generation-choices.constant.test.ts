import { describe, expect, it } from 'vitest';

import { ModelLifecycle, QualityTier } from '..';
import {
  type GenerationChoiceModel,
  type GenerationChoiceType,
  resolveGenerationChoice,
  resolveGenerationChoices,
} from './generation-choices.constant';

const NO_INPUT = { hasImageInput: false };

function model(
  key: string,
  overrides: Partial<GenerationChoiceModel> = {},
): GenerationChoiceModel {
  return {
    cost: 10,
    createdAt: '2026-10-01T08:00:00.000Z',
    isActive: true,
    isDefault: false,
    key,
    lifecycle: ModelLifecycle.RECOMMENDED,
    qualityTier: QualityTier.HIGH,
    ...overrides,
  };
}

const CATALOG: Record<GenerationChoiceType, GenerationChoiceModel[]> = {
  image: [
    model('test/quick', { cost: 4, qualityTier: QualityTier.STANDARD }),
    model('test/sharp', { cost: 12, isDefault: true }),
    model('test/packshot', { cost: 18, recommendedFor: ['product'] }),
    model('test/face', { cost: 30, recommendedFor: ['portrait'] }),
  ],
  video: [
    model('test/quick-clip', { cost: 35, qualityTier: QualityTier.STANDARD }),
    model('test/sharp-clip', { cost: 217, isDefault: true }),
    model('test/film', {
      cost: 400,
      qualityTier: QualityTier.ULTRA,
      recommendedFor: ['cinematic'],
    }),
  ],
};

function keysByChoice(
  type: GenerationChoiceType,
  models: GenerationChoiceModel[],
  inputs = NO_INPUT,
) {
  return Object.fromEntries(
    resolveGenerationChoices(type, models, inputs).map((choice) => [
      choice.id,
      choice.model.key,
    ]),
  );
}

describe('resolveGenerationChoices', () => {
  it('gives every choice its own recommended model', () => {
    expect(keysByChoice('image', CATALOG.image)).toEqual({
      draft: 'test/quick',
      hd: 'test/sharp',
      portrait: 'test/face',
      product: 'test/packshot',
    });
    expect(keysByChoice('video', CATALOG.video)).toEqual({
      cinematic: 'test/film',
      draft: 'test/quick-clip',
      hd: 'test/sharp-clip',
    });
  });

  it.each(['image', 'video'] as const)(
    'moves %s HD to a newer model the day it is recommended',
    (type) => {
      const newer = model('test/next', {
        cost: 60,
        createdAt: '2026-12-01T08:00:00.000Z',
      });

      expect(
        resolveGenerationChoice(
          type,
          'hd',
          [...CATALOG[type], { ...newer, lifecycle: ModelLifecycle.AVAILABLE }],
          NO_INPUT,
        )?.key,
      ).not.toBe('test/next');
      expect(
        resolveGenerationChoice(type, 'hd', [...CATALOG[type], newer], NO_INPUT)
          ?.key,
      ).toBe('test/next');
    },
  );

  it('keeps the default when a batch of models arrives the same day', () => {
    const batch = [
      model('test/later-row', { createdAt: '2026-10-01T09:00:00.000Z' }),
      ...CATALOG.image,
    ];

    expect(keysByChoice('image', batch).hd).toBe('test/sharp');
  });

  it('never runs HD on the draft model', () => {
    expect(keysByChoice('image', [model('test/only')])).toEqual({
      draft: 'test/only',
    });
  });

  it('keeps Product and Portrait on different models when it can', () => {
    const allRounder = model('test/all-rounder', {
      cost: 30,
      createdAt: '2026-12-01T08:00:00.000Z',
      qualityTier: QualityTier.ULTRA,
      recommendedFor: ['portrait', 'product'],
    });
    const models = [
      ...CATALOG.image.filter((entry) => entry.key !== 'test/face'),
      allRounder,
    ];

    expect(keysByChoice('image', models)).toMatchObject({
      portrait: 'test/all-rounder',
      product: 'test/packshot',
    });
  });

  it('leaves out a choice no recommended model can serve', () => {
    const withoutFilm = CATALOG.video.map((entry) =>
      entry.key === 'test/film'
        ? { ...entry, lifecycle: ModelLifecycle.AVAILABLE }
        : entry,
    );

    expect(keysByChoice('video', withoutFilm)).not.toHaveProperty('cinematic');
  });

  it.each([
    ['inactive', { isActive: false }],
    ['trained on one brand', { trainingId: 'training-1' }],
    ['unpriced', { cost: 0 }],
    ['not approved yet', { isDiscovered: true, reviewStatus: 'pending' }],
  ] as const)('skips a model that is %s', (_label, overrides) => {
    expect(
      resolveGenerationChoices(
        'image',
        [model('test/blocked', overrides)],
        NO_INPUT,
      ),
    ).toEqual([]);
  });

  it('offers a model that needs a picture only once there is one', () => {
    const editor = model('test/editor', {
      cost: 2,
      isReferencesMandatory: true,
    });
    const models = [...CATALOG.image, editor];

    expect(keysByChoice('image', models).draft).toBe('test/quick');
    expect(keysByChoice('image', models, { hasImageInput: true }).draft).toBe(
      'test/editor',
    );
  });
});

describe('resolveGenerationChoice', () => {
  it('resolves nothing for an empty or unknown choice', () => {
    expect(
      resolveGenerationChoice('image', '', CATALOG.image, NO_INPUT),
    ).toBeUndefined();
    expect(
      resolveGenerationChoice('image', 'cinematic', CATALOG.image, NO_INPUT),
    ).toBeUndefined();
  });
});
