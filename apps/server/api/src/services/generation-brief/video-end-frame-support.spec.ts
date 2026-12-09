import { compileMinimaxH3GenerationBrief } from '@api/services/generation-brief/compile-minimax-h3-generation-brief';
import { compilePrunaaiPVideoGenerationBrief } from '@api/services/generation-brief/compile-prunaai-p-video-generation-brief';
import { compileRemainingVideoGenerationBrief } from '@api/services/generation-brief/compile-remaining-video-generation-brief';
import { GenerationBriefCompileError } from '@api/services/generation-brief/generation-brief-compile.error';
import { REMAINING_VIDEO_GENERATION_BRIEF_FAMILIES } from '@api/services/generation-brief/remaining-video-generation-brief-families';
import {
  listEndFrameVideoModelKeys,
  videoModelAcceptsEndFrame,
} from '@api/services/generation-brief/video-end-frame-support';
import { videoGenerationBriefSchema } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import {
  MINIMAX_H3_MODEL_KEY,
  PRUNAAI_P_VIDEO_MODEL_KEY,
} from '@genfeedai/contracts/api-types/contracts/video-generation-capability-profile.contract';
import { hasEndFrame, MODEL_KEYS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';

function briefWithEndFrame(
  fidelityMode: 'off' | 'guided' | 'strict',
  extra: { assetId: string; role: string }[] = [],
) {
  return videoGenerationBriefSchema.parse({
    constraints: [],
    fidelityMode,
    intent: { objective: 'the camera arrives on the final frame' },
    mediaKind: 'video',
    output: { aspectRatio: '9:16', durationSeconds: 5 },
    references: [
      { assetId: 'start-frame', role: 'first_frame' },
      { assetId: 'end-frame', role: 'last_frame' },
      ...extra,
    ],
    version: 1,
  });
}

function familyFor(modelKey: string) {
  const family = REMAINING_VIDEO_GENERATION_BRIEF_FAMILIES.find((entry) =>
    entry.profiles.some((profile) => profile.modelKey === modelKey),
  );
  if (!family) {
    throw new Error(`No remaining video family for ${modelKey}`);
  }
  return family;
}

describe('end frame support', () => {
  it('lists the models whose provider input has an end frame', () => {
    const keys = listEndFrameVideoModelKeys();

    expect(keys).toContain(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4);
    expect(keys).toContain(MINIMAX_H3_MODEL_KEY);
    expect(keys).not.toContain(MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH);
    expect(keys).not.toContain(PRUNAAI_P_VIDEO_MODEL_KEY);
  });

  it('agrees with the catalog flag the router filters on', () => {
    const compiledKeys = [
      MINIMAX_H3_MODEL_KEY,
      PRUNAAI_P_VIDEO_MODEL_KEY,
      ...REMAINING_VIDEO_GENERATION_BRIEF_FAMILIES.flatMap((family) =>
        family.profiles.map((profile) => profile.modelKey),
      ),
    ];
    const disagreements = compiledKeys.filter(
      (modelKey) =>
        videoModelAcceptsEndFrame(modelKey) !== hasEndFrame(modelKey),
    );

    expect(disagreements).toEqual([]);
  });

  it.each(['off', 'guided', 'strict'] as const)(
    'rejects an end frame for Kling 4.0 Flash in %s mode, naming models that accept one',
    (fidelityMode) => {
      const modelKey = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH;

      expect(() =>
        compileRemainingVideoGenerationBrief({
          brief: briefWithEndFrame(fidelityMode),
          family: familyFor(modelKey),
          modelKey,
        }),
      ).toThrow(
        new RegExp(
          `no end-frame input.*${MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4.replace('.', '\\.')}`,
        ),
      );
    },
  );

  it('still sends the end frame to Kling 4.0 in its own field', () => {
    const modelKey = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4;

    const { dispatch } = compileRemainingVideoGenerationBrief({
      brief: briefWithEndFrame('guided'),
      family: familyFor(modelKey),
      modelKey,
    });

    expect(dispatch.start_image).toBe('start-frame');
    expect(dispatch.end_image).toBe('end-frame');
    expect(dispatch).not.toHaveProperty('reference_images');
  });

  it('never sends a second end frame to Kling 4.0 as a reference image', () => {
    const modelKey = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4;

    expect(() =>
      compileRemainingVideoGenerationBrief({
        brief: briefWithEndFrame('guided', [
          { assetId: 'second-end-frame', role: 'last_frame' },
        ]),
        family: familyFor(modelKey),
        modelKey,
      }),
    ).toThrow('accepts one end frame');
  });

  it('rejects an end frame for P-Video in every mode', () => {
    expect(() =>
      compilePrunaaiPVideoGenerationBrief({
        brief: briefWithEndFrame('off'),
      }),
    ).toThrow(GenerationBriefCompileError);
  });

  it('rejects an end frame next to a reference video on MiniMax H3 instead of sending it as a reference image', () => {
    expect(() =>
      compileMinimaxH3GenerationBrief({
        brief: briefWithEndFrame('guided', [
          { assetId: 'motion-clip', role: 'reference_video' },
        ]),
      }),
    ).toThrow('cannot combine an end frame');
  });

  it('keeps the MiniMax H3 end frame in its own field', () => {
    const { dispatch } = compileMinimaxH3GenerationBrief({
      brief: briefWithEndFrame('guided'),
    });

    expect(dispatch.last_frame_image).toBe('end-frame');
  });
});
