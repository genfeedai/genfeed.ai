import type { WorkCharge } from '@api/collections/credits/interfaces/work-charge.interface';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';
import { ActivitySource } from '@genfeedai/contracts';

const charge: WorkCharge = {
  credits: 8,
  description: 'Managed inference image',
  organizationId: 'org_1',
  source: ActivitySource.IMAGE_GENERATION,
  userId: 'user_1',
  workloadId: 'work_1',
  workloadType: 'managed-inference',
};

describe('WorkChargeService', () => {
  it('reports what a finished run was charged', async () => {
    const ledger = createStepChargeLedger({ balance: 20 });

    await expect(
      ledger.workCharge.runCharged(charge, async () => 'image'),
    ).resolves.toEqual({ chargedCredits: 8, result: 'image' });
    expect(ledger.balance()).toBe(12);
  });

  it('reports nothing taken for work that was already paid for', async () => {
    const ledger = createStepChargeLedger({ balance: 20 });
    await ledger.workCharge.run(charge, async () => 'image');

    await expect(
      ledger.workCharge.runCharged(charge, async () => 'image again'),
    ).resolves.toEqual({ chargedCredits: 0, result: 'image again' });
    expect(ledger.charges).toEqual([8]);
  });

  it('keeps what finished work owes when its charge cannot be settled', async () => {
    const ledger = createStepChargeLedger({
      balance: 20,
      settleError: new Error('wallet unavailable'),
    });

    await expect(
      ledger.workCharge.runCharged(charge, async () => 'image'),
    ).resolves.toEqual({ chargedCredits: 0, result: 'image' });

    expect(ledger.charges).toEqual([]);
    // The hold stays, carrying the charge for the expiry sweep to take once.
    expect(ledger.heldCredits()).toBe(8);
    expect(ledger.owedSettlements()).toEqual({
      'hold-1': {
        actualCredits: 8,
        actorUserId: 'user_1',
        description: 'Managed inference image',
        settlementIdempotencyKey: 'managed-inference:work_1:settled',
        source: ActivitySource.IMAGE_GENERATION,
      },
    });
    expect(ledger.errors).toEqual([
      'WorkChargeService could not settle finished work',
    ]);
  });

  it('keeps only the priced part of a hold as owed', async () => {
    const ledger = createStepChargeLedger({
      balance: 20,
      settleError: new Error('wallet unavailable'),
    });

    await expect(
      ledger.workCharge.runPriced(
        { ...charge, brandId: 'brand_1' },
        async () => 'short copy',
        () => 3,
      ),
    ).resolves.toBe('short copy');

    expect(ledger.owedSettlements()['hold-1']).toMatchObject({
      actualCredits: 3,
      brandId: 'brand_1',
    });
  });
});
