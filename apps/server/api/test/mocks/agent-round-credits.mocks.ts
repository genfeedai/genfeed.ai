import type { AgentReplySettlement } from '@api/collections/credits/services/credit-agent-round.util';
import type { CreditReservationAdmission } from '@api/collections/credits/services/credit-reservation.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { vi } from 'vitest';

/** Model the two commit points used by the loops. PostgreSQL tests exercise the real locks. */
export function mockAgentRoundCredits(execution: { status: string }) {
  const settledAmounts: number[] = [];
  const tx = asPrismaService({
    workflowExecution: {
      updateMany: async () => ({
        count: execution.status === 'RUNNING' ? 1 : 0,
      }),
    },
  });
  return {
    settledAmounts,
    getOrganizationCreditsBalance: vi.fn().mockResolvedValue(90),
    releaseReservation: vi.fn(),
    reserveCredits: vi.fn().mockResolvedValue({ id: 'reservation' }),
    settleReservation: vi.fn(
      async (
        input: { actualAmount: number },
        admission?: CreditReservationAdmission | AgentReplySettlement,
      ) => {
        if (typeof admission === 'object') {
          await admission.lockRun(tx);
          await admission.write(tx, 90);
        } else {
          await admission?.(tx);
        }
        settledAmounts.push(input.actualAmount);
        return { available: 90 };
      },
    ),
  };
}
