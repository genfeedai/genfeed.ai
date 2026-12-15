import type { GenerationModel } from '@genfeedai/agent/services/agent-api.service';
import {
  findSavedGenerationModel,
  resolveGenerationModelStart,
} from '@genfeedai/agent/utils/generation-model-choice.util';
import { describe, expect, it } from 'vitest';

const models = ['brand-model', 'org-model', 'animate-model'].map(
  (key) => ({ key }) as GenerationModel,
);
const noPreference = {
  hasModelPreference: false,
  model: '',
  outputs: null,
  priority: null,
};

describe('findSavedGenerationModel', () => {
  it('reads the brand, then the organization, and skips models not offered', () => {
    const find = (brandModel: string | null) =>
      findSavedGenerationModel({
        brand: { defaultImageModel: brandModel ?? undefined },
        generationType: 'image',
        hasStartFrame: false,
        models,
        organization: { defaultImageModel: 'org-model' },
      });
    expect(find('brand-model')).toBe('brand-model');
    expect(find(null)).toBe('org-model');
    expect(find('retired-model')).toBe('org-model');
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
      });
    expect(find(true)).toBe('animate-model');
    expect(find(false)).toBe('brand-model');
  });
});

describe('resolveGenerationModelStart', () => {
  it('leaves room for the saved default only when nobody chose', () => {
    expect(resolveGenerationModelStart(noPreference, undefined)).toEqual({
      isAutoMode: true,
      isUnchosen: true,
      modelKey: '',
    });
    expect(
      resolveGenerationModelStart(noPreference, 'asked-model'),
    ).toMatchObject({ isAutoMode: false, isUnchosen: false });
    expect(
      resolveGenerationModelStart(
        { ...noPreference, hasModelPreference: true },
        'asked-model',
      ),
    ).toEqual({ isAutoMode: true, isUnchosen: false, modelKey: '' });
  });
});
