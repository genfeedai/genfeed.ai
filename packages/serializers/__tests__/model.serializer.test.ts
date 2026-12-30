import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { ModelSerializer } from '@serializers/index';
import { describe, expect, it } from 'vitest';

const audioReferences = (fields: Record<string, unknown>) => {
  const { attributes } = ModelSerializer.serialize({ id: 'model', ...fields })
    .data as { attributes: Record<string, unknown> };
  return {
    has: attributes.hasAudioReferences,
    max: attributes.maxAudioReferences,
  };
};

describe('ModelSerializer audio references', () => {
  it('says how many audio references a video model takes', () => {
    expect(audioReferences({ key: MODEL_KEYS.REPLICATE_MINIMAX_H3 })).toEqual({
      has: true,
      max: 3,
    });
  });

  it('offers none for a model that takes no audio', () => {
    expect(audioReferences({ key: 'unknown/model' })).toEqual({
      has: false,
      max: 0,
    });
    expect(audioReferences({})).toEqual({ has: false, max: 0 });
  });
});
