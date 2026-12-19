import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { WorkflowStepChargeService } from '@api/collections/workflows/services/workflow-step-charge.service';
import { createMockLogger } from '@libs/logger/logger.mock';

/**
 * The real step-charge service over an in-memory balance, so a test can read
 * what was charged, what is still held and what came back.
 */
export function createStepChargeLedger(
  options: { balance?: number; settleError?: Error } = {},
) {
  let balance = options.balance ?? 100;
  const charges: number[] = [];
  const holds = new Map<string, number>();
  const outputs = new Map<string, number>();
  const errors: string[] = [];

  const hold = (amount: number) => {
    const held = [...holds.values(), ...outputs.values()];
    if (balance - held.reduce((sum, credits) => sum + credits, 0) < amount) {
      throw new Error('INSUFFICIENT_CREDITS');
    }
    const id = `hold-${holds.size + charges.length + 1}`;
    holds.set(id, amount);
    return { amount, id };
  };

  const credits = {
    releaseReservation: async (params: { reservationId: string }) => {
      holds.delete(params.reservationId);
    },
    reserveCredits: async (params: { amount: number }) => hold(params.amount),
    settleReservation: async (params: {
      actualAmount: number;
      reservationId: string;
    }) => {
      if (options.settleError) throw options.settleError;
      if (!holds.delete(params.reservationId)) return;
      balance -= params.actualAmount;
      charges.push(params.actualAmount);
    },
  } as unknown as CreditsUtilsService;

  const billing = {
    bindOutput: async (
      request: { id: string },
      output: { credits: number; ingredientId: string },
    ) => {
      const pool = holds.get(request.id) ?? 0;
      if (pool < output.credits) throw new Error('Nothing left to bind');
      holds.set(request.id, pool - output.credits);
      outputs.set(output.ingredientId, output.credits);
    },
    holdForService: async (params: { credits: number }) => hold(params.credits),
    releaseOutput: async (ingredientId: string) => {
      outputs.delete(ingredientId);
    },
    releasePool: async (request: { id: string }) => {
      holds.delete(request.id);
    },
  } as unknown as GenerationBillingService;

  const logger = createMockLogger({
    error: (message: unknown) => {
      errors.push(String(message));
    },
  });

  return {
    balance: () => balance,
    charges,
    errors,
    heldCredits: () =>
      [...holds.values()].reduce((sum, amount) => sum + amount, 0),
    /** Credits held for outputs whose provider has not called back yet. */
    outputHolds: () => Object.fromEntries(outputs),
    stepCharge: new WorkflowStepChargeService(credits, billing, logger),
  };
}
