import { describe, expect, it } from 'vitest';

import { ModelLifecycle, QualityTier } from '..';
import { LLM_DEFAULTS } from './agent-chat-models.constant';
import {
  type GenerationChoiceModel,
  isModelChoiceSelection,
  isSavedChoice,
  type ModelChoiceType,
  readModelChoices,
  readSavedChoice,
  resolveGenerationChoice,
  resolveGenerationChoices,
  resolveWritingChoiceModelKey,
  toSavedChoice,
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

const CATALOG: Record<ModelChoiceType, GenerationChoiceModel[]> = {
  avatar: [
    model('test/talker', { cost: 65 }),
    model('test/fast-talker', { cost: 85, isDefault: true }),
    model('test/studio-talker', { cost: 170, qualityTier: QualityTier.ULTRA }),
  ],
  conversation: [
    model('test/fast-mind', {
      cost: 1,
      isDefault: true,
      qualityTier: QualityTier.BASIC,
      recommendedFor: ['agent-chat'],
    }),
    model('test/deep-mind', { cost: 8, recommendedFor: ['agent-chat'] }),
  ],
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
  voice: [
    model('test/quick-voice', { cost: 14, qualityTier: QualityTier.STANDARD }),
    model('test/rich-voice', {
      cost: 27,
      isDefault: true,
      qualityTier: QualityTier.ULTRA,
    }),
  ],
};

function keysByChoice(
  type: ModelChoiceType,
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
    expect(keysByChoice('avatar', CATALOG.avatar)).toEqual({
      draft: 'test/talker',
      hd: 'test/fast-talker',
    });
    expect(keysByChoice('voice', CATALOG.voice)).toEqual({
      draft: 'test/quick-voice',
      hd: 'test/rich-voice',
    });
    expect(keysByChoice('conversation', CATALOG.conversation)).toEqual({
      deep: 'test/deep-mind',
      quick: 'test/fast-mind',
    });
  });

  it('never runs a conversation on a text model the agent cannot use', () => {
    const writer = model('test/writer', {
      cost: 0.5,
      createdAt: '2026-12-01T08:00:00.000Z',
    });

    expect(
      keysByChoice('conversation', [...CATALOG.conversation, writer]),
    ).toEqual(keysByChoice('conversation', CATALOG.conversation));
  });

  it.each([
    ['image', 'hd'],
    ['video', 'hd'],
    ['avatar', 'hd'],
    ['voice', 'hd'],
    ['conversation', 'deep'],
  ] as const)(
    'moves %s %s to a newer model the day it is recommended',
    (type, choiceId) => {
      const newer = model('test/next', {
        cost: 600,
        createdAt: '2026-12-01T08:00:00.000Z',
        recommendedFor: ['agent-chat'],
      });

      expect(
        resolveGenerationChoice(
          type,
          choiceId,
          [...CATALOG[type], { ...newer, lifecycle: ModelLifecycle.AVAILABLE }],
          NO_INPUT,
        )?.key,
      ).not.toBe('test/next');
      expect(
        resolveGenerationChoice(
          type,
          choiceId,
          [...CATALOG[type], newer],
          NO_INPUT,
        )?.key,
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

describe('resolveWritingChoiceModelKey', () => {
  it('follows the models the writing roles run today', () => {
    expect(resolveWritingChoiceModelKey('finished')).toBe(
      LLM_DEFAULTS.contentWriting,
    );
    expect(resolveWritingChoiceModelKey('draft')).toBe(
      LLM_DEFAULTS.productTextFallback,
    );
    expect(resolveWritingChoiceModelKey('hd')).toBeUndefined();
  });
});

describe('a result saved as a default', () => {
  it('reads back as the same result', () => {
    expect(readSavedChoice('image', toSavedChoice('portrait'))).toBe(
      'portrait',
    );
  });

  it('is never mistaken for a model, even when the result is unknown', () => {
    expect(isSavedChoice(toSavedChoice('hd'))).toBe(true);
    expect(isSavedChoice('choice:gone')).toBe(true);
    expect(readSavedChoice('image', 'choice:gone')).toBeUndefined();
    expect(readSavedChoice('video', 'choice:portrait')).toBeUndefined();
  });

  it('leaves an exact model, and nothing, alone', () => {
    for (const value of ['google/nano-banana', 'hd', '', null, undefined]) {
      expect(isSavedChoice(value)).toBe(false);
      expect(readSavedChoice('image', value)).toBeUndefined();
    }
  });
});

describe('readModelChoices', () => {
  it('keeps a choice or an exact model for each type', () => {
    const stored = {
      conversation: { choiceId: '', modelKey: 'test/deep-mind' },
      image: { choiceId: 'hd', modelKey: '' },
    };

    expect(readModelChoices(stored)).toEqual(stored);
  });

  it('drops what no longer means anything', () => {
    expect(
      readModelChoices({
        image: { choiceId: 'cinematic', modelKey: '' },
        music: { choiceId: 'hd', modelKey: '' },
        video: { choiceId: 'hd', modelKey: 'test/film' },
        voice: 'hd',
      }),
    ).toEqual({});
    expect(readModelChoices(undefined)).toEqual({});
  });

  it('never accepts Auto, a choice with a model, or an endless key', () => {
    expect(
      isModelChoiceSelection('image', { choiceId: '', modelKey: ' ' }),
    ).toBe(false);
    expect(
      isModelChoiceSelection('image', { choiceId: 'hd', modelKey: 'a/b' }),
    ).toBe(false);
    expect(
      isModelChoiceSelection('image', {
        choiceId: '',
        modelKey: 'a'.repeat(201),
      }),
    ).toBe(false);
  });
});
