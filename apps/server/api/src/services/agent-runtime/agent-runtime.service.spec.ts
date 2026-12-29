import type { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { AgentCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import type { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import type { AgentThreadEngineService } from '@api/services/agent-threading/services/agent-thread-engine.service';
import { WorkflowExecutionTrigger } from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it } from 'vitest';
import { AgentRuntimeService } from './agent-runtime.service';

interface EnqueuedWorkflow {
  options: unknown;
  workflow: Record<string, unknown>;
}

describe('AgentRuntimeService', () => {
  let threads: Array<Record<string, unknown>>;
  let enqueued: EnqueuedWorkflow[];
  let events: Array<Record<string, unknown>>;
  let isEventStoreDown: boolean;
  let warnings: string[];
  let service: AgentRuntimeService;
  let creditsLeftToday: number;
  let queuedKeys: string[];

  const minimalTurn = {
    dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
    label: 'Campaign run',
    objective: 'Grow engagement',
    organizationId: 'org-1',
    strategyId: 'strategy-1',
    trigger: WorkflowExecutionTrigger.SCHEDULED,
    userId: 'user-1',
  };

  beforeEach(() => {
    threads = [];
    enqueued = [];
    events = [];
    isEventStoreDown = false;
    warnings = [];
    creditsLeftToday = Number.POSITIVE_INFINITY;
    queuedKeys = [];

    service = new AgentRuntimeService(
      createMockLogger({
        warn: (message: string) => {
          warnings.push(message);
        },
      }),
      {
        create: async (input: Record<string, unknown>) => {
          const thread = { ...input, id: `thread-${threads.length + 1}` };
          threads.push(thread);
          return thread;
        },
      } as unknown as AgentThreadsService,
      {
        enqueueWorkflow: async (
          workflow: Record<string, unknown>,
          options: unknown,
        ) => {
          enqueued.push({ options, workflow });
          return { executionId: `execution-${enqueued.length}` };
        },
      } as unknown as SystemWorkflowRunnerService,
      {
        startWithinLimits: async (request: {
          requestedCredits?: number;
          start: (creditBudget: number | undefined) => Promise<unknown>;
          strategyId: string;
        }) => {
          if (creditsLeftToday <= 0) {
            throw new AgentCreditLimitError(request.strategyId, {
              isHeldByActiveRuns: false,
              kind: 'daily',
            });
          }
          return request.start(
            request.requestedCredits === undefined
              ? undefined
              : Math.min(request.requestedCredits, creditsLeftToday),
          );
        },
      } as unknown as AgentStrategySpendService,
      asPrismaService({
        workflowExecution: {
          findFirst: async (query: { where: { idempotencyKey: string } }) =>
            queuedKeys.includes(query.where.idempotencyKey)
              ? { id: 'execution-queued' }
              : null,
        },
      }),
      {
        appendEvent: async (event: Record<string, unknown>) => {
          if (isEventStoreDown) {
            throw new Error('append failed');
          }
          events.push(event);
        },
      } as unknown as AgentThreadEngineService,
    );
  });

  it('startTurn creates a thread, enqueues the agent-turn workflow, and appends turn_requested', async () => {
    const handle = await service.startTurn({
      agentType: 'general',
      autonomyMode: 'supervised',
      brandId: 'brand-1',
      campaignId: 'campaign-1',
      creditBudget: 12,
      dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
      label: 'Campaign run: Spring Push - Specialist',
      metadata: { clientRequestId: 'client-1' },
      model: 'openai/gpt-5.6-terra',
      objective: 'Grow engagement',
      organizationId: 'org-1',
      strategyId: 'strategy-1',
      threadTitle: 'Spring Push · Specialist',
      trigger: WorkflowExecutionTrigger.SCHEDULED,
      userId: 'user-1',
    });

    expect(handle).toEqual({
      executionId: 'execution-1',
      threadId: 'thread-1',
    });
    expect(threads).toEqual([
      expect.objectContaining({
        organizationId: 'org-1',
        source: 'campaign',
        title: 'Spring Push · Specialist',
        userId: 'user-1',
      }),
    ]);
    expect(enqueued).toEqual([
      {
        options: { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
        workflow: expect.objectContaining({
          actionType: 'agent.turn.execute',
          canonicalId: 'agent.turn.execute',
          // The turn is deduped on the caller-supplied client request id, so a
          // retried enqueue rejoins the execution it already created.
          idempotencyKey: 'agent.turn.execute:org-1:user-1:client-1',
          inputValues: {
            request: expect.objectContaining({
              agentType: 'general',
              brandId: 'brand-1',
              campaignId: 'campaign-1',
              content: 'Grow engagement',
              creditBudget: 12,
              strategyId: 'strategy-1',
              threadId: 'thread-1',
            }),
          },
          metadata: expect.objectContaining({
            strategyId: 'strategy-1',
            threadId: 'thread-1',
          }),
          organizationId: 'org-1',
          source: 'AgentRuntimeService.startTurn',
          userId: 'user-1',
        }),
      },
    ]);
    expect(events).toEqual([
      expect.objectContaining({
        commandId: 'turn-requested:execution-1',
        organizationId: 'org-1',
        threadId: 'thread-1',
        type: 'thread.turn_requested',
        userId: 'user-1',
      }),
    ]);
  });

  it('startTurn omits the idempotency key when no client request id is supplied', async () => {
    await service.startTurn(minimalTurn);

    expect(enqueued[0]?.workflow).not.toHaveProperty('idempotencyKey');
    expect(enqueued[0]?.options).toEqual({
      dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
    });
  });

  it('startTurn says itself who started the turn and for which strategy', async () => {
    await service.startTurn({
      ...minimalTurn,
      metadata: { strategyId: 'another-strategy' },
    });

    expect(enqueued[0]?.workflow).toMatchObject({
      metadata: { strategyId: 'strategy-1' },
      source: 'AgentRuntimeService.startTurn',
    });
  });

  it('startTurn holds the run to what is left of the daily limit', async () => {
    creditsLeftToday = 5;

    await service.startTurn({ ...minimalTurn, creditBudget: 12 });

    expect(enqueued[0]?.workflow).toMatchObject({
      inputValues: { request: { creditBudget: 5 } },
    });
  });

  it('startTurn starts nothing once the daily limit is used up', async () => {
    creditsLeftToday = 0;

    await expect(service.startTurn(minimalTurn)).rejects.toBeInstanceOf(
      AgentCreditLimitError,
    );

    expect(threads).toEqual([]);
    expect(enqueued).toEqual([]);
  });

  it('startTurn rejoins a queued request without asking for room again', async () => {
    creditsLeftToday = 0;
    queuedKeys = ['agent.turn.execute:org-1:user-1:client-1'];

    await expect(
      service.startTurn({
        ...minimalTurn,
        metadata: { clientRequestId: 'client-1' },
        threadId: 'thread-9',
      }),
    ).resolves.toEqual({ executionId: 'execution-1', threadId: 'thread-9' });
  });

  it('startTurn continues when thread event append fails', async () => {
    isEventStoreDown = true;

    const handle = await service.startTurn(minimalTurn);

    expect(handle).toEqual({
      executionId: 'execution-1',
      threadId: 'thread-1',
    });
    expect(events).toEqual([]);
    expect(warnings).toHaveLength(1);
  });
});
