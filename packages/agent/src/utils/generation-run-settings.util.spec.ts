import type { GenerationModel } from '@genfeedai/agent/services/agent-api.service';
import {
  type GenerationInputs,
  getGenerationBlockReason,
  resolveSameRequestSettings,
} from '@genfeedai/agent/utils/generation-run-settings.util';
import { ModelCategory } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';

const NO_INPUTS: GenerationInputs = {
  endFrameId: null,
  startFrameId: null,
  videoReferenceIds: [],
};

function video(overrides: Partial<GenerationModel> = {}): GenerationModel {
  return {
    category: ModelCategory.VIDEO,
    key: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
    ...overrides,
  } as GenerationModel;
}

function settle(
  model: GenerationModel,
  overrides: Partial<Parameters<typeof resolveSameRequestSettings>[0]> = {},
) {
  return resolveSameRequestSettings({
    aspectRatio: '16:9',
    duration: 8,
    generationType: 'video',
    inputs: NO_INPUTS,
    model,
    outputs: 1,
    ...overrides,
  });
}

describe('resolveSameRequestSettings', () => {
  it('keeps the length when the model offers it', () => {
    expect(settle(video())?.duration).toBe(8);
  });

  it('moves to a length the model offers otherwise', () => {
    const settings = settle(video(), { duration: 10 });
    expect([4, 6, 8]).toContain(settings?.duration);
  });

  it('asks for no more images than the model makes', () => {
    expect(
      settle(
        {
          category: ModelCategory.IMAGE,
          key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
          maxOutputs: 1,
        } as GenerationModel,
        { generationType: 'image', outputs: 4 },
      )?.outputs,
    ).toBe(1);
  });

  it.each([
    ['a shape it cannot render', { aspectRatio: '21:9' }],
    [
      'a video reference it cannot use',
      { inputs: { ...NO_INPUTS, videoReferenceIds: ['a', 'b', 'c', 'd'] } },
    ],
  ])('has no settings for %s', (_case, overrides) => {
    expect(settle(video(), overrides)).toBeNull();
  });
});

describe('getGenerationBlockReason', () => {
  it('stops Seedance 2.5 from mixing frames with a video reference', () => {
    const modelKey = MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5;
    const videoReferenceIds = ['video-1'];
    const reason = (inputs: GenerationInputs) =>
      getGenerationBlockReason({ ...inputs, modelKey, resolution: '' });

    expect(
      reason({ endFrameId: null, startFrameId: 'frame', videoReferenceIds }),
    ).toContain('Seedance 2.5');
    expect(reason({ ...NO_INPUTS, videoReferenceIds })).toBeNull();
    expect(reason({ ...NO_INPUTS, startFrameId: 'frame' })).toBeNull();
  });
});
