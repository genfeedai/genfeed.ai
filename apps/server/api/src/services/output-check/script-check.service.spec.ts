import {
  type ScriptCheckInput,
  ScriptCheckService,
} from '@api/services/output-check/script-check.service';
import { describe, expect, it, vi } from 'vitest';

const answers = {
  isAboutTopic: true,
  isCallToActionIncluded: null,
  isRightProduct: null,
  unsupportedClaims: [] as string[],
};

function build(
  options: { answer?: () => Promise<typeof answers>; brief?: unknown } = {},
) {
  const completeStructured = vi.fn(
    async (
      params: { onAttempt: (response: unknown) => void },
      _organizationId: string,
      _context: unknown,
    ) => {
      params.onAttempt({ usage: { cost: 0.0014 } });
      return options.answer ? options.answer() : answers;
    },
  );
  const resolveTextBrief = vi.fn(async (_params: unknown) =>
    options.brief === undefined ? { guardrails: [] } : options.brief,
  );
  const service = new ScriptCheckService(
    { formatBrief: () => 'The brief.', resolveTextBrief } as never,
    { completeStructured } as never,
    { warn: vi.fn() } as never,
  );
  const check = (input: Partial<ScriptCheckInput> = {}) =>
    service.check({
      brandId: 'brand-1',
      organizationId: 'org-1',
      script: 'Our mug keeps tea hot for 40 hours.',
      topic: 'the mug',
      userId: 'operator-1',
      ...input,
    });
  return { check, completeStructured, resolveTextBrief };
}

describe('ScriptCheckService', () => {
  it('gives the price in dollars and spends nothing until it is accepted', async () => {
    const { check, completeStructured, resolveTextBrief } = build();
    const report = await check();

    expect(report.state).toBe('unavailable');
    expect(report.paid).toMatchObject({ spentUsd: null, state: 'not_started' });
    expect(report.paid?.expectedCostUsd).toBeGreaterThan(0);
    expect(report.paid?.maximumCostUsd).toBeGreaterThan(
      report.paid?.expectedCostUsd ?? 0,
    );
    expect(completeStructured).not.toHaveBeenCalled();
    // Searching the brand's knowledge calls a paid model.
    expect(resolveTextBrief.mock.calls[0]?.[0]).toMatchObject({
      includeContentMemory: false,
    });
  });

  it('does not start for an amount below the highest possible cost', async () => {
    const { check, completeStructured } = build();
    const maximum = (await check()).paid?.maximumCostUsd ?? 0;

    const report = await check({ acceptedCostUsd: maximum - 0.000001 });

    expect(report.paid?.state).toBe('not_started');
    expect(completeStructured).not.toHaveBeenCalled();
  });

  it('asks once on the key of Genfeed when the price is accepted', async () => {
    const { check, completeStructured } = build({
      answer: async () => ({
        ...answers,
        unsupportedClaims: ['hot for 40 hours'],
      }),
    });
    const maximum = (await check()).paid?.maximumCostUsd;

    const report = await check({ acceptedCostUsd: maximum });

    expect(completeStructured).toHaveBeenCalledTimes(1);
    expect(completeStructured.mock.calls[0]?.[2]).toMatchObject({
      isPlatformPaid: true,
    });
    expect(report).toMatchObject({
      failures: [{ code: 'unsupported_claim' }],
      paid: { spentUsd: 0.0014, state: 'done' },
      state: 'failed',
    });
  });

  it('reports free findings without the paid part', async () => {
    const { check } = build();
    const report = await check({ durationSeconds: 60 });
    expect(report).toMatchObject({
      failures: [{ code: 'too_short' }],
      paid: { state: 'not_started' },
      state: 'failed',
    });
  });

  it('says what a failed paid check cost', async () => {
    const { check } = build({
      answer: async () => {
        throw new Error('no answer');
      },
    });
    expect(await check({ acceptedCostUsd: 1 })).toMatchObject({
      failures: [],
      paid: { spentUsd: 0.0014, state: 'unavailable' },
      state: 'unavailable',
    });
  });

  it.each([null, { guardrails: [], receipts: { fallback: 'default_packs' } }])(
    'refuses to judge a script without the rules of its brand',
    async (brief) => {
      const { check, completeStructured } = build({ brief });
      await expect(check({ acceptedCostUsd: 1 })).rejects.toThrow(
        'rules of this brand could not be read',
      );
      expect(completeStructured).not.toHaveBeenCalled();
    },
  );
});
