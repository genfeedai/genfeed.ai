import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

/** An agent with `limit` a day, `spent` settled and one run holding `held`. */
function readState(input: { held: number; limit: number; spent: number }) {
  const service = new AgentStrategySpendService(
    asPrismaService({
      agentStrategy: {
        findFirst: async () => ({
          config: { dailyCreditBudget: input.limit },
        }),
      },
      creditReservation: { findMany: async () => [] },
      creditTransaction: {
        findMany: async ({ where }: { where: { metadata?: unknown } }) =>
          where.metadata && input.spent > 0
            ? [
                {
                  amount: input.spent,
                  category: 'deduct',
                  id: 'charge-1',
                  workflowExecutionId: null,
                },
              ]
            : [],
      },
      organizationSetting: { findFirst: async () => null },
      workflowExecution: {
        findMany: async () =>
          input.held > 0
            ? [
                {
                  id: 'run-1',
                  result: {
                    inputValues: { request: { creditBudget: input.held } },
                  },
                },
              ]
            : [],
      },
    }),
    { get: () => undefined },
  );
  return service.readCreditState('org-1', 'strategy-1');
}

describe("an agent's credits for one more run (#14337)", () => {
  it.each([
    ['free', 'something is left', { held: 10, limit: 40, spent: 20 }],
    ['free', 'the agent has no limit', { held: 10, limit: 0, spent: 20 }],
    [
      'held',
      'a run in progress may still spend',
      {
        held: 20,
        limit: 40,
        spent: 20,
      },
    ],
    [
      'used_up',
      'settled spend reached the limit',
      {
        held: 5,
        limit: 40,
        spent: 40,
      },
    ],
  ])('are %s when %s', async (expected, _why, input) => {
    await expect(readState(input)).resolves.toBe(expected);
  });
});
