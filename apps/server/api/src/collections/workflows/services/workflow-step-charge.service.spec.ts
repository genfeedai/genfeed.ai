import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';
import { ActivitySource, ByokProvider } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

const scope = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  userId: 'user-1',
};
const stepRun = { ...scope, executionId: 'execution-1', nodeId: 'step-1' };

describe('WorkflowStepChargeService', () => {
  it.each([
    ['iterativeSeoRefine', 15],
    ['talkingHeadScript', 3],
  ] as const)('charges a finished %s once, at %i', async (actionId, price) => {
    const ledger = createStepChargeLedger();

    const result = await ledger.stepCharge.run(actionId, stepRun, async () => {
      expect(ledger.heldCredits()).toBe(price);
      expect(ledger.charges).toEqual([]);
      return 'output';
    });

    expect(result).toBe('output');
    expect(ledger.charges).toEqual([price]);
    expect(ledger.heldCredits()).toBe(0);
  });

  it('holds and charges speech at the price of its text', async () => {
    const ledger = createStepChargeLedger();

    await ledger.stepCharge.runSpeech(stepRun, 41, async () => {
      expect(ledger.heldCredits()).toBe(41);
      expect(ledger.charges).toEqual([]);
    });

    expect(ledger.charges).toEqual([41]);
    expect(ledger.heldCredits()).toBe(0);
  });

  it('gives the hold back when the step fails, and charges the retry once', async () => {
    const ledger = createStepChargeLedger();
    const fail = async () => {
      throw new Error('provider down');
    };

    await expect(ledger.stepCharge.runSpeech(stepRun, 3, fail)).rejects.toThrow(
      'provider down',
    );
    expect(ledger.charges).toEqual([]);
    expect(ledger.heldCredits()).toBe(0);

    await ledger.stepCharge.runSpeech(stepRun, 3, async () => 'audio');
    expect(ledger.balance()).toBe(97);
  });

  it('does not run a step the balance cannot cover', async () => {
    const ledger = createStepChargeLedger({ balance: 14 });
    let hasRun = false;

    await expect(
      ledger.stepCharge.run('iterativeSeoRefine', stepRun, async () => {
        hasRun = true;
      }),
    ).rejects.toThrow('Insufficient credits: 15 required, 14 available');
    expect(hasRun).toBe(false);
  });

  it('keeps a finished output when the charge cannot be settled', async () => {
    const ledger = createStepChargeLedger({
      settleError: new Error('ledger down'),
    });

    await expect(
      ledger.stepCharge.run('talkingHeadScript', stepRun, async () => 'script'),
    ).resolves.toBe('script');
    expect(ledger.errors).toHaveLength(1);
    expect(ledger.heldCredits()).toBe(3);
  });

  it('runs a step again without charging when the same run already paid', async () => {
    const ledger = createStepChargeLedger({ balance: 15 });
    const run = (output: string) =>
      ledger.stepCharge.run('iterativeSeoRefine', stepRun, async () => output);

    await run('first');
    await expect(run('second')).resolves.toBe('second');
    expect(ledger.charges).toEqual([15]);
  });

  it('charges once when two workers finish the same step', async () => {
    const ledger = createStepChargeLedger();
    let finishFirst = () => {};
    const first = ledger.stepCharge.run(
      'talkingHeadScript',
      stepRun,
      () =>
        new Promise<string>((resolve) => {
          finishFirst = () => resolve('first');
        }),
    );
    await vi.waitFor(() => expect(ledger.heldCredits()).toBe(3));
    await ledger.stepCharge.run(
      'talkingHeadScript',
      stepRun,
      async () => 'second',
    );
    finishFirst();

    await expect(first).resolves.toBe('first');
    expect(ledger.charges).toEqual([3]);
    expect(ledger.heldCredits()).toBe(0);
    expect(ledger.errors).toEqual([]);
  });

  it('charges the next run, and another step of the same run', async () => {
    const ledger = createStepChargeLedger();
    for (const target of [
      stepRun,
      { ...stepRun, executionId: 'execution-2' },
      { ...stepRun, nodeId: 'step-2' },
    ]) {
      await ledger.stepCharge.runSpeech(target, 3, async () => 'audio');
    }
    expect(ledger.charges).toEqual([3, 3, 3]);
  });

  it('is not free because other work with the same run key already paid', async () => {
    const ledger = createStepChargeLedger();

    await ledger.workCharge.run(
      {
        ...scope,
        credits: 2,
        description: 'Skill',
        source: ActivitySource.SCRIPT,
        workloadId: `${stepRun.executionId}:${stepRun.nodeId}`,
        workloadType: 'skill:content-writing',
      },
      async () => 'post',
    );
    await ledger.stepCharge.runSpeech(stepRun, 3, async () => 'audio');

    expect(ledger.charges).toEqual([2, 3]);
  });

  it('holds a reframe on its output until the provider answers', async () => {
    const ledger = createStepChargeLedger();
    const funding = await ledger.stepCharge.fundReframe({
      ...scope,
      isVideo: true,
    });

    await funding.bind('output-1');
    await funding.releasePool();
    expect(ledger.outputHolds()).toEqual({ 'output-1': 3 });
    expect(ledger.outputIntent('output-1')).toBe(ByokProvider.REPLICATE);
    expect(ledger.heldCredits()).toBe(0);

    await funding.reject('output-1');
    expect(ledger.outputHolds()).toEqual({});
  });
});
