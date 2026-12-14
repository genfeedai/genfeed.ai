import type {
  ModelBillablePricingProfile,
  ModelBillableQuoteRequest,
  ModelBillableQuoteSnapshot,
  ProviderQuoteDimensions,
  ReviewedProviderRate,
  ReviewedVariantRule,
  VariantScalar,
} from '@genfeedai/contracts/interfaces';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  quoteModelBillableCompletion,
  quoteModelBillablePricing,
} from './model-billable-quote';
import {
  REVIEWED_RATE_SHEET_ENTRIES,
  type ReviewedRateSheetEntry,
} from './reviewed-rates';
import { resolveVariantSelectors } from './reviewed-rates/variant-selectors';

/**
 * What a generation is quoted is what it is charged (#11698).
 *
 * Every property runs over the real reviewed rate sheet: each rate of each
 * priced model is one billable variant, and its `when` is exactly the option
 * set a caller selects. A model or option added to the sheet is covered the
 * day it lands; one the quote cannot price fails with the model key and the
 * option.
 *
 * Reserved credits are the quote's `allocatedCredits`, so "the quote equals
 * the reservation" is the sum of that allocation. Settlement is
 * `quoteModelBillableCompletion` over the frozen snapshot, the same call the
 * billing service makes when a provider result arrives.
 */

const QUOTED_AT = new Date(
  Math.max(
    Date.parse('2026-12-08T23:00:00Z'),
    ...REVIEWED_RATE_SHEET_ENTRIES.map((entry) => Date.parse(entry.verifiedAt)),
  ) + 60_000,
).toISOString();
const MARGIN_MULTIPLIER = 3.33;
const EVIDENCE_HASH = 'a'.repeat(64);

type Variant = {
  entry: ReviewedRateSheetEntry;
  label: string;
  profile: ModelBillablePricingProfile;
  rate: ReviewedProviderRate;
};

/** Billable quantities each rate unit reads from a request. */
const UNIT_QUANTITIES: Record<string, Array<keyof ProviderQuoteDimensions>> = {
  character: ['characters'],
  frame: ['frames'],
  'input-megapixel': ['inputMegapixels'],
  'input-second': ['inputDuration'],
  'input-token': ['inputTokens'],
  'input-video-token': ['inputDuration', 'referenceEvidenceHash'],
  megapixel: ['width', 'height'],
  output: [],
  'output-token': ['outputTokens'],
  reference: ['references'],
  request: [],
  second: ['duration'],
  'video-token': ['duration', 'framesPerSecond', 'height', 'width'],
};

const QUANTITY_RANGE: Record<string, [number, number]> = {
  characters: [1, 5000],
  duration: [1, 60],
  frames: [1, 600],
  height: [64, 2160],
  inputDuration: [1, 30],
  inputMegapixels: [1, 20],
  inputTokens: [1, 50_000],
  outputTokens: [1, 50_000],
  references: [0, 10],
  width: [64, 3840],
};

function profileOf(entry: ReviewedRateSheetEntry): ModelBillablePricingProfile {
  return {
    cost: 0,
    costPerUnit: null,
    hasPendingRate: false,
    isActive: true,
    isDeleted: false,
    isFree: false,
    key: entry.endpoint,
    minCost: null,
    pricingType: null,
    provider: entry.provider,
    providerCostUsd: null,
    rateVersion: 'rate-v1',
    // A frozen policy, so a short result is priced rather than refused.
    requestCompletionPolicy: 'successful-request',
    requiredSelectorKeys: [],
    requiresReviewedRates: true,
    reviewedPricing: {
      currency: 'USD',
      invariantSelectors: entry.invariantSelectors,
      rates: entry.rates,
      reviewStatus: 'approved',
      sourceUrl: entry.sourceUrl,
      variantRules: entry.variantRules,
      verifiedAt: entry.verifiedAt,
      version: 'rate-v1',
    },
  };
}

function describeSelectors(when: ReviewedProviderRate['when']): string {
  const options = Object.entries(when).map(([key, value]) => `${key}=${value}`);
  return options.length > 0 ? options.join(' · ') : 'no options';
}

const VARIANTS: Variant[] = REVIEWED_RATE_SHEET_ENTRIES.flatMap((entry) => {
  const profile = profileOf(entry);
  return entry.rates.map((rate) => ({
    entry,
    label: `${entry.provider}/${entry.endpoint} [${rate.component}/${rate.unit}] ${describeSelectors(rate.when)}`,
    profile,
    rate,
  }));
});

function quantitiesFor(variant: Variant): Array<keyof ProviderQuoteDimensions> {
  return [
    ...new Set(
      variant.entry.rates.flatMap((rate) => [
        ...(UNIT_QUANTITIES[rate.unit] ?? []),
        ...(rate.durationFormula ? ['inputDuration' as const] : []),
      ]),
    ),
  ];
}

function present(type: 'array' | 'string'): string[] | string {
  return type === 'array' ? ['x'] : 'x';
}

function coerce(key: string, type: string): unknown {
  if (type === 'number') return Number(key);
  if (type === 'boolean') return key === 'true';
  return key;
}

/**
 * The provider input a caller sends to select `when`, read back from the
 * model's own variant rules. The real resolver confirms it round-trips, so a
 * rule that no input can select fails in the test instead of passing quietly.
 */
function dispatchInputFor(
  rules: readonly ReviewedVariantRule[],
  when: ReviewedProviderRate['when'],
): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const rule of rules) {
    const target = when[rule.selectorKey] as VariantScalar | undefined;
    if (target === undefined) continue;
    const { derive } = rule;
    if (derive.kind === 'field') {
      const key = Object.keys(derive.valueMap).find(
        (candidate) => derive.valueMap[candidate] === target,
      );
      if (key !== undefined) {
        input[derive.field] = coerce(key, derive.fieldType);
      }
    } else if (derive.kind === 'presence') {
      if (target === derive.whenPresent) {
        input[derive.field] = present(derive.fieldType);
      }
    } else {
      const match = derive.cases.find((item) => item.selector === target);
      match?.when.forEach((value, index) => {
        const part = derive.parts[index];
        if (!part) return;
        if (part.mode === 'presence') {
          if (value === true) {
            input[part.field] = present(part.fieldType as 'array' | 'string');
          }
        } else input[part.field] = value;
      });
    }
  }
  return input;
}

/** The small, printable part of a case: which variant, how much, how many. */
type Draw = {
  outputs: number;
  requests: number;
  seed: number;
  variantIndex: number;
};

const drawArbitrary: fc.Arbitrary<Draw> = fc.record({
  outputs: fc.integer({ max: 4, min: 1 }),
  requests: fc.integer({ max: 3, min: 1 }),
  seed: fc.integer({ max: 1_000_000, min: 0 }),
  variantIndex: fc.integer({ max: VARIANTS.length - 1, min: 0 }),
});

function pick(seed: number, key: string, min: number, max: number): number {
  let hash = seed;
  for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return min + (Math.abs(hash) % (max - min + 1));
}

type Case = {
  dispatchInput: Record<string, unknown>;
  outputs: number;
  request: ModelBillableQuoteRequest;
  requests: number;
  variant: Variant;
};

/** A valid request for one variant: every option it sells, plus its quantities. */
function buildCase({ outputs, requests, seed, variantIndex }: Draw): Case {
  const variant = VARIANTS[variantIndex] as Variant;
  const dimensions: Record<string, unknown> = {};
  for (const key of quantitiesFor(variant)) {
    if (key === 'referenceEvidenceHash') dimensions[key] = EVIDENCE_HASH;
    else if (key === 'framesPerSecond') dimensions[key] = 24;
    else {
      const [min, max] = QUANTITY_RANGE[key] as [number, number];
      dimensions[key] = pick(seed, key, min, max);
    }
  }
  // Measured dimensions must agree with the selected tariff.
  const when = variant.rate.when;
  for (const key of ['duration', 'width', 'height', 'framesPerSecond']) {
    if (typeof when[key] === 'number') dimensions[key] = when[key];
  }
  if (when.hasVideoInput === false) dimensions.inputDuration = 0;
  // A flat reference fee still needs the output component's resolution.
  const output = variant.entry.rates.find(
    (rate) => rate.component === 'output',
  );
  const selectors = Object.keys(when).length ? when : (output?.when ?? when);
  const dispatchInput = variant.entry.variantRules
    ? dispatchInputFor(variant.entry.variantRules, variant.rate.when)
    : {};

  return {
    dispatchInput,
    outputs,
    request: {
      ...dimensions,
      modelKey: variant.profile.key,
      outputs,
      provider: variant.profile.provider,
      requests,
      selectors: { ...selectors },
    } as ModelBillableQuoteRequest,
    requests,
    variant,
  };
}

function quoteOf(testCase: Case): ModelBillableQuoteSnapshot {
  const quote = quoteModelBillablePricing(
    testCase.variant.profile,
    testCase.request,
    MARGIN_MULTIPLIER,
    QUOTED_AT,
    { input: testCase.dispatchInput, kind: 'dispatch' },
  );
  if (quote.status !== 'priced') {
    throw new Error(
      `${testCase.variant.label} has no price for ${JSON.stringify({ ...testCase.request, dispatch: testCase.dispatchInput })}: ${quote.reason}`,
    );
  }
  return quote.snapshot;
}

/** What a provider returns for the request: every output, every request. */
function matchingResult(testCase: Case) {
  const {
    modelKey: _key,
    provider: _provider,
    ...dimensions
  } = testCase.request;
  return {
    ...dimensions,
    completedOutputs: testCase.outputs,
    successfulRequests: testCase.requests,
  };
}

const RUNS = { numRuns: 600 };

describe('quote = reserved = charged, over the reviewed rate sheet', () => {
  it('has a variant for every rate of every sheet entry', () => {
    expect(VARIANTS).toHaveLength(
      REVIEWED_RATE_SHEET_ENTRIES.reduce(
        (total, entry) => total + entry.rates.length,
        0,
      ),
    );
  });

  it('can select every variant rule through the provider input', () => {
    for (const variant of VARIANTS) {
      const rules = variant.entry.variantRules;
      if (!rules) continue;
      const resolved = resolveVariantSelectors(
        rules,
        { input: dispatchInputFor(rules, variant.rate.when), kind: 'dispatch' },
        {},
      );

      expect(resolved.status, variant.label).toBe('ok');
    }
  });

  it('prices and settles every variant at its quote', () => {
    VARIANTS.forEach((variant, variantIndex) => {
      const testCase = buildCase({
        outputs: 2,
        requests: 1,
        seed: variantIndex,
        variantIndex,
      });
      const snapshot = quoteOf(testCase);
      const settled = quoteModelBillableCompletion(
        snapshot,
        matchingResult(testCase),
      );

      expect(
        settled.status === 'priced' ? settled.credits : settled,
        variant.label,
      ).toBe(snapshot.credits);
    });
  });

  it('prices every option a rate sells', () => {
    fc.assert(
      fc.property(drawArbitrary, (draw) => {
        expect(quoteOf(buildCase(draw)).credits).toBeGreaterThanOrEqual(0);
      }),
      RUNS,
    );
  });

  it('reserves exactly the quote', () => {
    fc.assert(
      fc.property(drawArbitrary, (draw) => {
        const snapshot = quoteOf(buildCase(draw));
        const reserved = snapshot.allocatedCredits ?? [];

        expect(reserved.reduce((sum, credits) => sum + credits, 0)).toBe(
          snapshot.credits,
        );
      }),
      RUNS,
    );
  });

  it('settles a result that matches the request at exactly the quote', () => {
    fc.assert(
      fc.property(drawArbitrary, (draw) => {
        const testCase = buildCase(draw);
        const snapshot = quoteOf(testCase);
        const settled = quoteModelBillableCompletion(
          snapshot,
          matchingResult(testCase),
        );

        expect(
          settled.status === 'priced' ? settled.credits : settled,
          testCase.variant.label,
        ).toBe(snapshot.credits);
      }),
      RUNS,
    );
  });

  it('never settles a shorter or failed result above the quote', () => {
    fc.assert(
      fc.property(
        drawArbitrary,
        fc.double({ max: 1, min: 0, noNaN: true }),
        (draw, share) => {
          const testCase = buildCase(draw);
          const snapshot = quoteOf(testCase);
          const settled = quoteModelBillableCompletion(snapshot, {
            ...matchingResult(testCase),
            completedOutputs: Math.floor(testCase.outputs * share),
            successfulRequests: Math.floor(testCase.requests * share),
          });

          if (settled.status === 'priced') {
            expect(settled.credits, testCase.variant.label).toBeLessThanOrEqual(
              snapshot.credits,
            );
          }
        },
      ),
      RUNS,
    );
  });

  it('charges a partial result what a request for that many outputs is quoted', () => {
    fc.assert(
      fc.property(drawArbitrary, fc.nat(), (draw, pickedOutputs) => {
        const testCase = buildCase(draw);
        const completedOutputs = 1 + (pickedOutputs % testCase.outputs);
        const settled = quoteModelBillableCompletion(quoteOf(testCase), {
          ...matchingResult(testCase),
          completedOutputs,
        });
        const quotedForThatMany = quoteOf(
          buildCase({ ...draw, outputs: completedOutputs }),
        ).credits;

        expect(
          settled.status === 'priced' ? settled.credits : settled,
          testCase.variant.label,
        ).toBe(quotedForThatMany);
      }),
      RUNS,
    );
  });

  it('settles a failed result at zero', () => {
    fc.assert(
      fc.property(drawArbitrary, (draw) => {
        const testCase = buildCase(draw);
        const settled = quoteModelBillableCompletion(quoteOf(testCase), {
          ...matchingResult(testCase),
          completedOutputs: 0,
          successfulRequests: 0,
        });

        expect(settled).toMatchObject({ credits: 0, status: 'priced' });
      }),
      RUNS,
    );
  });

  it('never quotes less for more outputs', () => {
    fc.assert(
      fc.property(drawArbitrary, (draw) => {
        const testCase = buildCase(draw);
        const more = buildCase({ ...draw, outputs: draw.outputs + 1 });

        expect(
          quoteOf(more).credits,
          testCase.variant.label,
        ).toBeGreaterThanOrEqual(quoteOf(testCase).credits);
      }),
      RUNS,
    );
  });

  it('never quotes less for a longer clip when duration is not an option', () => {
    fc.assert(
      fc.property(
        drawArbitrary,
        fc.integer({ max: 30, min: 1 }),
        (draw, extra) => {
          const testCase = buildCase(draw);
          fc.pre(
            typeof testCase.request.duration === 'number' &&
              testCase.variant.rate.when.duration === undefined,
          );
          const longer = {
            ...testCase,
            request: {
              ...testCase.request,
              duration: (testCase.request.duration ?? 0) + extra,
            },
          };

          expect(
            quoteOf(longer).credits,
            testCase.variant.label,
          ).toBeGreaterThanOrEqual(quoteOf(testCase).credits);
        },
      ),
      RUNS,
    );
  });
});
