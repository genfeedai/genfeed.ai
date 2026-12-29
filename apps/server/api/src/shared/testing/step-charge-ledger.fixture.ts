import type {
  OwedSettlement,
  RecordOwedSettlementInput,
} from '@api/collections/credits/interfaces/owed-settlement.interface';
import type { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { WorkChargeService } from '@api/collections/credits/services/work-charge.service';
import { WorkflowStepChargeService } from '@api/collections/workflows/services/workflow-step-charge.service';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { CreditReservationStatus } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';

/**
 * The real step-charge service over an in-memory balance, so a test can read
 * what was charged, what is still held and what came back.
 */
export function createStepChargeLedger(
  options: { balance?: number; settleError?: Error } = {},
) {
  let balance = options.balance ?? 100;
  let holdCount = 0;
  const charges: number[] = [];
  const holds = new Map<string, number>();
  const outputs = new Map<string, number>();
  const errors: string[] = [];
  const intents = new Map<string, string | undefined>();
  const workloads: {
    id: string;
    isSettled: boolean;
    workloadId: string;
    workloadType: string;
  }[] = [];
  const settlementKeys = new Set<string>();
  const owed = new Map<string, OwedSettlement>();

  const available = () => {
    const held = [...holds.values(), ...outputs.values()];
    return balance - held.reduce((sum, credits) => sum + credits, 0);
  };

  const hold = (amount: number) => {
    if (available() < amount) {
      throw new BusinessLogicException(
        'Insufficient credits',
        undefined,
        'INSUFFICIENT_CREDITS',
      );
    }
    holdCount += 1;
    const id = `hold-${holdCount}`;
    holds.set(id, amount);
    return { amount, id };
  };

  const credits = {
    findReservationForWorkload: async (params: {
      workloadId: string;
      workloadType: string;
    }) => {
      const latest = workloads
        .filter(
          ({ workloadId, workloadType }) =>
            workloadId === params.workloadId &&
            workloadType === params.workloadType,
        )
        .at(-1);
      if (!latest) return null;
      return {
        id: latest.id,
        status: latest.isSettled
          ? CreditReservationStatus.SETTLED
          : CreditReservationStatus.RESERVED,
      };
    },
    getOrganizationCreditsBalance: async () => available(),
    releaseReservation: async (params: { reservationId: string }) => {
      holds.delete(params.reservationId);
    },
    reserveCredits: async (params: {
      amount: number;
      workloadId: string;
      workloadType: string;
    }) => {
      const held = hold(params.amount);
      workloads.push({
        id: held.id,
        isSettled: false,
        workloadId: params.workloadId,
        workloadType: params.workloadType,
      });
      return held;
    },
    settleReservation: async (params: {
      actualAmount: number;
      reservationId: string;
      settlementIdempotencyKey?: string;
    }) => {
      if (options.settleError) throw options.settleError;
      const key = params.settlementIdempotencyKey;
      // The ledger's unique index on the transaction key.
      if (key && settlementKeys.has(key)) {
        throw Object.assign(new Error('Unique constraint'), { code: 'P2002' });
      }
      if (!holds.delete(params.reservationId)) return;
      if (key) settlementKeys.add(key);
      for (const workload of workloads) {
        if (workload.id === params.reservationId) workload.isSettled = true;
      }
      balance -= params.actualAmount;
      charges.push(params.actualAmount);
    },
  } as unknown as CreditsUtilsService;

  const billing = {
    bindOutput: async (
      request: { id: string },
      output: {
        credits: number;
        ingredientId: string;
        submissionIntentProvider?: string;
      },
    ) => {
      const pool = holds.get(request.id) ?? 0;
      if (pool < output.credits) throw new Error('Nothing left to bind');
      holds.set(request.id, pool - output.credits);
      outputs.set(output.ingredientId, output.credits);
      intents.set(output.ingredientId, output.submissionIntentProvider);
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

  const reservations = {
    recordOwedSettlement: async (params: RecordOwedSettlementInput) => {
      if (!holds.has(params.reservationId)) return false;
      owed.set(params.reservationId, params.owed);
      return true;
    },
  } as unknown as CreditReservationService;

  const workCharge = new WorkChargeService(credits, reservations, logger);

  return {
    balance: () => balance,
    charges,
    errors,
    heldCredits: () =>
      [...holds.values()].reduce((sum, amount) => sum + amount, 0),
    /** What finished work still owes, by the hold that keeps it. */
    owedSettlements: () => Object.fromEntries(owed),
    /** The provider a bound output waits for, so recovery asks it first. */
    outputIntent: (ingredientId: string) => intents.get(ingredientId),
    /** Credits held for outputs whose provider has not called back yet. */
    outputHolds: () => Object.fromEntries(outputs),
    stepCharge: new WorkflowStepChargeService(billing, workCharge, logger),
    topUp: (amount: number) => {
      balance += amount;
    },
    workCharge,
  };
}
