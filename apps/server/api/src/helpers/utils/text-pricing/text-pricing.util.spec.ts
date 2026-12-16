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
import { AGENT_CHAT_MODELS } from '@genfeedai/contracts/constants';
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

  it('falls back to token-rate pricing when a paid model reports cost: 0 with positive tokens', () => {
    const fromTokens = calculateReportedTextCredits(model, {
      completion_tokens: 40,
      prompt_tokens: 900,
    });
    expect(
      calculateReportedTextCredits(model, {
        completion_tokens: 40,
        cost: 0,
        prompt_tokens: 900,
        total_tokens: 940,
      }),
    ).toBe(fromTokens);
    expect(fromTokens).toBeGreaterThan(0);
  });

  it('subtracts cached prompt tokens and avoids double-billing reasoning tokens', () => {
    const uncached = calculateReportedTextCredits(model, {
      completion_tokens: 500,
      prompt_tokens: 10_000,
      total_tokens: 10_500,
    });
    const withCacheAndReasoning = calculateReportedTextCredits(model, {
      completion_tokens: 500,
      completion_tokens_details: { reasoning_tokens: 300 },
      prompt_tokens: 10_000,
      prompt_tokens_details: { cached_tokens: 8_000 },
      total_tokens: 10_500,
    });
    const withCacheOnly = calculateReportedTextCredits(model, {
      completion_tokens: 500,
      prompt_tokens: 10_000,
      prompt_tokens_details: { cached_tokens: 8_000 },
      total_tokens: 10_500,
    });

    expect(withCacheOnly).toBeLessThan(uncached);
    expect(withCacheAndReasoning).toBe(withCacheOnly);
  });

  it('bills cached tokens in full for a model with no known cached rate', () => {
    const gemini = AGENT_CHAT_MODELS.find(
      ({ isFree, key }) => key.startsWith('google/') && !isFree,
    );
    const usage = { completion_tokens: 500, prompt_tokens: 10_000 };

    expect(gemini).toBeDefined();
    expect(
      calculateReportedTextCredits(gemini?.key ?? '', {
        ...usage,
        prompt_tokens_details: { cached_tokens: 8_000 },
      }),
    ).toBe(calculateReportedTextCredits(gemini?.key ?? '', usage));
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

  it('falls through to token rates when a paid model reports cost: 0 with positive tokens', () => {
    expect(
      calculateSettledTextCredits(geminiFlash, 'hi', 'ok', {
        completion_tokens: 500,
        cost: 0,
        prompt_tokens: 1_000,
        total_tokens: 1_500,
      }),
    ).toBe(0.53);
  });

  it('allows cost: 0 on an explicitly free model or when zero tokens were used', () => {
    expect(
      calculateSettledTextCredits(
        { ...geminiFlash, isFree: true },
        'hi',
        'ok',
        {
          completion_tokens: 500,
          cost: 0,
          prompt_tokens: 1_000,
          total_tokens: 1_500,
        },
      ),
    ).toBe(0);
    expect(
      calculateSettledTextCredits(geminiFlash, 'hi', 'ok', {
        completion_tokens: 0,
        cost: 0,
        prompt_tokens: 0,
        total_tokens: 0,
      }),
    ).toBe(0);
  });

  it('bills cached tokens at the configured cached rate, and at the full input rate without one', () => {
    // 10,000 prompt (8,000 cached, 2,000 uncached) + 500 completion.
    // Without cached rate configured: 10,000 * $0.75/1M + 500 * $3.75/1M = $0.009375 -> x2 / 0.01 = 1.875 -> 1.88.
    expect(
      calculateSettledTextCredits(geminiFlash, 'hi', 'ok', {
        completion_tokens: 500,
        cost: 0,
        prompt_tokens: 10_000,
        prompt_tokens_details: { cached_tokens: 8_000 },
        total_tokens: 10_500,
      }),
    ).toBe(1.88);

    // With cached rate configured ($0.075/1M): + 8,000 * $0.075/1M ($0.0006) -> $0.003975 -> x2 / 0.01 = 0.795 -> 0.80.
    expect(
      calculateSettledTextCredits(
        { ...geminiFlash, cachedInputCostPerMillionTokens: 0.075 },
        'hi',
        'ok',
        {
          completion_tokens: 500,
          prompt_tokens: 10_000,
          prompt_tokens_details: { cached_tokens: 8_000 },
          total_tokens: 10_500,
        },
      ),
    ).toBe(0.8);
  });

  it('never bills cached tokens at zero on a per-token row without a cached rate', () => {
    const perToken = {
      inputCostPerMillionTokens: 100,
      outputCostPerMillionTokens: 200,
      pricingType: 'per-token',
    };
    const usage = { completion_tokens: 0, prompt_tokens: 10_000 };

    expect(
      calculateSettledTextCredits(perToken, 'hi', 'ok', {
        ...usage,
        prompt_tokens_details: { cached_tokens: 10_000 },
      }),
    ).toBe(calculateSettledTextCredits(perToken, 'hi', 'ok', usage));
  });

  it('does not double-bill reasoning_tokens already included in completion_tokens', () => {
    // prompt (1,000) + completion (500) === total_tokens (1,500), so 300 reasoning tokens are already inside completion_tokens.
    expect(
      calculateSettledTextCredits(geminiFlash, 'hi', 'ok', {
        completion_tokens: 500,
        completion_tokens_details: { reasoning_tokens: 300 },
        prompt_tokens: 1_000,
        total_tokens: 1_500,
      }),
    ).toBe(0.53);

    // When total_tokens is omitted and reasoning_tokens <= completion_tokens, still no double-billing.
    expect(
      calculateSettledTextCredits(geminiFlash, 'hi', 'ok', {
        completion_tokens: 500,
        completion_tokens_details: { reasoning_tokens: 300 },
        prompt_tokens: 1_000,
      }),
    ).toBe(0.53);

    // When total_tokens shows reasoning_tokens were excluded from completion_tokens (1,000 + 200 < 1,500),
    // bill 200 + 300 = 500 total completion tokens (0.53 credits).
    expect(
      calculateSettledTextCredits(geminiFlash, 'hi', 'ok', {
        completion_tokens: 200,
        completion_tokens_details: { reasoning_tokens: 300 },
        prompt_tokens: 1_000,
        total_tokens: 1_500,
      }),
    ).toBe(0.53);
  });
});
