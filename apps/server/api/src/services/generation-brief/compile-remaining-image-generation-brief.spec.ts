import { compileRemainingImageGenerationBrief } from '@api/services/generation-brief/compile-remaining-image-generation-brief';
import { REMAINING_IMAGE_GENERATION_BRIEF_FAMILIES } from '@api/services/generation-brief/remaining-image-generation-brief-families';
import { imageGenerationBriefSchema } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import {
  FAL_MAI_IMAGE_COMPILER_ID,
  FAL_SEEDREAM_5_5_IMAGE_COMPILER_ID,
  GPT_IMAGE_IMAGE_COMPILER_ID,
} from '@genfeedai/contracts/api-types/contracts/generation-brief-compiler.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { normalizeAspectRatioForModel } from '@genfeedai/helpers';
import { describe, expect, it } from 'vitest';

function familyFor(modelKey: string) {
  const family = REMAINING_IMAGE_GENERATION_BRIEF_FAMILIES.find((entry) =>
    entry.profiles.some((profile) => profile.modelKey === modelKey),
  );
  if (!family) {
    throw new Error(`No remaining image family for ${modelKey}`);
  }
  return family;
}

describe('compileRemainingImageGenerationBrief', () => {
  it('compiles an unbranded GPT Image request to prompt + aspect_ratio', () => {
    const brief = imageGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'a sunset over the ocean' },
      mediaKind: 'image',
      output: { aspectRatio: '16:9' },
      version: 1,
    });

    const result = compileRemainingImageGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2),
      modelKey: MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2,
    });

    expect(result.dispatch.prompt).toBe('a sunset over the ocean');
    expect(result.dispatch.aspect_ratio).toBe(
      normalizeAspectRatioForModel(
        MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2,
        '16:9',
      ),
    );
    expect(result.evidence.compilerId).toBe(GPT_IMAGE_IMAGE_COMPILER_ID);
    expect(result.evidence.omittedSignals).toEqual([]);
  });

  it('compiles a Seedream 5.5 request on fal to its own family, prompt only', () => {
    const brief = imageGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'a sunset over the ocean' },
      mediaKind: 'image',
      output: { aspectRatio: '16:9' },
      version: 1,
    });

    const result = compileRemainingImageGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.FAL_SEEDREAM_5_5),
      modelKey: MODEL_KEYS.FAL_SEEDREAM_5_5,
    });

    expect(result.dispatch.prompt).toBe('a sunset over the ocean');
    expect(result.evidence.compilerId).toBe(FAL_SEEDREAM_5_5_IMAGE_COMPILER_ID);
  });

  it.each([MODEL_KEYS.FAL_MAI_IMAGE_2_7, MODEL_KEYS.FAL_MAI_IMAGE_2_7_FLASH])(
    'compiles a %s request on fal to the MAI-Image family',
    (modelKey) => {
      const brief = imageGenerationBriefSchema.parse({
        constraints: [],
        fidelityMode: 'off',
        intent: { objective: 'a ceramic teapot beside a sunlit window' },
        mediaKind: 'image',
        output: { aspectRatio: '9:16' },
        version: 1,
      });

      const result = compileRemainingImageGenerationBrief({
        brief,
        family: familyFor(modelKey),
        modelKey,
      });

      expect(result.dispatch.prompt).toBe(
        'a ceramic teapot beside a sunlit window',
      );
      expect(result.evidence.compilerId).toBe(FAL_MAI_IMAGE_COMPILER_ID);
    },
  );

  it('maps avoid constraints onto SDXL negative_prompt under guided fidelity', () => {
    const brief = imageGenerationBriefSchema.parse({
      constraints: [
        { kind: 'avoid', required: false, value: 'busy backgrounds' },
      ],
      fidelityMode: 'guided',
      intent: { objective: 'a bottle on marble' },
      mediaKind: 'image',
      output: { aspectRatio: '1:1' },
      version: 1,
    });

    const result = compileRemainingImageGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.SDXL),
      modelKey: MODEL_KEYS.SDXL,
    });

    expect(result.dispatch.negative_prompt).toBe('busy backgrounds');
    expect(result.evidence.omittedSignals).toEqual([]);
  });

  it('keeps native 16:9 on GPT Image 2.5 instead of collapsing to GPT Image 2 ratios', () => {
    const brief = imageGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'a sunset over the ocean' },
      mediaKind: 'image',
      output: { aspectRatio: '16:9' },
      version: 1,
    });

    const result = compileRemainingImageGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2_5_FLARE),
      modelKey: MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2_5_FLARE,
    });

    expect(result.dispatch.aspect_ratio).toBe('16:9');
    expect(result.dispatch.quality).toBe('high');
    expect(result.evidence.compilerId).toBe(GPT_IMAGE_IMAGE_COMPILER_ID);
  });

  it('dispatches requested GPT Image 2.5 quality and bills unknown quality at max', () => {
    const brief = imageGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'a sunset over the ocean' },
      mediaKind: 'image',
      output: { aspectRatio: '1:1', quality: 'low' },
      version: 1,
    });

    const result = compileRemainingImageGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2_5_SUNBURST),
      modelKey: MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2_5_SUNBURST,
    });

    expect(result.dispatch.quality).toBe('low');
  });

  it('omits seeds for GPT Image profiles that do not expose a seed field', () => {
    const brief = imageGenerationBriefSchema.parse({
      constraints: [],
      fidelityMode: 'off',
      intent: { objective: 'a sunset over the ocean' },
      mediaKind: 'image',
      output: { aspectRatio: '1:1' },
      version: 1,
    });

    const result = compileRemainingImageGenerationBrief({
      brief,
      family: familyFor(MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_1_5),
      modelKey: MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_1_5,
      seed: 42,
    });

    expect(result.dispatch).not.toHaveProperty('seed');
    expect(result.dispatch.quality).toBe('high');
  });

  describe('reference image sent to a model with no reference field', () => {
    function briefWithReference(fidelityMode: 'guided' | 'off' | 'strict') {
      return imageGenerationBriefSchema.parse({
        constraints: [],
        fidelityMode,
        intent: { objective: 'a painting of a flag' },
        mediaKind: 'image',
        output: { aspectRatio: '1:1' },
        references: [{ assetId: 'asset-1', role: 'subject' }],
        version: 1,
      });
    }

    const compile = (fidelityMode: 'guided' | 'off' | 'strict') =>
      compileRemainingImageGenerationBrief({
        brief: briefWithReference(fidelityMode),
        family: familyFor(MODEL_KEYS.FAL_SEEDREAM_5_5),
        modelKey: MODEL_KEYS.FAL_SEEDREAM_5_5,
      });

    it.each(['off', 'guided'] as const)(
      'reports the dropped reference in %s mode instead of silently ignoring it',
      (fidelityMode) => {
        const result = compile(fidelityMode);

        expect(result.evidence.omittedSignals).toContainEqual(
          expect.objectContaining({ field: 'references' }),
        );
      },
    );

    it('rejects in strict mode', () => {
      expect(() => compile('strict')).toThrow(/references/);
    });
  });
});
