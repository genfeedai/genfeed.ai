import type { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import {
  AgentDailyCreditLimitError,
  type StrategyCreditState,
} from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import type { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { AgentEventRunService } from '@api/services/agent-event-run/agent-event-run.service';
import { buildAgentEventKey } from '@api/services/agent-event-run/agent-event-run.util';
import type { AgentRuntimeService } from '@api/services/agent-runtime/agent-runtime.service';
import { type AgentEventRun, AgentEventRunStatus } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const HOUR_MS = 60 * 60 * 1000;

const EVENT = {
  eventId: 'post-1',
  eventText: 'Looking for a tool that drafts launch posts',
  instruction: 'Draft a reply post',
  organizationId: 'org-1',
  strategyId: 'strategy-1',
  userId: 'user-1',
  workflowExecutionId: 'workflow-execution-1',
  workflowNodeId: 'agent-run',
};

type Row = Pick<
  AgentEventRun,
  'claimedAt' | 'createdAt' | 'eventKey' | 'id' | 'status'
> & { workflowExecutionId: string | null };

function row(status: AgentEventRunStatus, overrides: Partial<Row> = {}): Row {
  return {
    claimedAt: new Date(),
    createdAt: new Date(),
    eventKey: buildAgentEventKey(EVENT),
    id: 'run-1',
    status,
    workflowExecutionId: 'workflow-execution-other',
    ...overrides,
  };
}

/** The event's own row, left waiting `hoursAgo` by this very step. */
const waitingRow = (hoursAgo: number) =>
  row(AgentEventRunStatus.WAITING, {
    createdAt: new Date(Date.now() - hoursAgo * HOUR_MS),
    workflowExecutionId: EVENT.workflowExecutionId,
  });

/** The service over a table that holds at most this one event's row. */
function harness(options: {
  /** Credit answers in order; the last one repeats. */
  credits?: StrategyCreditState[];
  isActive?: boolean;
  /** Another delivery commits `winner` just before our insert. */
  lostInsert?: { error: Error; winner: Row };
  startedInWindow?: number;
  stored?: Row;
  isStartRefused?: boolean;
}) {
  let committed: Row | null = options.stored ?? null;
  const credits = [...(options.credits ?? ['free'])];
  const agentEventRun = {
    count: async () => options.startedInWindow ?? 0,
    create: async ({ data }: { data: Partial<Row> }) => {
      if (options.lostInsert) {
        committed = options.lostInsert.winner;
        throw options.lostInsert.error;
      }
      committed = row(AgentEventRunStatus.CLAIMED, data);
      return committed;
    },
    findFirst: async ({ where }: { where: { eventKey: unknown } }) =>
      // `eventKey: { not }` asks for an earlier waiting event: there is none.
      typeof where.eventKey === 'string' ? committed : null,
    findMany: async () => (committed ? [committed] : []),
    update: async ({ data }: { data: Partial<Row> }) => {
      if (!committed) throw new Error('Record to update not found');
      committed = { ...committed, ...data };
      return committed;
    },
    updateMany: async ({ data }: { data: Partial<Row> }) => {
      committed = committed && { ...committed, ...data };
      return { count: 1 };
    },
  };
  const isStepWaiting =
    options.stored?.workflowExecutionId === EVENT.workflowExecutionId;
  const startTurn = vi.fn(async () => {
    if (options.isStartRefused) {
      throw new AgentDailyCreditLimitError('strategy-1');
    }
    return { executionId: 'exec-1', threadId: 'thread-1' };
  });
  const isWithheld = vi.fn(async () => false);
  const service = new AgentEventRunService(
    asPrismaService({
      $transaction: (run: (tx: unknown) => Promise<unknown>) =>
        run({ agentEventRun }),
      agentEventRun,
      workflowExecutionNodeResult: {
        findFirst: async () =>
          isStepWaiting
            ? { output: { reason: 'waiting_for_credits', started: false } }
            : null,
      },
    }),
    {
      findOneById: async () => ({
        agentType: 'x_content',
        config: {},
        dailyCreditBudget: 0,
        dailyCreditsUsed: 0,
        isActive: options.isActive ?? true,
        label: 'Launch writer',
      }),
    } as unknown as AgentStrategiesService,
    { startTurn } as unknown as AgentRuntimeService,
    {
      readCreditState: async () =>
        credits.length > 1 ? credits.shift() : credits[0],
    } as unknown as AgentStrategySpendService,
    { warn: vi.fn() } as never,
  );
  service.bindContentGate({ isWithheld });
  return {
    deliver: () => service.runForEvent(EVENT),
    isWithheld,
    startTurn,
    stored: () => committed,
  };
}

const uniqueViolation = () =>
  Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });

describe('agent event runs, an insert lost to another delivery', () => {
  it('is a duplicate event when the other delivery holds the claim', async () => {
    const { deliver, startTurn } = harness({
      lostInsert: {
        error: uniqueViolation(),
        winner: row(AgentEventRunStatus.CLAIMED),
      },
    });

    await expect(deliver()).resolves.toEqual({
      reason: 'duplicate_event',
      started: false,
    });
    expect(startTurn).not.toHaveBeenCalled();
  });

  it('takes the event over when the other delivery already failed', async () => {
    const { deliver } = harness({
      lostInsert: {
        error: uniqueViolation(),
        winner: row(AgentEventRunStatus.FAILED),
      },
    });

    await expect(deliver()).resolves.toMatchObject({ started: true });
  });

  it('still reports any other database error', async () => {
    const { deliver } = harness({
      lostInsert: {
        error: new Error('connection lost'),
        winner: row(AgentEventRunStatus.CLAIMED),
      },
    });

    await expect(deliver()).rejects.toThrow('connection lost');
  });
});

describe("agent event runs and the agent's daily credit limit", () => {
  it('starts nothing once the day has no credits left', async () => {
    const { deliver, startTurn, stored } = harness({ credits: ['used_up'] });

    await expect(deliver()).resolves.toEqual({
      reason: 'budget_reached',
      started: false,
    });
    expect(startTurn).not.toHaveBeenCalled();
    expect(stored()).toBeNull();
  });

  it('leaves the event waiting while runs in progress hold the credits', async () => {
    const { deliver, startTurn, stored } = harness({ credits: ['held'] });

    await expect(deliver()).resolves.toEqual({
      reason: 'waiting_for_credits',
      started: false,
    });
    expect(startTurn).not.toHaveBeenCalled();
    expect(stored()?.status).toBe(AgentEventRunStatus.WAITING);
  });

  it('gives the event back when another run uses up the day first', async () => {
    const { deliver, stored } = harness({
      credits: ['free', 'used_up'],
      isStartRefused: true,
    });

    await expect(deliver()).resolves.toEqual({
      reason: 'budget_reached',
      started: false,
    });
    // Released, so the event can be delivered again.
    expect(stored()?.status).toBe(AgentEventRunStatus.FAILED);
  });

  it('waits when another run takes hold of the rest of the day first', async () => {
    const { deliver, stored } = harness({
      credits: ['free', 'held'],
      isStartRefused: true,
    });

    await expect(deliver()).resolves.toEqual({
      reason: 'waiting_for_credits',
      started: false,
    });
    expect(stored()?.status).toBe(AgentEventRunStatus.WAITING);
  });
});

describe('agent event runs, a step woken from its wait', () => {
  it('starts the run without paying for the content check again', async () => {
    const { deliver, isWithheld, stored } = harness({ stored: waitingRow(3) });

    await expect(deliver()).resolves.toMatchObject({ started: true });
    expect(stored()?.status).toBe(AgentEventRunStatus.STARTED);
    expect(isWithheld).not.toHaveBeenCalled();
  });

  it('keeps waiting from its arrival when the credits are still held', async () => {
    const waiting = waitingRow(3);
    const { deliver, stored } = harness({
      credits: ['held'],
      stored: waiting,
    });

    await expect(deliver()).resolves.toMatchObject({
      reason: 'waiting_for_credits',
    });
    expect(stored()?.createdAt).toEqual(waiting.createdAt);
  });

  it('ends with its own reason after 24 hours, even with credits free', async () => {
    const { deliver, startTurn, stored } = harness({ stored: waitingRow(24) });

    await expect(deliver()).resolves.toEqual({
      reason: 'wait_expired',
      started: false,
    });
    expect(startTurn).not.toHaveBeenCalled();
    expect(stored()?.status).toBe(AgentEventRunStatus.FAILED);
  });

  it('ends when settled spend used up the day meanwhile', async () => {
    const { deliver, stored } = harness({
      credits: ['used_up'],
      stored: waitingRow(1),
    });

    await expect(deliver()).resolves.toMatchObject({
      reason: 'budget_reached',
    });
    expect(stored()?.status).toBe(AgentEventRunStatus.FAILED);
  });

  it('ends when the agent reached its cap meanwhile', async () => {
    const { deliver, startTurn, stored } = harness({
      startedInWindow: 10,
      stored: waitingRow(1),
    });

    await expect(deliver()).resolves.toMatchObject({
      reason: 'daily_cap_reached',
    });
    expect(startTurn).not.toHaveBeenCalled();
    expect(stored()?.status).toBe(AgentEventRunStatus.FAILED);
  });

  it('ends when the agent was disabled meanwhile', async () => {
    const { deliver, startTurn, stored } = harness({
      isActive: false,
      stored: waitingRow(1),
    });

    await expect(deliver()).rejects.toThrow(/disabled/);
    expect(startTurn).not.toHaveBeenCalled();
    expect(stored()?.status).toBe(AgentEventRunStatus.FAILED);
  });

  it('answers another delivery of a waiting event as a duplicate', async () => {
    const { deliver, startTurn, stored } = harness({
      stored: row(AgentEventRunStatus.WAITING),
    });

    await expect(deliver()).resolves.toMatchObject({
      reason: 'duplicate_event',
    });
    expect(startTurn).not.toHaveBeenCalled();
    expect(stored()?.status).toBe(AgentEventRunStatus.WAITING);
  });
});
