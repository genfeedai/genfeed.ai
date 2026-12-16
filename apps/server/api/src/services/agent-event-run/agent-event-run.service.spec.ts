import type { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { AgentEventRunService } from '@api/services/agent-event-run/agent-event-run.service';
import type { AgentRuntimeService } from '@api/services/agent-runtime/agent-runtime.service';
import { AgentEventRunStatus } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

type ClaimRow = { claimedAt: Date; id: string; status: AgentEventRunStatus };

/** A table where another delivery commits `winner` just before our insert. */
function serviceLosingTheInsert(error: Error, winner: ClaimRow) {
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
    updateMany: async () => ({ count: 1 }),
  };
  const startTurn = vi.fn(async () => ({
    executionId: 'exec-1',
    threadId: 'thread-1',
  }));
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
  return { deliver, startTurn };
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
