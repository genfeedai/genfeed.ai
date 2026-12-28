import {
  type ScriptCheckInput,
  ScriptCheckService,
} from '@api/services/output-check/script-check.service';
import type { ScriptAnswers } from '@api/services/output-check/script-check.util';
import { describe, expect, it, vi } from 'vitest';

const GOOD: ScriptAnswers = {
  isAboutTopic: true,
  isCallToActionIncluded: null,
  isRightProduct: true,
  unsupportedClaims: [],
};
const DRAFT = 'We cure every cold. Buy the red bike today.';
const REWRITE = 'Ride the red bike today.';

const input = (
  overrides: Partial<ScriptCheckInput> = {},
): ScriptCheckInput => ({
  brandId: 'brand-1',
  brief: { guardrails: ['Never claim: cure every cold.'], text: 'BRIEF' },
  draft: { content: DRAFT, isCutOff: false },
  messages: [{ content: 'Write a script about: bikes', role: 'user' }],
  organizationId: 'org-1',
  request: { topic: 'bikes' },
  userId: 'user-1',
  ...overrides,
});
const clean = input({ draft: { content: REWRITE, isCutOff: false } });

function setup(
  options: {
    answers?: Array<ScriptAnswers | Error>;
    hasBudget?: boolean | boolean[];
    isEnabled?: boolean;
    rewrite?: string | Error;
  } = {},
) {
  const answers = [...(options.answers ?? [GOOD, GOOD])];
  const budgetAnswers = Array.isArray(options.hasBudget)
    ? [...options.hasBudget]
    : undefined;
  const ledger = { reserved: 0, settled: 0 };
  const budget = {
    reserve: vi.fn(async (_org: string, micros: number) => {
      const isGranted = budgetAnswers
        ? budgetAnswers.shift()
        : (options.hasBudget ?? true);
      if (!isGranted) return null;
      ledger.reserved += micros;
      return { keys: ['day'], micros };
    }),
    settle: vi.fn(async (_reservation: unknown, micros: number) => {
      ledger.settled += micros;
    }),
  };
  const llm = {
    chatCompletion: vi.fn(async () => {
      const rewrite = options.rewrite ?? REWRITE;
      if (rewrite instanceof Error) throw rewrite;
      return {
        choices: [{ finish_reason: 'stop', message: { content: rewrite } }],
        usage: { cost: 0.02 },
      };
    }),
    completeStructured: vi.fn(
      async (params: { onAttempt: (response: unknown) => void }) => {
        const answer = answers.shift() ?? GOOD;
        if (answer instanceof Error) throw answer;
        params.onAttempt({ usage: { cost: 0.001 } });
        return answer;
      },
    ),
  };
  const analytics = { capture: vi.fn().mockResolvedValue(undefined) };
  const service = new ScriptCheckService(
    {
      organizationSetting: {
        findFirst: vi.fn().mockResolvedValue({
          isVerifyScriptEnabled: options.isEnabled ?? true,
        }),
      },
    } as never,
    llm as never,
    budget as never,
    analytics as never,
    { warn: vi.fn() } as never,
  );
  const recorded = () => analytics.capture.mock.calls[0][0].properties;
  return { ledger, llm, recorded, service };
}

describe('ScriptCheckService', () => {
  it('passes a good script without rewriting it', async () => {
    const { llm, service } = setup();
    expect(await service.checkAndRepair(clean)).toEqual({
      check: { failures: [], state: 'passed' },
      content: REWRITE,
    });
    expect(llm.chatCompletion).not.toHaveBeenCalled();
  });

  it('rewrites a failed script once, telling the writer what was wrong', async () => {
    const { llm, recorded, service } = setup();
    expect(await service.checkAndRepair(input())).toEqual({
      check: { failures: [], state: 'repaired' },
      content: REWRITE,
      rewriteModel: expect.any(String),
    });
    const [params] = llm.chatCompletion.mock.calls[0] as never as [
      { messages: Array<{ content: string }> },
    ];
    expect(params.messages.at(-1)?.content).toContain('cure every cold');
    expect(recorded()).toMatchObject({
      failure_codes: ['banned_wording'],
      state: 'repaired',
    });
  });

  it('never rewrites twice, and keeps the original when the rewrite fails too', async () => {
    const { llm, service } = setup({ rewrite: 'We still cure every cold.' });
    expect(await service.checkAndRepair(input())).toEqual({
      check: {
        failures: [
          { code: 'banned_wording', detail: expect.stringContaining('cure') },
        ],
        state: 'failed',
      },
      content: DRAFT,
    });
    expect(llm.chatCompletion).toHaveBeenCalledTimes(1);
    expect(llm.completeStructured).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['throws', new Error('provider down')],
    ['comes back empty', '  '],
  ])('keeps the original when the rewrite %s', async (_name, rewrite) => {
    const { llm, service } = setup({ rewrite });
    expect(await service.checkAndRepair(input())).toMatchObject({
      check: { state: 'failed' },
      content: DRAFT,
    });
    expect(llm.chatCompletion).toHaveBeenCalledTimes(1);
  });

  it('keeps the original when the rewrite could not be checked', async () => {
    const { service } = setup({ answers: [GOOD, new Error('timeout')] });
    expect(await service.checkAndRepair(input())).toMatchObject({
      check: { state: 'failed' },
      content: DRAFT,
    });
  });

  it('does not rewrite because the check itself was unavailable', async () => {
    const { llm, service } = setup({ answers: [new Error('timeout')] });
    expect(await service.checkAndRepair(clean)).toEqual({
      check: { failures: [], state: 'unavailable' },
      content: REWRITE,
    });
    expect(llm.chatCompletion).not.toHaveBeenCalled();
  });

  it('makes no paid call when the daily money is used up', async () => {
    const { llm, service } = setup({ hasBudget: false });
    expect(await service.checkAndRepair(input())).toMatchObject({
      check: { state: 'failed' },
      content: DRAFT,
    });
    expect(llm.completeStructured).not.toHaveBeenCalled();
    expect(llm.chatCompletion).not.toHaveBeenCalled();
  });

  it('does nothing when the organization switched the check off', async () => {
    const { ledger, llm, recorded, service } = setup({ isEnabled: false });
    expect(await service.checkAndRepair(input())).toEqual({
      check: { failures: [], state: 'skipped' },
      content: DRAFT,
    });
    expect(llm.completeStructured).not.toHaveBeenCalled();
    expect(ledger.reserved).toBe(0);
    expect(recorded()).toMatchObject({ cost_micros: 0, state: 'skipped' });
  });

  it('only records in observe mode, whatever it finds', async () => {
    const { llm, recorded, service } = setup();
    await expect(service.observe(input())).resolves.toBeUndefined();
    expect(llm.chatCompletion).not.toHaveBeenCalled();
    expect(recorded()).toMatchObject({
      failure_codes: ['banned_wording'],
      mode: 'observe',
      state: 'failed',
    });
    expect(JSON.stringify(recorded())).not.toContain('cold');
  });

  it('has Genfeed pay for every call', async () => {
    const { llm, service } = setup();
    await service.checkAndRepair(input());
    const contexts = [
      ...llm.chatCompletion.mock.calls,
      ...llm.completeStructured.mock.calls,
    ].map((call) => (call as unknown[])[2]);
    expect(contexts).toHaveLength(3);
    for (const context of contexts)
      expect(context).toMatchObject({ isPlatformPaid: true });
  });

  it('settles real costs, and the full reservation for a call that failed', async () => {
    const paid = setup();
    await paid.service.checkAndRepair(input());
    expect(paid.ledger.settled).toBe(22_000);
    expect(paid.recorded()).toMatchObject({ cost_micros: 22_000 });

    const failed = setup({ answers: [new Error('timeout')] });
    await failed.service.checkAndRepair(clean);
    expect(failed.ledger.reserved).toBeGreaterThan(0);
    expect(failed.ledger.settled).toBe(failed.ledger.reserved);
  });
});
