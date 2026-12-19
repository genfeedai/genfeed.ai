import {
  ModelCategory,
  ModelLifecycle,
  QualityTier,
} from '@genfeedai/contracts';
import type { IModel } from '@genfeedai/contracts/interfaces';
import type { StudioPlaygroundType } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import { AUTO_MODEL_OPTION_VALUE } from '@ui/dropdowns/model-selector/model-selector.constants';
import { describe, expect, it } from 'vitest';
import { getDefaultStudioPlaygroundSettings } from '@/features/studio/playground/utils/studio-playground-settings';
import { resolveStudioSavedModel } from '@/features/studio/playground/utils/studio-saved-model';
import type { StudioSavedModelParams } from '@/features/studio/props/studio-saved-model.props';

const brand = {
  defaultImageEditModel: 'brand/edit',
  defaultImageModel: 'brand/image',
  defaultImageToVideoModel: 'brand/animate',
  defaultMusicModel: 'brand/music',
  defaultVideoModel: 'brand/video',
  defaultVoiceModel: 'brand/voice',
};
const models = [...Object.values(brand), 'org/image', 'user/pick'].map(
  (key) => ({ key }) as IModel,
);

function resolve(
  type: StudioPlaygroundType,
  {
    modelKey = AUTO_MODEL_OPTION_VALUE,
    ...params
  }: Partial<StudioSavedModelParams> & { modelKey?: string } = {},
) {
  return resolveStudioSavedModel({
    brand,
    hasImageInput: false,
    isAdvancedMode: true,
    isModelCatalogReady: true,
    models,
    organization: null,
    personal: null,
    settings: { ...getDefaultStudioPlaygroundSettings(type), modelKey },
    sources: {},
    type,
    ...params,
  });
}

describe('resolveStudioSavedModel', () => {
  it.each([
    ['image', false, 'brand/image'],
    ['image-edit', true, 'brand/edit'],
    ['video', false, 'brand/video'],
    ['video', true, 'brand/animate'],
    ['music', false, 'brand/music'],
    ['voice', false, 'brand/voice'],
  ] as const)(
    'runs the saved %s default (image input: %s)',
    (type, hasImageInput, expected) => {
      const { appliedModel, settings } = resolve(type, { hasImageInput });
      expect(settings.modelKey).toBe(expected);
      expect(appliedModel).toEqual({ modelKey: expected, source: 'brand' });
    },
  );

  it('replaces the built-in editor, which nobody picked', () => {
    const builtIn = getDefaultStudioPlaygroundSettings('image-edit').modelKey;
    expect(builtIn).not.toBe(AUTO_MODEL_OPTION_VALUE);
    expect(resolve('image-edit', { modelKey: builtIn }).settings.modelKey).toBe(
      'brand/edit',
    );
  });

  it('falls through to the organization, then leaves the settings alone', () => {
    expect(
      resolve('image', {
        brand: null,
        organization: { defaultImageModel: 'org/image' },
      }).appliedModel,
    ).toEqual({ modelKey: 'org/image', source: 'organization' });

    const unset = resolve('image', { brand: null });
    expect(unset.appliedModel).toBeUndefined();
    expect(unset.settings.modelKey).toBe(AUTO_MODEL_OPTION_VALUE);
  });

  it("starts on the member's own default ahead of the brand's", () => {
    expect(
      resolve('image', { personal: { defaultImageModel: 'user/pick' } })
        .appliedModel,
    ).toEqual({ modelKey: 'user/pick', source: 'personal' });
  });

  it('keeps a model the user or a preset picked', () => {
    for (const source of ['user', 'preset'] as const) {
      const { appliedModel, settings } = resolve('image', {
        modelKey: 'user/pick',
        sources: { modelKey: source },
      });
      expect(settings.modelKey).toBe('user/pick');
      expect(appliedModel).toBeUndefined();
    }
  });

  it('honours a picked Auto only where the choice is visible', () => {
    const pickedAuto = { sources: { modelKey: 'user' } } as const;
    expect(resolve('image', pickedAuto).settings.modelKey).toBe(
      AUTO_MODEL_OPTION_VALUE,
    );
    expect(
      resolve('image', { ...pickedAuto, isAdvancedMode: false }).settings
        .modelKey,
    ).toBe('brand/image');
  });

  it.each([{ brandLayerHeadline: 'Back to work' }, { brandLayerLogo: true }])(
    'runs %o only where its control is visible',
    (layer) => {
      const settings = {
        ...getDefaultStudioPlaygroundSettings('image'),
        ...layer,
      };
      expect(resolve('image', { settings }).settings).toMatchObject(layer);
      expect(
        resolve('image', { isAdvancedMode: false, settings }).settings,
      ).toMatchObject({ brandLayerHeadline: '', brandLayerLogo: false });
    },
  );

  it('skips a default that is no longer offered, but not while loading', () => {
    expect(resolve('image', { models: [] }).appliedModel).toBeUndefined();
    expect(
      resolve('image', { isModelCatalogReady: false, models: [] }).settings
        .modelKey,
    ).toBe('brand/image');
  });

  it('has no default for avatars', () => {
    expect(resolve('avatar').appliedModel).toBeUndefined();
  });

  describe('with a result choice', () => {
    const recommended = (key: string, createdAt: string, cost = 12) =>
      ({
        category: ModelCategory.IMAGE,
        cost,
        createdAt,
        isActive: true,
        key,
        lifecycle: ModelLifecycle.RECOMMENDED,
        qualityTier: QualityTier.HIGH,
      }) as unknown as IModel;
    const draft = recommended('maker/draft', '2026-01-01', 4);
    const older = recommended('maker/older', '2026-01-01');
    const newer = recommended('maker/newer', '2026-11-01');
    const choose = (params: Partial<StudioSavedModelParams> = {}) =>
      resolve('image', {
        models: [...models, draft, older],
        settings: {
          ...getDefaultStudioPlaygroundSettings('image'),
          modelChoice: 'hd',
          modelKey: '',
        },
        ...params,
      });

    it('runs the recommended model ahead of a saved default', () => {
      const { appliedModel, settings } = choose();
      expect(settings.modelKey).toBe('maker/older');
      expect(appliedModel).toBeUndefined();
    });

    it('moves to a newer recommended model by itself', () => {
      expect(
        choose({ models: [...models, draft, older, newer] }).settings.modelKey,
      ).toBe('maker/newer');
    });

    it('hands on the model alone, so a recipe keeps what really ran', () => {
      expect(choose().settings).not.toHaveProperty('modelChoice');
    });

    it('does not apply unseen in simple mode', () => {
      expect(choose({ isAdvancedMode: false }).settings.modelKey).toBe(
        'brand/image',
      );
    });

    it('uses the saved default when no model fits the choice', () => {
      expect(choose({ models }).settings.modelKey).toBe('brand/image');
    });
  });
});
