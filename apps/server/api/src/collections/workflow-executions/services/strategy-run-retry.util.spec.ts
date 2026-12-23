import type { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { reopenStrategyRun } from '@api/collections/workflow-executions/services/strategy-run-retry.util';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it } from 'vitest';

/** A failed agent turn, and limits that leave `remaining` credits. */
function failedRun(input: {
  budget?: number;
  charged: number;
  remaining: number;
}) {
  const row: Record<string, unknown> = {
    canonicalId: 'agent.turn.execute',
    result: {
      inputValues: { request: { creditBudget: input.budget } },
      metadata: { source: 'proactive' },
    },
    status: 'FAILED',
    strategyId: 'strategy',
  };
  const prisma = asPrismaService({
    $queryRaw: async () => [{ allocated: 0, charged: input.charged }],
    workflowExecution: {
      findFirst: async () => row,
      updateMany: async ({
        data,
        where,
      }: {
        data: Record<string, unknown>;
        where: { status: string };
      }) => {
        if (row.status !== where.status) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
  });
  const spend = {
    startWithinLimits: async (request: {
      requestedCredits?: number;
      start: (creditBudget?: number) => Promise<boolean>;
    }) =>
      request.start(
        Math.min(request.requestedCredits ?? input.remaining, input.remaining),
      ),
  } as unknown as AgentStrategySpendService;
  return { reopen: () => reopenStrategyRun(prisma, spend, 'org', 'run'), row };
}

describe('reopenStrategyRun', () => {
  it.each([
    // The run charged 15 of 40; the limits leave plenty.
    { budget: 40, charged: 15, remaining: 100, retryCreditAllowance: 40 },
    // The limits leave 10, so it may end at 25.
    { budget: 40, charged: 15, remaining: 10, retryCreditAllowance: 25 },
    { budget: undefined, charged: 5, remaining: 30, retryCreditAllowance: 35 },
  ])(
    'lets a retry of $budget credits charge $retryCreditAllowance in all when $remaining are left',
    async ({ retryCreditAllowance, ...input }) => {
      const { reopen, row } = failedRun(input);

      await expect(reopen()).resolves.toBe(true);

      expect(row).toMatchObject({
        result: { metadata: { retryCreditAllowance, source: 'proactive' } },
        status: 'RUNNING',
      });
      // A second retry finds it running.
      await expect(reopen()).resolves.toBe(false);
    },
  );

  it('refuses a run that used up its own budget', async () => {
    const { reopen, row } = failedRun({
      budget: 40,
      charged: 40,
      remaining: 100,
    });

    await expect(reopen()).rejects.toMatchObject({ limit: 'run' });
    expect(row.status).toBe('FAILED');
  });
});
