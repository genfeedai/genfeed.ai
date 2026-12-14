import {
  calculateEstimatedTextCredits,
  calculateReportedTextCredits,
  calculateSettledTextCredits,
  estimateTextTokens,
  extractBillableText,
  getMinimumTextCredits,
  MINIMUM_ACTION_CREDITS,
  roundUpTextCredits,
} from '@api/helpers/utils/text-pricing/text-pricing.util';
import { describe, expect, it } from 'vitest';

describe('text-pricing.util', () => {
  it('flattens nested values into billable text', () => {
    expect(extractBillableText('hello')).toBe('hello');
    expect(extractBillableText(12)).toBe('12');
    expect(extractBillableText(true)).toBe('true');
    expect(extractBillableText(['a', { b: 'c' }])).toBe('a c');
    expect(extractBillableText(null)).toBe('');
  });

  it('estimates tokens as ceil(length / 4)', () => {
    expect(estimateTextTokens('')).toBe(0);
    expect(estimateTextTokens('abcd')).toBe(1);
    expect(estimateTextTokens('abcde')).toBe(2);
  });

  it('gates per-token models on one whole credit without billing it', () => {
    expect(getMinimumTextCredits({ pricingType: 'per-token' })).toBe(1);
    expect(getMinimumTextCredits({ cost: 4, minCost: 2 })).toBe(2);
    expect(getMinimumTextCredits({ cost: 4 })).toBe(4);
  });

  it('never admits a call on less than one credit, whatever the model costs', () => {
    expect(getMinimumTextCredits({ cost: 0 })).toBe(1);
    expect(getMinimumTextCredits({})).toBe(1);
    expect(getMinimumTextCredits({ cost: 0.4 })).toBe(1);
    expect(getMinimumTextCredits({ cost: 4, minCost: 0.5 })).toBe(1);
  });

  it('rounds up to two decimals and never bills a used call as free', () => {
    expect(roundUpTextCredits(0)).toBe(0);
    expect(roundUpTextCredits(Number.NaN)).toBe(0);
    expect(roundUpTextCredits(0.0001)).toBe(0.01);
    expect(roundUpTextCredits(0.07)).toBe(0.07);
    expect(roundUpTextCredits(0.071)).toBe(0.08);
    expect(roundUpTextCredits(2.5)).toBe(2.5);
  });

  it('returns flat cost for a model with no token rates', () => {
    expect(
      calculateEstimatedTextCredits(
        { cost: 7, pricingType: 'flat' },
        'hi',
        'ok',
      ),
    ).toBe(7);
  });

  it('bills per-token credit rates to two decimals with no 1-credit floor', () => {
    const model = {
      inputCostPerMillionTokens: 1_000_000,
      outputCostPerMillionTokens: 1_000_000,
      pricingType: 'per-token',
    };

    expect(calculateEstimatedTextCredits(model, 'abcd', 'efgh')).toBe(2);
    expect(
      calculateEstimatedTextCredits(
        {
          ...model,
          inputCostPerMillionTokens: 3_000,
          outputCostPerMillionTokens: 15_000,
        },
        'a'.repeat(400),
        'b'.repeat(200),
      ),
    ).toBe(1.05);
    expect(
      calculateEstimatedTextCredits(
        {
          ...model,
          inputCostPerMillionTokens: 10,
          outputCostPerMillionTokens: 10,
        },
        'abcd',
        'efgh',
      ),
    ).toBe(0.01);
    expect(calculateEstimatedTextCredits(model, '', '')).toBe(0);
  });

  it('bills the admission minimum for a per-token row with no rates', () => {
    expect(
      calculateEstimatedTextCredits(
        { pricingType: 'per-token' },
        'abcd',
        'efgh',
      ),
    ).toBe(1);
  });

  it('bills provider USD token rates at the agent margin instead of the flat cost', () => {
    const geminiFlash = {
      cost: 3,
      inputCostPerMillionTokens: 0.75,
      outputCostPerMillionTokens: 3.75,
      pricingType: 'flat',
    };

    // 1,000 prompt + 500 completion tokens: $0.002625 provider cost, x2.0 margin, at $0.01 per credit
    expect(
      calculateEstimatedTextCredits(
        geminiFlash,
        'a'.repeat(4_000),
        'b'.repeat(2_000),
      ),
    ).toBe(0.53);
    expect(calculateEstimatedTextCredits(geminiFlash, '', '')).toBe(0);
  });
});

describe('calculateReportedTextCredits', () => {
  const model = 'anthropic/claude-haiku-5.5';

  it('bills nothing when the organization brought its own key', () => {
    expect(
      calculateReportedTextCredits(model, {
        completion_tokens: 500,
        cost: 1,
        is_byok: true,
        prompt_tokens: 5000,
      }),
    ).toBe(0);
  });

  it('bills the provider-reported cost over the token estimate', () => {
    const tokens = { completion_tokens: 40, prompt_tokens: 900 };
    const fromTokens = calculateReportedTextCredits(model, tokens);
    const fromCost = calculateReportedTextCredits(model, {
      ...tokens,
      cost: 1,
    });
    expect(fromTokens).toBeGreaterThan(0);
    expect(fromCost).toBeGreaterThan(fromTokens);
  });

  it('bills more for more tokens', () => {
    expect(
      calculateReportedTextCredits(model, {
        completion_tokens: 4000,
        prompt_tokens: 400_000,
      }),
    ).toBeGreaterThan(
      calculateReportedTextCredits(model, {
        completion_tokens: 40,
        prompt_tokens: 900,
      }),
    );
  });

  it('falls back to the minimum when neither cost nor pricing is known', () => {
    expect(
      calculateReportedTextCredits('unknown/not-a-model', {
        completion_tokens: 40,
        prompt_tokens: 900,
      }),
    ).toBe(MINIMUM_ACTION_CREDITS);
  });
});

describe('calculateSettledTextCredits', () => {
  const geminiFlash = {
    cost: 3,
    inputCostPerMillionTokens: 0.75,
    outputCostPerMillionTokens: 3.75,
    pricingType: 'flat',
  };
  const longInput = 'a'.repeat(4_000);
  const longOutput = 'b'.repeat(2_000);

  it("bills nothing on the organization's own key", () => {
    expect(
      calculateSettledTextCredits(geminiFlash, longInput, longOutput, {
        cost: 1,
        is_byok: true,
      }),
    ).toBe(0);
  });

  it('bills a flat-priced row its approved price whatever the usage', () => {
    expect(
      calculateSettledTextCredits(
        { cost: 7, pricingType: 'flat' },
        'hi',
        'ok',
        {
          cost: 1,
          prompt_tokens: 100_000,
        },
      ),
    ).toBe(7);
  });

  it('bills the provider-reported USD charge at the agent margin over the estimate', () => {
    // $0.00125 reported, x2.0 margin, at $0.01 per credit; the estimate says 0.53
    expect(
      calculateSettledTextCredits(geminiFlash, longInput, longOutput, {
        completion_tokens: 500,
        cost: 0.00125,
        prompt_tokens: 1_000,
      }),
    ).toBe(0.25);
  });

  it('bills reasoning the estimate cannot see when the provider charged for it', () => {
    const estimate = calculateEstimatedTextCredits(geminiFlash, 'hi', 'ok');
    const settled = calculateSettledTextCredits(geminiFlash, 'hi', 'ok', {
      completion_tokens: 8_000,
      cost: 0.03,
      prompt_tokens: 10,
    });
    expect(settled).toBe(6);
    expect(settled).toBeGreaterThan(estimate);
  });

  it('prices reported tokens at the row rates when no charge is reported', () => {
    expect(
      calculateSettledTextCredits(geminiFlash, 'hi', 'ok', {
        completion_tokens: 500,
        prompt_tokens: 1_000,
      }),
    ).toBe(0.53);
  });

  it('falls back to the character estimate when the provider reported nothing', () => {
    expect(
      calculateSettledTextCredits(
        geminiFlash,
        longInput,
        longOutput,
        undefined,
      ),
    ).toBe(calculateEstimatedTextCredits(geminiFlash, longInput, longOutput));
  });

  it('ignores a malformed reported charge instead of billing it', () => {
    expect(
      calculateSettledTextCredits(geminiFlash, 'hi', 'ok', {
        completion_tokens: 500,
        cost: Number.NaN,
        prompt_tokens: 1_000,
      }),
    ).toBe(0.53);
  });
});
