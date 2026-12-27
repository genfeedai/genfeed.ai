import {
  calculateDefaultTextCharge,
  findDefaultTextModel,
} from '@api/helpers/utils/text-pricing/default-text-charge.util';
import { describe, expect, it } from 'vitest';

function modelsWith(model: Record<string, unknown> | null) {
  return { findOne: async () => model } as unknown as Parameters<
    typeof findDefaultTextModel
  >[0];
}

describe('default text charge', () => {
  it('bills the reported tokens at the rates of the default model', async () => {
    const models = modelsWith({
      inputCostPerMillionTokens: 100,
      outputCostPerMillionTokens: 200,
      pricingType: 'per-token',
    });

    await expect(
      calculateDefaultTextCharge(models, { prompt: 'hi' }, 'answer', {
        completion_tokens: 10_000,
        prompt_tokens: 20_000,
      }),
    ).resolves.toBe(4);
  });

  it('refuses to bill when the default model has no price row', async () => {
    await expect(
      calculateDefaultTextCharge(modelsWith(null), {}, 'answer', undefined),
    ).rejects.toThrow('Model pricing is not configured for');
  });
});
