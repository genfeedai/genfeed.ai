import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';
import { describe, expect, it } from 'vitest';

const scope = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  userId: 'user-1',
};

describe('WorkflowStepChargeService', () => {
  it.each([
    ['iterativeSeoRefine', 15],
    ['talkingHeadScript', 3],
    ['textToSpeech', 3],
  ] as const)('charges a finished %s once, at %i', async (actionId, price) => {
    const ledger = createStepChargeLedger();

    const result = await ledger.stepCharge.run(actionId, scope, async () => {
      expect(ledger.heldCredits()).toBe(price);
      expect(ledger.charges).toEqual([]);
      return 'output';
    });

    expect(result).toBe('output');
    expect(ledger.charges).toEqual([price]);
    expect(ledger.heldCredits()).toBe(0);
  });

  it('gives the hold back when the step fails, and charges the retry once', async () => {
    const ledger = createStepChargeLedger();
    const fail = async () => {
      throw new Error('provider down');
    };

    await expect(
      ledger.stepCharge.run('textToSpeech', scope, fail),
    ).rejects.toThrow('provider down');
    expect(ledger.charges).toEqual([]);
    expect(ledger.heldCredits()).toBe(0);

    await ledger.stepCharge.run('textToSpeech', scope, async () => 'audio');
    expect(ledger.balance()).toBe(97);
  });

  it('does not run a step the balance cannot cover', async () => {
    const ledger = createStepChargeLedger({ balance: 14 });
    let hasRun = false;

    await expect(
      ledger.stepCharge.run('iterativeSeoRefine', scope, async () => {
        hasRun = true;
      }),
    ).rejects.toThrow('INSUFFICIENT_CREDITS');
    expect(hasRun).toBe(false);
  });

  it('keeps a finished output when the charge cannot be settled', async () => {
    const ledger = createStepChargeLedger({
      settleError: new Error('ledger down'),
    });

    await expect(
      ledger.stepCharge.run('talkingHeadScript', scope, async () => 'script'),
    ).resolves.toBe('script');
    expect(ledger.errors).toHaveLength(1);
    expect(ledger.heldCredits()).toBe(3);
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
    expect(ledger.heldCredits()).toBe(0);

    await funding.reject('output-1');
    expect(ledger.outputHolds()).toEqual({});
  });
});
