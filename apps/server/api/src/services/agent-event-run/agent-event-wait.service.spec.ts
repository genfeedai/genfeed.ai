import type { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import type { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import type { StrategyCreditState } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import type { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import type { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { AgentEventWaitService } from '@api/services/agent-event-run/agent-event-wait.service';
import { AgentEventRunStatus } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it } from 'vitest';

const HOUR_MS = 60 * 60 * 1000;

type Waiting = {
  /** The workflow run: open unless it says otherwise. */
  execution?: 'cancelled' | 'workflow-deleted';
  hoursAgo: number;
  strategyId?: string;
};

/** One sweep over `waiting`, whose keys name the event and its workflow run. */
async function sweep(
  waiting: Record<string, Waiting>,
  options: {
    credits?: StrategyCreditState;
    isActive?: boolean;
    /** An agent whose spend cannot be read. */
    unreadableStrategyId?: string;
    /** The open agent steps of each run, and the agent each one names. */
    openSteps?: Record<string, string>;
  } = {},
) {
  const openSteps = options.openSteps ?? { 'agent-run': 'strategy-1' };
  const woken: string[] = [];
  const wokenSteps: string[] = [];
  const closed: string[] = [];
  const cancelled: string[] = [];
  const ended: string[] = [];
  const rows = Object.entries(waiting).map(([id, wait]) => ({
    createdAt: new Date(Date.now() - wait.hoursAgo * HOUR_MS),
    id,
    organizationId: 'org-1',
    strategyId: wait.strategyId ?? 'strategy-1',
    workflowExecutionId: id,
  }));
  const service = new AgentEventWaitService(
    asPrismaService({
      agentEventRun: {
        findMany: async ({ where }: { where: { strategyId: string } }) =>
          rows
            .filter((row) => row.strategyId === where.strategyId)
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
        groupBy: async () =>
          [...new Set(rows.map((row) => row.strategyId))].map((strategyId) => ({
            organizationId: 'org-1',
            strategyId,
          })),
        updateMany: async ({
          data,
          where,
        }: {
          data: { status: AgentEventRunStatus };
          where: { id: { in: string[] } };
        }) => {
          expect(data.status).toBe(AgentEventRunStatus.FAILED);
          ended.push(...where.id.in);
          return { count: where.id.in.length };
        },
      },
      workflowExecution: {
        findFirst: async () => ({
          workflowVersion: {
            graph: {
              nodes: Object.entries(openSteps).map(([id, strategyId]) => ({
                data: {
                  config: {
                    actionId: 'agentEventRun',
                    parameters: { strategyId },
                  },
                },
                id,
              })),
            },
          },
        }),
        findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in
            .filter((id) => waiting[id]?.execution !== 'cancelled')
            .map((id) => ({
              id,
              workflow: {
                isDeleted: waiting[id]?.execution === 'workflow-deleted',
              },
            })),
      },
      workflowExecutionNodeResult: {
        findMany: async () =>
          Object.keys(openSteps).map((nodeId) => ({ nodeId })),
      },
    }),
    {
      findOneById: async () => ({
        config: {},
        isActive: options.isActive ?? true,
      }),
    } as unknown as AgentStrategiesService,
    {
      readCreditState: async (_organizationId: string, strategyId: string) => {
        if (strategyId === options.unreadableStrategyId) {
          throw new Error('connection lost');
        }
        return options.credits ?? 'free';
      },
    } as unknown as AgentStrategySpendService,
    {
      cancelExecution: async (id: string) => cancelled.push(id),
      completeExecution: async (id: string) => closed.push(id),
      findOne: async ({ id }: { id: string }) => ({
        id,
        inputValues: { text: id },
        metadata: { platform: 'twitter', triggerType: 'mentionTrigger' },
        userId: 'user-1',
        workflowId: 'workflow-1',
      }),
    } as unknown as WorkflowExecutionsService,
    {
      queueWaitingNodeWakeUp: async (input: {
        executionId: string;
        nodeId: string;
      }) => {
        woken.push(input.executionId);
        wokenSteps.push(input.nodeId);
      },
    } as unknown as WorkflowExecutionQueueService,
    createMockLogger(),
  );
  await service.wakeWaitingEvents();
  return { cancelled, closed, ended, woken, wokenSteps };
}

describe('the sweep over events waiting for credits (#14337)', () => {
  const both = { newer: { hoursAgo: 1 }, older: { hoursAgo: 2 } };

  it('leaves events asleep while runs in progress hold the credits', async () => {
    const result = await sweep(both, { credits: 'held' });

    expect(result).toEqual({
      cancelled: [],
      closed: [],
      ended: [],
      woken: [],
      wokenSteps: [],
    });
  });

  it('wakes the event that arrived first once credits are free', async () => {
    expect((await sweep(both)).woken).toEqual(['older']);
  });

  it('wakes every event when settled spend used up the day', async () => {
    const { woken } = await sweep(both, { credits: 'used_up' });

    expect(woken).toEqual(['older', 'newer']);
  });

  it('wakes every event of an agent that was disabled', async () => {
    const { woken } = await sweep(both, { credits: 'held', isActive: false });

    expect(woken).toEqual(['older', 'newer']);
  });

  it('wakes an event that waited 24 hours, and the next one can still start', async () => {
    const waiting = { ...both, expired: { hoursAgo: 24 } };

    expect((await sweep(waiting, { credits: 'held' })).woken).toEqual([
      'expired',
    ]);
    expect((await sweep(waiting)).woken).toEqual(['expired', 'older']);
  });

  it('closes a run that did not finish within an hour of its limit', async () => {
    const result = await sweep({ stuck: { hoursAgo: 25 } });

    expect(result).toMatchObject({
      closed: ['stuck'],
      ended: ['stuck'],
      woken: [],
    });
  });

  it('drops the wait of a cancelled run and does not let it hold up the next', async () => {
    const result = await sweep({
      gone: { execution: 'cancelled', hoursAgo: 3 },
      next: { hoursAgo: 1 },
    });

    expect(result).toMatchObject({ ended: ['gone'], woken: ['next'] });
  });

  it('cancels the open run of a deleted workflow', async () => {
    const result = await sweep({
      orphan: { execution: 'workflow-deleted', hoursAgo: 1 },
    });

    expect(result).toMatchObject({
      cancelled: ['orphan'],
      ended: ['orphan'],
      woken: [],
    });
  });

  it('goes on to the next agent when one cannot be read', async () => {
    const { woken } = await sweep(
      {
        broken: { hoursAgo: 2, strategyId: 'strategy-broken' },
        fine: { hoursAgo: 1 },
      },
      { unreadableStrategyId: 'strategy-broken' },
    );

    expect(woken).toEqual(['fine']);
  });

  it('wakes only the step of its own agent when a run holds two (#14345)', async () => {
    const openSteps = { first: 'strategy-1', second: 'strategy-2' };

    const { wokenSteps } = await sweep(
      { run: { hoursAgo: 1, strategyId: 'strategy-2' } },
      { openSteps },
    );

    expect(wokenSteps).toEqual(['second']);
  });

  it('wakes every open step when the graph names the agent only at run time', async () => {
    const openSteps = { first: '{{agent}}', second: '{{agent}}' };

    const { ended, wokenSteps } = await sweep(
      { run: { hoursAgo: 1 } },
      { openSteps },
    );

    expect(wokenSteps).toEqual(['first', 'second']);
    expect(ended).toEqual([]);
  });
});
