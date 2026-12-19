import {
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
  QualityTier,
  SpeedTier,
} from '@genfeedai/contracts';
import type { IModel } from '@genfeedai/contracts/interfaces';
import {
  findModelByKey,
  formatModelCostLabel,
  getModelCreditLockReason,
  getModelRowCapabilities,
  getModelSpecCapabilities,
  getQualityTierLevel,
  isModelCreditLocked,
  matchesModelSearch,
  parseModelFamilyAndVariant,
  sortModelOptions,
  toModelChoiceSelection,
  transformModelsToOptions,
} from '@ui/dropdowns/model-selector/model-selector.utils';
import { describe, expect, it } from 'vitest';

function createModel(
  overrides: Partial<IModel> & Pick<IModel, 'key' | 'label'>,
): IModel {
  return {
    category: ModelCategory.IMAGE,
    cost: 1,
    createdAt: '2026-01-01',
    id: overrides.key,
    isActive: true,
    isDefault: false,
    isDeleted: false,
    provider: ModelProvider.REPLICATE,
    updatedAt: '2026-01-01',
    ...overrides,
  } as IModel;
}

describe('parseModelFamilyAndVariant', () => {
  it('parses Nano Banana base variant', () => {
    expect(
      parseModelFamilyAndVariant(
        createModel({
          key: 'google/nano-banana',
          label: 'Nano Banana',
        }),
      ),
    ).toMatchObject({
      familyKey: 'google:nano-banana',
      familyLabel: 'Nano Banana',
      variantLabel: 'Base',
    });
  });

  it('parses Nano Banana Pro suffix variant', () => {
    expect(
      parseModelFamilyAndVariant(
        createModel({
          key: 'google/nano-banana-pro',
          label: 'Nano Banana Pro',
        }),
      ),
    ).toMatchObject({
      familyKey: 'google:nano-banana',
      familyLabel: 'Nano Banana',
      variantLabel: 'Pro',
    });
  });

  it('parses Veo 3 versioned variant', () => {
    expect(
      parseModelFamilyAndVariant(
        createModel({
          key: 'google/veo-3',
          label: 'Veo 3',
        }),
      ),
    ).toMatchObject({
      familyKey: 'google:veo',
      familyLabel: 'Veo',
      variantLabel: '3.0',
    });
  });

  it('parses Veo 3.1 Fast versioned suffix variant', () => {
    expect(
      parseModelFamilyAndVariant(
        createModel({
          key: 'google/veo-3.1-fast',
          label: 'Veo 3.1 (Fast)',
        }),
      ),
    ).toMatchObject({
      familyKey: 'google:veo',
      familyLabel: 'Veo',
      variantLabel: '3.1 Fast',
    });
  });

  it('parses Gemini Flash family and variant', () => {
    expect(
      parseModelFamilyAndVariant(
        createModel({
          key: 'google/gemini-2.5-flash',
          label: 'Gemini 2.5 Flash',
        }),
      ),
    ).toMatchObject({
      familyKey: 'google:gemini',
      familyLabel: 'Gemini',
      variantLabel: '2.5 Flash',
    });
  });

  it('falls back safely for unparseable labels', () => {
    expect(
      parseModelFamilyAndVariant(
        createModel({
          key: 'replicate/custom-model',
          label: 'Custom Model',
        }),
      ),
    ).toMatchObject({
      familyKey: 'replicate:custom-model',
      familyLabel: 'Custom Model',
      variantLabel: 'Base',
    });
  });

  it('nests Genfeed Flux2 compound variants under one family', () => {
    expect(
      parseModelFamilyAndVariant(
        createModel({
          key: 'genfeed-ai/flux2-dev',
          label: 'Flux2 Dev',
        }),
      ),
    ).toMatchObject({
      familyKey: 'genfeed-ai:flux2',
      familyLabel: 'Flux2',
      variantLabel: 'Dev',
    });

    expect(
      parseModelFamilyAndVariant(
        createModel({
          key: 'genfeed-ai/flux2-dev-pulid-upscale',
          label: 'Flux2 Dev Pulid Upscale',
        }),
      ),
    ).toMatchObject({
      familyKey: 'genfeed-ai:flux2',
      familyLabel: 'Flux2',
      variantLabel: 'Dev Pulid Upscale',
    });

    expect(
      parseModelFamilyAndVariant(
        createModel({
          key: 'genfeed-ai/flux2-klein',
          label: 'Flux2 Klein',
        }),
      ),
    ).toMatchObject({
      familyKey: 'genfeed-ai:flux2',
      familyLabel: 'Flux2',
      variantLabel: 'Klein',
    });
  });

  it('nests Z Image Turbo LoRA under the Z Image family', () => {
    expect(
      parseModelFamilyAndVariant(
        createModel({
          key: 'genfeed-ai/z-image-turbo',
          label: 'Z Image Turbo',
        }),
      ),
    ).toMatchObject({
      familyKey: 'genfeed-ai:z-image',
      familyLabel: 'Z Image',
      variantLabel: 'Turbo',
    });

    expect(
      parseModelFamilyAndVariant(
        createModel({
          key: 'genfeed-ai/z-image-turbo-lora',
          label: 'Z Image Turbo Lora',
        }),
      ),
    ).toMatchObject({
      familyKey: 'genfeed-ai:z-image',
      familyLabel: 'Z Image',
      variantLabel: 'Turbo Lora',
    });
  });
});

function createOption(
  overrides: Partial<IModel> & Pick<IModel, 'key' | 'label'>,
  favoriteModelKeys: string[] = [],
  sourceGroupResolver?: (model: IModel) => string | undefined,
) {
  return transformModelsToOptions(
    [createModel(overrides)],
    favoriteModelKeys,
    sourceGroupResolver,
  )[0];
}

describe('legacy marking', () => {
  // #4834 dropped the `isDeprecated` column, which was only ever written as
  // `isLegacy || lifecycle === RETIRED`. The pill must still light up for
  // every shape that column used to cover, and stay off otherwise.
  it.each([
    { lifecycle: ModelLifecycle.LEGACY },
    { lifecycle: ModelLifecycle.RETIRED },
    { isLegacy: true, lifecycle: ModelLifecycle.AVAILABLE },
  ])('marks %j as legacy', (overrides) => {
    expect(
      createOption({ ...overrides, key: 'openai/old', label: 'Old' })
        ?.isDeprecated,
    ).toBe(true);
  });

  it.each([
    { lifecycle: ModelLifecycle.AVAILABLE },
    { lifecycle: ModelLifecycle.RECOMMENDED },
  ])('leaves %j unmarked', (overrides) => {
    expect(
      createOption({ ...overrides, key: 'openai/new', label: 'New' })
        ?.isDeprecated,
    ).toBe(false);
  });

  // A curated legacy row keeps `isLegacy: false` so it stays selectable in the
  // public catalog (#4725); it still earns the pill from its lifecycle alone.
  it('marks a curated legacy row that is not hidden', () => {
    const option = createOption({
      isLegacy: false,
      key: 'openai/gpt-image-1.5',
      label: 'GPT Image 1.5',
      lifecycle: ModelLifecycle.LEGACY,
    });

    expect(option?.isDeprecated).toBe(true);
  });
});

describe('getModelRowCapabilities', () => {
  it('reports audio for speech and for a toggleable audio track', () => {
    expect(
      getModelRowCapabilities(
        createModel({ hasSpeech: true, key: 'google/veo-3', label: 'Veo 3' }),
      ).map((capability) => capability.id),
    ).toEqual(['audio']);

    expect(
      getModelRowCapabilities(
        createModel({
          hasAudioToggle: true,
          key: 'google/veo-3-fast',
          label: 'Veo 3 Fast',
        }),
      ).map((capability) => capability.id),
    ).toEqual(['audio']);
  });

  it('ships an icon for every row capability so no row prints the word', () => {
    const capabilities = getModelRowCapabilities(
      createModel({
        hasSpeech: true,
        key: 'google/veo-3-fast',
        label: 'Veo 3 Fast',
        speedTier: SpeedTier.FAST,
      }),
    );

    expect(capabilities.map((capability) => capability.id)).toEqual([
      'audio',
      'fast',
    ]);
    for (const capability of capabilities) {
      expect(capability.icon).toBeDefined();
    }
  });

  it('stays empty for a silent, non-fast model', () => {
    expect(
      getModelRowCapabilities(
        createModel({ key: 'kwaivgi/kling-v2', label: 'Kling v2' }),
      ),
    ).toEqual([]);
  });
});

describe('getModelSpecCapabilities', () => {
  it('adds the detail the row deliberately drops', () => {
    expect(
      getModelSpecCapabilities(
        createModel({
          hasEndFrame: true,
          hasInterpolation: true,
          hasResolutionOptions: true,
          key: 'kwaivgi/kling-v2',
          label: 'Kling v2',
          maxReferences: 3,
        }),
      ).map((capability) => capability.id),
    ).toEqual(['end-frame', 'interpolation', 'references', 'resolutions']);
  });

  it('pluralizes the reference count', () => {
    expect(
      getModelSpecCapabilities(
        createModel({
          key: 'kwaivgi/kling-v2',
          label: 'Kling v2',
          maxReferences: 1,
        }),
      )[0],
    ).toMatchObject({ label: '1 reference' });
  });
});

describe('matchesModelSearch', () => {
  const option = createOption({
    description: 'Cinematic shots with native audio',
    key: 'google/veo-3-fast',
    label: 'Veo 3 Fast',
  });

  it('matches the family name even though the list is flat', () => {
    expect(matchesModelSearch(option, 'veo')).toBe(true);
  });

  it('matches brand and description text', () => {
    expect(matchesModelSearch(option, 'google')).toBe(true);
    expect(matchesModelSearch(option, 'cinematic')).toBe(true);
    expect(matchesModelSearch(option, 'kling')).toBe(false);
  });
});

describe('sortModelOptions', () => {
  it('keeps siblings adjacent by brand, family, then numeric variant', () => {
    const options = transformModelsToOptions(
      [
        createModel({ key: 'kwaivgi/kling-v2', label: 'Kling v2' }),
        createModel({ key: 'google/veo-3-1', label: 'Veo 3.1' }),
        createModel({ key: 'google/veo-3', label: 'Veo 3' }),
        createModel({ key: 'google/imagen-4', label: 'Imagen 4' }),
      ],
      [],
    );

    expect(
      sortModelOptions(options).map((option) => option.model.label),
    ).toEqual(['Imagen 4', 'Veo 3', 'Veo 3.1', 'Kling v2']);
  });
});

describe('getQualityTierLevel', () => {
  it('maps quality tiers onto a 1–4 bar', () => {
    expect(getQualityTierLevel(QualityTier.BASIC)).toBe(1);
    expect(getQualityTierLevel(QualityTier.STANDARD)).toBe(2);
    expect(getQualityTierLevel(QualityTier.HIGH)).toBe(3);
    expect(getQualityTierLevel(QualityTier.ULTRA)).toBe(4);
    expect(getQualityTierLevel(undefined)).toBe(0);
  });
});

describe('credit lock and cost label helpers', () => {
  it('locks models whose cost exceeds available credits and formats the reason', () => {
    expect(isModelCreditLocked(50, 5)).toBe(true);
    expect(isModelCreditLocked(5, 5)).toBe(false);
    expect(isModelCreditLocked(50, null)).toBe(false);
    expect(getModelCreditLockReason(50, 5)).toBe(
      'Needs 50 credits (you have 5)',
    );
    expect(getModelCreditLockReason(5, 5)).toBeUndefined();
  });

  it('formats free, priced, and unpriced model cost labels', () => {
    expect(formatModelCostLabel({ cost: 0, isFree: true })).toBe('Free');
    expect(formatModelCostLabel({ cost: 17, isFree: false })).toBe(
      '17 credits',
    );
    expect(formatModelCostLabel({ cost: 0, isFree: false })).toBe(
      'Pricing unavailable',
    );
  });
});

describe('findModelByKey', () => {
  const model = createModel({
    aliases: ['google/nano-banana-old'],
    key: 'google/nano-banana',
    label: 'Nano Banana',
  });

  it('finds a model by its key and by a name it used to have', () => {
    expect(findModelByKey([model], 'google/nano-banana')).toBe(model);
    expect(findModelByKey([model], 'google/nano-banana-old')).toBe(model);
  });

  it('finds nothing for Auto or an unknown key', () => {
    expect(findModelByKey([model], '')).toBeUndefined();
    expect(findModelByKey([model], 'google/other')).toBeUndefined();
  });
});

describe('toModelChoiceSelection', () => {
  const recommended = createModel({
    cost: 8,
    key: 'google/nano-banana',
    label: 'Nano Banana',
    lifecycle: ModelLifecycle.RECOMMENDED,
  });

  it('shows the choice, not the model it resolved to', () => {
    expect(
      toModelChoiceSelection({
        choiceId: 'draft',
        modelKey: 'google/nano-banana',
        models: [recommended],
        type: ModelCategory.IMAGE,
      }),
    ).toEqual({ choiceId: 'draft', modelKey: '' });
  });

  it('shows what runs instead when no model can serve the choice', () => {
    expect(
      toModelChoiceSelection({
        choiceId: 'portrait',
        modelKey: 'google/nano-banana',
        models: [recommended],
        type: ModelCategory.IMAGE,
      }),
    ).toEqual({ choiceId: '', modelKey: 'google/nano-banana' });
  });

  it('keeps the choice while the catalog loads', () => {
    expect(
      toModelChoiceSelection({
        choiceId: 'portrait',
        modelKey: '',
        models: [],
        type: ModelCategory.IMAGE,
      }),
    ).toEqual({ choiceId: 'portrait', modelKey: '' });
  });

  it('ignores a choice on a type that has none', () => {
    expect(
      toModelChoiceSelection({
        choiceId: 'draft',
        modelKey: 'fal-ai/lyria3/pro',
        models: [],
        type: ModelCategory.MUSIC,
      }),
    ).toEqual({ choiceId: '', modelKey: 'fal-ai/lyria3/pro' });
  });
});
