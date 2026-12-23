import type { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import type { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { AgentCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import { AgentEventRunService } from '@api/services/agent-event-run/agent-event-run.service';
import type { AgentRuntimeService } from '@api/services/agent-runtime/agent-runtime.service';
import { AgentEventRunStatus } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

type ClaimRow = { claimedAt: Date; id: string; status: AgentEventRunStatus };

/** A table where another delivery commits `winner` just before our insert. */
function serviceLosingTheInsert(
  error: Error,
  winner: ClaimRow,
  day: { hasCredit: boolean; isTakenAtStart?: boolean } = { hasCredit: true },
) {
  let committed: ClaimRow | null = null;
  const agentEventRun = {
    count: async () => 0,
    create: async () => {
      committed = winner;
      throw error;
    },
    findFirst: async () => committed,
    update: async ({ data }: { data: Partial<ClaimRow> }) => {
      committed = { ...winner, ...data };
      return committed;
    },
    updateMany: async ({ data }: { data: Partial<ClaimRow> }) => {
      committed = committed && { ...committed, ...data };
      return { count: 1 };
    },
  };
  const startTurn = vi.fn(async () => {
    if (day.isTakenAtStart) {
      throw new AgentCreditLimitError('strategy-1', {
        isHeldByActiveRuns: false,
        kind: 'daily',
      });
    }
    return { executionId: 'exec-1', threadId: 'thread-1' };
  });
  const service = new AgentEventRunService(
    asPrismaService({
      $transaction: (run: (tx: unknown) => Promise<unknown>) =>
        run({ agentEventRun }),
      agentEventRun,
    }),
    {
      findOneById: async () => ({
        agentType: 'x_content',
        config: {},
        dailyCreditBudget: 0,
        dailyCreditsUsed: 0,
        isActive: true,
        label: 'Launch writer',
      }),
    } as unknown as AgentStrategiesService,
    { startTurn } as unknown as AgentRuntimeService,
    {
      findRefusal: async () =>
        day.hasCredit
          ? null
          : new AgentCreditLimitError('strategy-1', {
              isHeldByActiveRuns: false,
              kind: 'weekly',
            }),
    } as unknown as AgentStrategySpendService,
    { warn: vi.fn() } as never,
  );
  const deliver = () =>
    service.runForEvent({
      eventId: 'post-1',
      eventText: 'Looking for a tool that drafts launch posts',
      instruction: 'Draft a reply post',
      organizationId: 'org-1',
      strategyId: 'strategy-1',
      userId: 'user-1',
    });
  return { claimed: () => committed, deliver, startTurn };
}

const uniqueViolation = () =>
  Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });

describe('agent event runs, an insert lost to another delivery', () => {
  it('is a duplicate event when the other delivery holds the claim', async () => {
    const { deliver, startTurn } = serviceLosingTheInsert(uniqueViolation(), {
      claimedAt: new Date(),
      id: 'run-1',
      status: AgentEventRunStatus.CLAIMED,
    });

    await expect(deliver()).resolves.toEqual({
      reason: 'duplicate_event',
      started: false,
    });
    expect(startTurn).not.toHaveBeenCalled();
  });

  it('takes the event over when the other delivery already failed', async () => {
    const { deliver } = serviceLosingTheInsert(uniqueViolation(), {
      claimedAt: new Date(),
      id: 'run-1',
      status: AgentEventRunStatus.FAILED,
    });

    await expect(deliver()).resolves.toMatchObject({ started: true });
  });

  it('still reports any other database error', async () => {
    const { deliver } = serviceLosingTheInsert(new Error('connection lost'), {
      claimedAt: new Date(),
      id: 'run-1',
      status: AgentEventRunStatus.CLAIMED,
    });

    await expect(deliver()).rejects.toThrow('connection lost');
  });
});

describe("agent event runs and the agent's credit limits", () => {
  const winner = {
    claimedAt: new Date(),
    id: 'run-1',
    status: AgentEventRunStatus.FAILED,
  };

  it('starts nothing once the day has no credits left', async () => {
    const { deliver, startTurn } = serviceLosingTheInsert(
      uniqueViolation(),
      winner,
      { hasCredit: false },
    );

    await expect(deliver()).resolves.toEqual({
      reason: 'budget_reached',
      started: false,
    });
    expect(startTurn).not.toHaveBeenCalled();
  });

  it('gives the event back when another run takes the rest of the day first', async () => {
    const { claimed, deliver } = serviceLosingTheInsert(
      uniqueViolation(),
      winner,
      { hasCredit: true, isTakenAtStart: true },
    );

    await expect(deliver()).resolves.toEqual({
      reason: 'budget_reached',
      started: false,
    });
    // Released, so the event can be delivered again.
    expect(claimed()?.status).toBe(AgentEventRunStatus.FAILED);
  });
});
