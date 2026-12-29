import type {
  CreditReservationAdmission,
  CreditReservationService,
} from '@api/collections/credits/services/credit-reservation.service';
import {
  AGENT_LLM_ROUND_WORKLOAD_TYPE,
  type DeductCreditsCoreInput,
} from '@api/collections/credits/services/credit-transaction-options';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import { AGENT_MAX_TOOL_ROUNDS } from '@api/services/agent-orchestrator/constants/agent-credit-costs.constant';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { CreditReservationStatus } from '@genfeedai/contracts';
import type {
  ICreditWalletSnapshot,
  ISettleCreditReservationInput,
} from '@genfeedai/contracts/interfaces/billing';
import { traced } from '@libs/tracing/traced';

export interface AgentReplySettlement {
  lockRun: CreditReservationAdmission;
  overflow?: DeductCreditsCoreInput;
  write: (tx: PrismaTransactionClient, available: number) => Promise<void>;
}

export type DeductOverflow = (
  input: DeductCreditsCoreInput,
  tx: PrismaTransactionClient,
) => Promise<ICreditWalletSnapshot>;

/** Stop owns the execution lock. Publish the restored balance only after commit. */
export const releaseAgentRoundHolds = traced(
  'releaseAgentRoundHolds',
  async (
    reservations: CreditReservationService,
    tx: PrismaTransactionClient,
    organizationId: string,
    executionId: string,
    publish: () => Promise<void>,
  ) => {
    const holds = await tx.creditReservation.findMany({
      // A run has one key per tool round and at most one planning key.
      // Redelivery reuses those same reservation keys.
      take: AGENT_MAX_TOOL_ROUNDS + 1,
      orderBy: { id: 'asc' },
      select: { id: true },
      where: scopedWhere(organizationId, {
        workloadType: AGENT_LLM_ROUND_WORKLOAD_TYPE,
        workloadId: executionId,
        status: CreditReservationStatus.RESERVED,
      }),
    });
    if (!holds.length) return;
    for (const { id: reservationId } of holds) {
      const input = { organizationId, reservationId };
      await reservations.releaseInTransaction(input, tx);
    }
    return publish;
  },
);

export const settleAgentReply = traced(
  'settleAgentReply',
  async (
    reservations: CreditReservationService,
    input: ISettleCreditReservationInput,
    { lockRun, overflow, write }: AgentReplySettlement,
    deduct: DeductOverflow,
  ) => {
    // Stop competes for the same execution lock. Retry only database work.
    return reservations.runSerializable('reservation.settle', async (tx) => {
      await lockRun(tx);
      // Both an exact hold and a larger bill settle the same capped amount.
      // A more expensive redelivery must never add overflow to a saved reply.
      const chargeOverflow =
        overflow &&
        input.reservationId &&
        (await tx.creditReservation.findFirst({
          where: scopedWhere(input.organizationId, {
            id: input.reservationId,
            status: CreditReservationStatus.RESERVED,
            workloadType: AGENT_LLM_ROUND_WORKLOAD_TYPE,
          }),
          select: { id: true },
        }));
      const wallet = await reservations.settleInTransaction(input, tx);
      const final =
        overflow && chargeOverflow ? await deduct(overflow, tx) : wallet;
      await write(tx, final.available);
      return final;
    });
  },
);
