import {
  AGENT_CHAT_MODEL_KEYS,
  LLM_DEFAULTS,
} from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import type { CallProvenance } from './contracts';
import {
  catalogueCostUsd,
  reservationCostUsd,
  SpendCapExceededError,
  SpendLedger,
  upperBoundTokens,
  usdToCredits,
} from './spend';

const CHEAP_MODEL: string = AGENT_CHAT_MODEL_KEYS.GEMINI_3_5_FLASH_LITE;

function provenance(costUsd: number, credits: number): CallProvenance {
  return {
    callId: 'call-1-judge',
    capabilityProfileVersion: null,
    completionTokens: 10,
    compilerVersion: null,
    costEvidence: 'reported',
    costUsd,
    credits,
    family: 'anthropic',
    finishReason: null,
    isFailed: false,
    kind: 'judge',
    latencyMs: 5,
    model: 'anthropic/claude-sonnet-5',
    modelVersion: 'anthropic/claude-sonnet-5',
    promptDigest: `sha256:${'0'.repeat(64)}`,
    promptTokens: 10,
    provider: 'stub',
    rowId: 'row-1',
    rubricDigest: null,
    rubricVersion: null,
    seed: 1,
    settings: { maxTokens: 10, temperature: 0 },
  };
}

describe('SpendLedger', () => {
  it('refuses a non-positive cap', () => {
    expect(() => new SpendLedger(0)).toThrow('--max-credits');
  });

  it('refuses a reservation that would cross the cap', () => {
    const ledger = new SpendLedger(1);
    expect(() => ledger.reserve(0.5)).not.toThrow();
    expect(() => ledger.reserve(1.5)).toThrow(SpendCapExceededError);
  });

  it('records the call, then throws once a charge crosses the cap', () => {
    const ledger = new SpendLedger(1);
    ledger.charge({
      credits: 0.6,
      kind: 'judge',
      provenance: provenance(0.006, 0.6),
    });

    expect(() =>
      ledger.charge({
        credits: 0.6,
        kind: 'generation',
        provenance: provenance(0.006, 0.6),
      }),
    ).toThrow(SpendCapExceededError);
    // The overrunning call is still on the books for the partial report.
    expect(ledger.calls).toHaveLength(2);
    expect(ledger.summary()).toMatchObject({
      byKind: { generation: 0.6, judge: 0.6 },
      callCount: 2,
      maxCredits: 1,
    });
    expect(ledger.summary().spentCredits).toBeCloseTo(1.2);
  });
});

describe('pricing', () => {
  it('converts USD to credits at $0.01 per credit', () => {
    expect(usdToCredits(0.25)).toBeCloseTo(25);
  });

  it('prices exact catalogue keys and nothing else', () => {
    expect(catalogueCostUsd(CHEAP_MODEL, 1_000_000, 0)).toBeGreaterThan(0);
    expect(catalogueCostUsd('unknown/model', 1000, 1000)).toBeNull();
    // A router settles from the provider's reported cost, never the catalogue.
    expect(catalogueCostUsd('openrouter/auto', 1000, 1000)).toBeNull();
  });

  it('prices a product text model the agent picker leaves out', () => {
    const writer: string = LLM_DEFAULTS.productTextFallback;
    const million = 1_000_000;

    // List price: $1.50 prompt, $7.50 completion per 1M tokens.
    expect(catalogueCostUsd(writer, million, 0)).toBeCloseTo(1.5);
    expect(catalogueCostUsd(writer, 0, million)).toBeCloseTo(7.5);
    expect(reservationCostUsd(writer, 3000, 4096)).toBeLessThan(
      reservationCostUsd('unknown/model', 3000, 4096),
    );
  });

  it('never prices a media model by tokens', () => {
    expect(catalogueCostUsd('prunaai/p-video', 1000, 1000)).toBeNull();
  });

  it('reserves the repair retry as well as the first attempt', () => {
    const single = catalogueCostUsd(CHEAP_MODEL, 1000, 1000);
    const reserved = reservationCostUsd(CHEAP_MODEL, 1000, 1000);

    expect(single).not.toBeNull();
    // Two prompts, the rejected answer echoed back, and two completions.
    expect(reserved).toBeCloseTo(
      catalogueCostUsd(CHEAP_MODEL, 3000, 2000) ?? 0,
    );
  });

  it('bounds prompt tokens by UTF-8 bytes, so non-Latin text is not undercounted', () => {
    expect(upperBoundTokens('abcd')).toBe(4);
    expect(upperBoundTokens('日本語')).toBe(9);
  });

  it('reserves an unpriced model at the priciest catalogue rate', () => {
    const unknown = reservationCostUsd('unknown/model', 1000, 1000);
    const cheap = reservationCostUsd(CHEAP_MODEL, 1000, 1000);

    expect(unknown).toBeGreaterThan(cheap);
  });
});
