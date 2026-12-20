import type { GenerationModel } from '@genfeedai/agent/services/agent-api.service';
import {
  findSavedGenerationModel,
  resolveGenerationModelStart,
} from '@genfeedai/agent/utils/generation-model-choice.util';
import { ModelLifecycle, QualityTier } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

const models = ['brand-model', 'org-model', 'animate-model'].map(
  (key) => ({ key }) as GenerationModel,
);
describe('findSavedGenerationModel', () => {
  it('reads the brand, then the organization, and skips models not offered', () => {
    const find = (brandModel: string | null) =>
      findSavedGenerationModel({
        brand: { defaultImageModel: brandModel ?? undefined },
        generationType: 'image',
        hasStartFrame: false,
        models,
        organization: { defaultImageModel: 'org-model' },
        personal: null,
      });
    expect(find('brand-model')).toEqual({
      modelKey: 'brand-model',
      source: 'brand',
    });
    expect(find(null)).toEqual({
      modelKey: 'org-model',
      source: 'organization',
    });
    expect(find('retired-model')?.modelKey).toBe('org-model');
  });

  it("puts the member's own default ahead of the brand's", () => {
    const find = (personalModel: string) =>
      findSavedGenerationModel({
        brand: { defaultImageModel: 'brand-model' },
        generationType: 'image',
        hasStartFrame: false,
        models: [...models, { key: 'my-model' } as GenerationModel],
        organization: { defaultImageModel: 'org-model' },
        personal: { defaultImageModel: personalModel },
      });
    expect(find('my-model')).toEqual({
      modelKey: 'my-model',
      source: 'personal',
    });
    expect(find('not-offered-here')?.source).toBe('brand');
  });

  it('uses the image-to-video default only with a start frame', () => {
    const find = (hasStartFrame: boolean) =>
      findSavedGenerationModel({
        brand: {
          defaultImageToVideoModel: 'animate-model',
          defaultVideoModel: 'brand-model',
        },
        generationType: 'video',
        hasStartFrame,
        models,
        organization: null,
        personal: null,
      });
    expect(find(true)?.modelKey).toBe('animate-model');
    expect(find(false)?.modelKey).toBe('brand-model');
  });

  it.each([
    ['image-edit', 'defaultImageEditModel'],
    ['music', 'defaultMusicModel'],
    ['voice', 'defaultVoiceModel'],
  ] as const)('reads the %s default from its own field', (type, field) => {
    const find = (brand: Record<string, string>) =>
      findSavedGenerationModel({
        brand,
        generationType: type,
        hasStartFrame: false,
        models,
        organization: null,
        personal: null,
      });
    expect(find({ [field]: 'brand-model' })?.modelKey).toBe('brand-model');
    expect(find({ defaultImageModel: 'brand-model' })).toBeUndefined();
  });

  it('trusts the default while the offered models are still loading', () => {
    expect(
      findSavedGenerationModel({
        brand: { defaultImageModel: 'not-loaded-yet' },
        generationType: 'image',
        hasStartFrame: false,
        models: undefined,
        organization: null,
        personal: null,
      })?.modelKey,
    ).toBe('not-loaded-yet');
  });

  describe('a saved result', () => {
    const offered = (key: string, cost: number, isPremium: boolean) =>
      ({
        cost,
        createdAt: '2026-06-01T00:00:00.000Z',
        isActive: true,
        isDefault: false,
        key,
        lifecycle: ModelLifecycle.RECOMMENDED,
        qualityTier: isPremium ? QualityTier.HIGH : QualityTier.BASIC,
      }) as GenerationModel;
    const find = (
      offeredModels: GenerationModel[] | undefined,
      generationType: 'image' | 'music' = 'image',
    ) =>
      findSavedGenerationModel({
        brand: { defaultImageModel: 'cheap', defaultMusicModel: 'cheap' },
        generationType,
        hasStartFrame: false,
        models: offeredModels,
        organization: null,
        personal: {
          defaultImageModel: 'choice:hd',
          defaultMusicModel: 'choice:hd',
        },
      });
    const cheap = offered('cheap', 1, false);

    it('runs the model Genfeed recommends for it today', () => {
      expect(find([cheap, offered('best', 9, true)])).toEqual({
        choiceId: 'hd',
        modelKey: 'best',
        source: 'personal',
      });
      expect(
        find([
          cheap,
          offered('best', 9, true),
          {
            ...offered('newer-best', 9, true),
            createdAt: '2026-09-01T00:00:00.000Z',
          },
        ])?.modelKey,
      ).toBe('newer-best');
    });

    it('gives way to the next default when no offered model serves it', () => {
      expect(find([cheap])).toEqual({ modelKey: 'cheap', source: 'brand' });
      expect(find([cheap], 'music')?.source).toBe('brand');
    });

    it('names no model while the offered models are still loading', () => {
      expect(find(undefined)).toBeUndefined();
    });
  });
});

describe('resolveGenerationModelStart', () => {
  it('leaves room for the saved default only when nobody chose', () => {
    expect(
      resolveGenerationModelStart({
        conversationChoice: undefined,
        requestedModel: undefined,
      }),
    ).toEqual({ isAutoMode: true, isUnchosen: true, modelKey: '' });
    expect(
      resolveGenerationModelStart({
        conversationChoice: undefined,
        requestedModel: 'asked-model',
      }),
    ).toEqual({
      isAutoMode: false,
      isUnchosen: false,
      modelKey: 'asked-model',
    });
  });

  it('keeps an Auto picked on the card ahead of the asked model', () => {
    expect(
      resolveGenerationModelStart({
        conversationChoice: undefined,
        hasPickedAuto: true,
        requestedModel: 'asked-model',
      }),
    ).toEqual({ isAutoMode: true, isUnchosen: false, modelKey: '' });
  });

  it("starts on the conversation's result, ahead of the asked model", () => {
    expect(
      resolveGenerationModelStart({
        conversationChoice: { choiceId: 'hd', modelKey: '' },
        requestedModel: 'asked-model',
      }),
    ).toEqual({
      choiceId: 'hd',
      isAutoMode: true,
      isUnchosen: true,
      modelKey: '',
    });
  });

  it("starts on the conversation's exact model, ahead of the asked one", () => {
    expect(
      resolveGenerationModelStart({
        conversationChoice: { choiceId: '', modelKey: 'exact-model' },
        hasPickedAuto: true,
        requestedModel: 'asked-model',
      }),
    ).toEqual({
      isAutoMode: false,
      isUnchosen: false,
      modelKey: 'exact-model',
    });
  });
});
