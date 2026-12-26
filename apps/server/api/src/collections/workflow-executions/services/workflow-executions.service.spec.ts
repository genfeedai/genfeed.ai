vi.unmock('@genfeedai/prisma');

import { runWithWorkflowAccounting } from '@api/collections/workflow-executions/services/workflow-accounting.context';
import { runWithActionOrigin } from '@api/index';
import {
  ActionOrigin,
  ActivityKey,
  WorkflowExecutionStatus as SharedWorkflowExecutionStatus,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import {
  buildHiddenSystemWorkflowMetadata,
  HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
  SYSTEM_WORKFLOW_PRINCIPAL_ID,
} from '@genfeedai/contracts/interfaces';
import { WorkflowExecutionStatus as PrismaWorkflowExecutionStatus } from '@genfeedai/prisma';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { WORKFLOW_EXECUTION_TERMINAL_EVENT } from '../constants/workflow-execution-events.constants';
import { WorkflowExecutionsService } from './workflow-executions.service';

describe('WorkflowExecutionsService', () => {
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  const makeService = (
    generationBilling?: {
      closeTerminal: ReturnType<typeof vi.fn>;
    },
    generationCancellation?: {
      cancelProcessingForExecution: ReturnType<typeof vi.fn>;
    },
    credits?: { releaseAgentRoundHolds: ReturnType<typeof vi.fn> },
  ) => {
    const workflowExecution = {
      aggregate: vi.fn().mockResolvedValue({ _avg: { durationMs: null } }),
      create: vi.fn().mockResolvedValue({ id: 'execution-1' }),
      findFirst: vi.fn().mockResolvedValue({
        organizationId: 'org-1',
        result: {},
        startedAt: new Date('2026-06-29T00:00:00.000Z'),
        trigger: 'manual',
        userId: 'actor-user-1',
        workflow: {
          label: 'Daily Posts',
          metadata: null,
          userId: 'owner-user-1',
        },
        workflowId: 'workflow-1',
      }),
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({ id: 'execution-1' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      upsert: vi.fn().mockResolvedValue({ id: 'execution-idempotent' }),
    };

    const prisma = {
      $executeRaw: vi.fn().mockResolvedValue(0),
      $queryRaw: vi.fn().mockResolvedValue([]),
      $transaction: vi.fn(async (callback: (client: unknown) => unknown) =>
        callback(prisma),
      ),
      workflowExecution,
      // Neither the version nor a schedule carries a brand limit.
      workflow: { findFirst: vi.fn().mockResolvedValue(null) },
      workflowVersion: { findFirst: vi.fn().mockResolvedValue(null) },
      creditTransaction: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ amount: 2, category: 'deduct' }]),
      },
      post: { count: vi.fn().mockResolvedValue(1) },
      agentStrategy: {
        findFirst: vi.fn().mockResolvedValue({
          brandId: 'brand',
          label: 'Daily agent',
          organization: { slug: 'acme' },
          brand: { slug: 'main' },
        }),
      },
      agentStrategyReport: {
        upsert: vi.fn().mockResolvedValue({ id: 'report' }),
      },
    };

    const workflowEventWebhookService = {
      emitExecutionOutcome: vi.fn().mockResolvedValue(undefined),
    };
    const events = { emit: vi.fn() };
    const commit = {
      activities: [],
      inbox: [],
      pendingDeliveryIds: ['delivery-1'],
    };
    const activityRecorder = {
      afterCommit: vi.fn().mockResolvedValue(undefined),
      recordInTransaction: vi
        .fn()
        .mockResolvedValue({ activity: { id: 'activity-1' }, commit }),
    };

    return {
      prisma,
      service: new WorkflowExecutionsService(
        prisma as never,
        logger as never,
        workflowEventWebhookService as never,
        activityRecorder as never,
        { recordRun: vi.fn() } as never,
        {} as never,
        generationBilling as never,
        events as never,
        generationCancellation as never,
        credits as never,
      ),
      activityRecorder,
      events,
      workflowEventWebhookService,
    };
  };

  it('commits Stop and the returned credit together, then publishes the restored balance once', async () => {
    const balances: number[] = [];
    let committed = false;
    const credits = {
      releaseAgentRoundHolds: vi.fn(async (tx, organizationId, executionId) => {
        expect(tx).toBe(prisma);
        expect([organizationId, executionId]).toEqual(['org-1', 'run']);
        expect(committed).toBe(false);
        return async () => {
          if (committed) balances.push(4900);
        };
      }),
    };
    const { service, prisma } = makeService(undefined, undefined, credits);
    prisma.$transaction.mockImplementation(async (fn) => {
      const result = await fn(prisma);
      committed = true;
      return result;
    });
    prisma.workflowExecution.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValue({ count: 0 });
    await service.cancelExecution('run', 'org-1');
    await service.cancelExecution('run', 'org-1');
    expect(balances).toEqual([4900]);
  });

  it('records proactive report and outcome inside the terminal transaction once', async () => {
    const { service, prisma, activityRecorder } = makeService();
    const execution = {
      id: 'execution-1',
      organizationId: 'org-1',
      userId: 'actor',
      workflowId: 'workflow',
      startedAt: new Date(),
      estimatedDurationMs: null,
      trigger: 'scheduled',
      result: {
        metadata: {
          source: 'proactive',
          canonicalId: 'agent.turn.execute',
          strategyId: 'strategy',
        },
      },
      workflow: {
        label: 'Internal',
        userId: 'system',
        metadata: {
          sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
          systemWorkflow: buildHiddenSystemWorkflowMetadata({
            canonicalId: 'agent.turn.execute',
          }),
        },
      },
    };
    prisma.workflowExecution.findFirst.mockResolvedValue(execution);
    prisma.workflowExecution.update.mockImplementation(async ({ data }) => ({
      ...execution,
      ...data,
    }));
    await service.completeExecution('execution-1', 'org-1');
    expect(prisma.agentStrategyReport.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          id: 'agent-run:execution-1',
          data: expect.objectContaining({
            creditsSpent: 2,
            generatedCount: 1,
            publishedCount: 1,
          }),
        }),
        update: {},
      }),
    );
    expect(activityRecorder.recordInTransaction).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        alert: expect.objectContaining({
          payload: expect.objectContaining({
            strategyId: 'strategy',
            summary:
              '1 posts created; 1 published; 1 waiting for review. 2 credits used.',
          }),
        }),
        key: ActivityKey.AGENT_RUN_COMPLETED,
        userId: 'actor',
      }),
    );
    expect(activityRecorder.afterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ pendingDeliveryIds: ['delivery-1'] }),
    );
    prisma.workflowExecution.updateMany.mockResolvedValue({ count: 0 });
    await service.completeExecution('execution-1', 'org-1');
    expect(prisma.agentStrategyReport.upsert).toHaveBeenCalledOnce();
    expect(activityRecorder.recordInTransaction).toHaveBeenCalledOnce();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('persists an admitted execution after an eight-second version read', async () => {
    const { prisma, service } = makeService();
    const principal = {
      organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
      userId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
    };
    prisma.$transaction.mockImplementationOnce(
      async (callback, options?: { timeout?: number }) => {
        const deadline = options?.timeout ?? 5_000;
        let elapsed = 0;
        return callback({
          workflowVersion: {
            findFirst: async () => {
              elapsed += 8_000;
              return {
                ...principal,
                workflow: {
                  ...principal,
                  metadata: {
                    sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
                    systemWorkflow: buildHiddenSystemWorkflowMetadata({
                      canonicalId: 'agent.turn.execute',
                    }),
                  },
                },
              };
            },
          },
          workflowExecution: {
            create: async () => {
              if (elapsed >= deadline)
                throw new Error(
                  'Transaction expired before execution creation',
                );
              return { id: 'execution-1' };
            },
          },
        });
      },
    );

    await expect(
      service.createExecution('user-1', 'org-1', {
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
        admission: {
          selection: { mode: 'full', respectLocks: true },
          trigger: { data: {}, platform: 'internal', type: 'manual' },
        },
      }),
    ).resolves.toMatchObject({ id: 'execution-1' });
  });

  it('gives two creates of one idempotency key at once the same execution', async () => {
    const { prisma, service } = makeService();
    // The key's unique index. Prisma runs an upsert with nothing to update as
    // a read and then an insert, so both creates can miss the row.
    const rows = new Map<string, { id: string }>();
    prisma.workflowExecution.upsert.mockImplementation(async ({ where }) => {
      const key = where.organizationId_idempotencyKey.idempotencyKey;
      const existing = rows.get(key);
      await Promise.resolve();
      if (existing) return existing;
      if (rows.has(key)) {
        throw Object.assign(new Error('Unique constraint failed'), {
          code: 'P2002',
        });
      }
      const row = { id: `execution-${rows.size + 1}` };
      rows.set(key, row);
      return row;
    });
    const create = () =>
      service.createExecution('user-1', 'org-1', {
        idempotencyKey: 'sent-twice',
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      });

    const [first, second] = await Promise.all([create(), create()]);

    expect([first.id, second.id]).toEqual(['execution-1', 'execution-1']);
  });

  it('surfaces a unique violation the idempotency key does not explain', async () => {
    const { prisma, service } = makeService();
    const violation = Object.assign(new Error('Unique constraint failed'), {
      code: 'P2002',
    });
    prisma.workflowExecution.upsert.mockRejectedValue(violation);

    await expect(
      service.createExecution('user-1', 'org-1', {
        idempotencyKey: 'sent-once',
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      }),
    ).rejects.toThrow('Unique constraint failed');
  });

  it('keeps the first start of a run that a callback or a resume re-enters', async () => {
    const { prisma, service } = makeService();
    const firstStart = new Date('2026-06-29T00:00:00.000Z');

    await service.startExecution('execution-1', 'org-1');

    expect(
      prisma.workflowExecution.updateMany.mock.calls[0]?.[0].data.startedAt,
    ).toEqual(firstStart);
  });

  it('stamps the start of a run that never started', async () => {
    const { prisma, service } = makeService();
    prisma.workflowExecution.findFirst.mockResolvedValueOnce({
      startedAt: null,
    });
    const before = Date.now();

    await service.startExecution('execution-1', 'org-1');

    const startedAt =
      prisma.workflowExecution.updateMany.mock.calls[0]?.[0].data.startedAt;
    expect(startedAt?.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('lists each run with what the ledger charged for it', async () => {
    const { prisma, service } = makeService();
    vi.spyOn(service, 'findAll').mockResolvedValue({
      docs: [
        { creditsUsed: 0, id: 'charged' },
        { creditsUsed: 9, id: 'refunded' },
      ],
      totalDocs: 2,
    } as never);
    prisma.$queryRaw.mockResolvedValue([
      { credits: 65, executionId: 'charged' },
    ]);

    const page = await service.findCustomerPage('org-1', {}, {});

    expect(page.docs.map(({ creditsUsed, id }) => [id, creditsUsed])).toEqual([
      ['charged', 65],
      ['refunded', 0],
    ]);
    expect(page.totalDocs).toBe(2);
  });

  it.each([
    [undefined, true],
    [
      { omit: { input: true, output: true } },
      { omit: { input: true, output: true } },
    ],
  ])(
    'reads each listed run with its node results as asked: %j',
    async (asked, read) => {
      const { prisma, service } = makeService();
      Object.assign(prisma.workflowExecution, {
        count: vi.fn().mockResolvedValue(0),
      });

      await service.findAll(
        {
          include: asked ? { nodeResults: asked } : {},
          where: { isDeleted: false, organizationId: 'org-1' },
        },
        {},
        false,
      );

      expect(prisma.workflowExecution.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ include: { nodeResults: read } }),
      );
    },
  );

  it('writes Prisma workflow execution statuses with database enum casing', async () => {
    const { prisma, service } = makeService();

    await service.createExecution('user-1', 'org-1', {
      trigger: WorkflowExecutionTrigger.SCHEDULED,
      workflowId: 'workflow-1',
      workflowVersionId: 'workflow-version-1',
    });
    await service.startExecution('execution-1', 'org-1');
    await service.completeExecution('execution-1', 'org-1');
    await service.completeExecution('execution-1', 'org-1', 'failed');
    await service.cancelExecution('execution-1', 'org-1');

    expect(prisma.workflowExecution.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          creditsUsed: 0,
          progress: 0,
          status: PrismaWorkflowExecutionStatus.PENDING,
        }),
      }),
    );
    expect(prisma.workflowExecution.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          completedAt: null,
          durationMs: null,
          error: null,
          failedNodeId: null,
          status: PrismaWorkflowExecutionStatus.RUNNING,
        }),
        where: expect.objectContaining({
          status: {
            in: [
              PrismaWorkflowExecutionStatus.PENDING,
              PrismaWorkflowExecutionStatus.RUNNING,
              PrismaWorkflowExecutionStatus.FAILED,
            ],
          },
        }),
      }),
    );
    expect(prisma.workflowExecution.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          status: PrismaWorkflowExecutionStatus.COMPLETED,
        }),
      }),
    );
    expect(prisma.workflowExecution.updateMany).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        data: expect.objectContaining({
          status: PrismaWorkflowExecutionStatus.FAILED,
        }),
      }),
    );
    expect(prisma.workflowExecution.updateMany).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({
        data: expect.objectContaining({
          status: PrismaWorkflowExecutionStatus.CANCELLED,
        }),
        where: expect.objectContaining({
          status: {
            in: [
              PrismaWorkflowExecutionStatus.PENDING,
              PrismaWorkflowExecutionStatus.RUNNING,
            ],
          },
        }),
      }),
    );
  });

  it('leaves an execution that completed or was cancelled before its start settled', async () => {
    const { prisma, service } = makeService();
    prisma.workflowExecution.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.startExecution('execution-1', 'org-1'),
    ).resolves.toBeNull();
  });

  it('emits the terminal event once per settled execution', async () => {
    const { events, prisma, service } = makeService();

    await service.completeExecution('execution-1', 'org-1');
    await service.completeExecution('execution-2', 'org-1', 'Provider failed');
    await service.cancelExecution('execution-3', 'org-1');
    prisma.workflowExecution.updateMany.mockResolvedValue({ count: 0 });
    await service.completeExecution('execution-4', 'org-1');
    await service.cancelExecution('execution-5', 'org-1');

    expect(events.emit.mock.calls).toEqual([
      [
        WORKFLOW_EXECUTION_TERMINAL_EVENT,
        {
          executionId: 'execution-1',
          organizationId: 'org-1',
          status: 'completed',
        },
      ],
      [
        WORKFLOW_EXECUTION_TERMINAL_EVENT,
        {
          executionId: 'execution-2',
          organizationId: 'org-1',
          status: 'failed',
        },
      ],
      [
        WORKFLOW_EXECUTION_TERMINAL_EVENT,
        {
          executionId: 'execution-3',
          organizationId: 'org-1',
          status: 'cancelled',
        },
      ],
    ]);
  });

  it('emits the terminal event even when billing close throws, on complete and cancel', async () => {
    const billing = {
      closeTerminal: vi.fn().mockRejectedValue(new Error('billing down')),
    };
    const { events, service } = makeService(billing);

    await service.completeExecution('execution-1', 'org-1').catch(() => null);
    await service.cancelExecution('execution-2', 'org-1').catch(() => null);

    expect(billing.closeTerminal).toHaveBeenCalledTimes(2);
    expect(events.emit.mock.calls.map(([, event]) => event)).toEqual([
      expect.objectContaining({
        executionId: 'execution-1',
        status: 'completed',
      }),
      expect.objectContaining({
        executionId: 'execution-2',
        status: 'cancelled',
      }),
    ]);
  });

  it('cancels the generations a stopped run started, for the run owner', async () => {
    const generationCancellation = {
      cancelProcessingForExecution: vi.fn().mockResolvedValue(2),
    };
    const { service } = makeService(undefined, generationCancellation);

    await service.cancelExecution('execution-1', 'org-1');

    expect(
      generationCancellation.cancelProcessingForExecution,
    ).toHaveBeenCalledWith({
      executionId: 'execution-1',
      organizationId: 'org-1',
      userId: 'actor-user-1',
    });
  });

  it('still stops the run when its generations cannot be cancelled', async () => {
    const generationCancellation = {
      cancelProcessingForExecution: vi
        .fn()
        .mockRejectedValue(new Error('provider down')),
    };
    const { events, service } = makeService(undefined, generationCancellation);

    await expect(
      service.cancelExecution('execution-1', 'org-1'),
    ).resolves.toBeDefined();
    expect(events.emit.mock.calls.map(([, event]) => event)).toEqual([
      expect.objectContaining({ status: 'cancelled' }),
    ]);
  });

  it('leaves the generations of an already terminal run alone on cancel', async () => {
    const generationCancellation = {
      cancelProcessingForExecution: vi.fn().mockResolvedValue(0),
    };
    const { prisma, service } = makeService(undefined, generationCancellation);
    prisma.workflowExecution.updateMany.mockResolvedValue({ count: 0 });

    await service.cancelExecution('execution-1', 'org-1');

    expect(
      generationCancellation.cancelProcessingForExecution,
    ).not.toHaveBeenCalled();
  });

  it('leaves an already terminal execution unchanged on cancel', async () => {
    const { prisma, service } = makeService();
    prisma.workflowExecution.findFirst.mockResolvedValue({
      id: 'execution-1',
      status: PrismaWorkflowExecutionStatus.COMPLETED,
    });
    prisma.workflowExecution.updateMany.mockResolvedValue({ count: 0 });

    const result = await service.cancelExecution('execution-1', 'org-1');

    expect(result).toEqual(
      expect.objectContaining({
        id: 'execution-1',
        status: PrismaWorkflowExecutionStatus.COMPLETED,
      }),
    );
    expect(prisma.workflowExecution.update).not.toHaveBeenCalled();
  });

  describe("an agent strategy's spend totals", () => {
    const run = {
      estimatedDurationMs: null,
      id: 'execution-1',
      organizationId: 'org-1',
      result: { metadata: { strategyId: 'strategy' } },
      startedAt: new Date(),
      strategyId: 'strategy',
      trigger: 'scheduled',
      userId: 'actor',
      workflow: { label: 'Agent turn', metadata: {}, userId: 'system' },
      workflowId: 'workflow',
    };

    function strategyRun() {
      const context = makeService();
      const { prisma } = context;
      prisma.workflowExecution.findFirst.mockResolvedValue(run);
      prisma.$queryRaw.mockImplementation(async (query: unknown) =>
        Array.isArray(query)
          ? []
          : [
              {
                daySpent: 2,
                monthSpent: 4,
                reserved: 0,
                strategyId: 'strategy',
                weekSpent: 3,
              },
            ],
      );
      prisma.agentStrategy.findFirst.mockResolvedValue({
        config: { dailyCreditsUsed: 0 },
      } as never);
      const update = vi.fn().mockResolvedValue({});
      Object.assign(prisma.agentStrategy, { update });
      return { ...context, update };
    }

    it.each([
      [
        'completes',
        (service: WorkflowExecutionsService) =>
          service.completeExecution('execution-1', 'org-1'),
      ],
      [
        'fails',
        (service: WorkflowExecutionsService) =>
          service.completeExecution('execution-1', 'org-1', 'Provider failed'),
      ],
      [
        'is cancelled',
        (service: WorkflowExecutionsService) =>
          service.cancelExecution('execution-1', 'org-1'),
      ],
    ])('are read from the ledger once a run %s', async (_outcome, finish) => {
      const { service, update } = strategyRun();

      await finish(service);
      await finish(service);

      // Written as the total, so a repeated finish cannot add it again.
      expect(update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: {
            config: expect.objectContaining({
              creditsUsedThisWeek: 3,
              creditsUsedToday: 2,
              dailyCreditsUsed: 2,
              monthToDateCreditsUsed: 4,
            }),
          },
        }),
      );
    });

    it('takes on the spend of a run started from inside a strategy run', async () => {
      const { prisma, service } = makeService();
      prisma.workflowExecution.findFirst.mockResolvedValue({
        strategyId: 'strategy',
      } as never);

      await runWithWorkflowAccounting(
        {
          organizationId: 'org-1',
          workflowExecutionId: 'parent',
          workflowNodeId: 'node',
          workflowOperationId: 'operation',
        },
        () =>
          service.createExecution('user-1', 'org-1', {
            idempotencyKey: 'child-run',
            workflowId: 'workflow-1',
            workflowVersionId: 'version-1',
          }),
      );

      expect(prisma.workflowExecution.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            result: expect.objectContaining({
              metadata: expect.objectContaining({
                spendStrategyId: 'strategy',
              }),
            }),
          }),
        }),
      );
    });
  });

  it('uses the organization-scoped unique key for idempotent child creation', async () => {
    const { prisma, service } = makeService();

    await service.createExecution('user-1', 'org-1', {
      idempotencyKey: 'workflow-for-each:stable-key',
      workflowId: 'workflow-1',
      workflowVersionId: 'version-1',
    });

    expect(prisma.workflowExecution.upsert).toHaveBeenCalledWith({
      create: expect.objectContaining({
        idempotencyKey: 'workflow-for-each:stable-key',
        organizationId: 'org-1',
      }),
      update: {},
      where: {
        organizationId_idempotencyKey: {
          idempotencyKey: 'workflow-for-each:stable-key',
          organizationId: 'org-1',
        },
      },
    });
    expect(prisma.workflowExecution.create).not.toHaveBeenCalled();
  });

  it('stores trusted action provenance with workflow execution metadata', async () => {
    const { prisma, service } = makeService();

    await runWithActionOrigin(
      {
        actorUserId: 'user-1',
        apiKeyId: 'key-1',
        origin: ActionOrigin.MCP,
      },
      () =>
        service.createExecution('user-1', 'org-1', {
          metadata: { origin: ActionOrigin.UI, surface: 'mcp-tool' },
          workflowId: 'workflow-1',
          workflowVersionId: 'version-1',
        }),
    );

    expect(prisma.workflowExecution.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          result: expect.objectContaining({
            metadata: {
              actorUserId: 'user-1',
              apiKeyId: 'key-1',
              origin: ActionOrigin.MCP,
              surface: 'mcp-tool',
            },
          }),
        }),
      }),
    );
  });

  it('persists execution retention as indexed scalar state', async () => {
    const { prisma, service } = makeService();

    await service.createExecution('user-1', 'org-1', {
      metadata: {
        executionRetention: {
          purgeAfterHours: 24,
          scrubNodePayloads: 'all',
        },
      },
      workflowId: 'workflow-1',
      workflowVersionId: 'version-1',
    });

    expect(prisma.workflowExecution.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          purgeAfterHours: 24,
          scrubAllNodePayloads: true,
          scrubNodeIds: [],
        }),
      }),
    );
  });

  it('serializes executions without provenance with explicit unknown origin', async () => {
    const { prisma, service } = makeService();
    prisma.workflowExecution.findFirst.mockResolvedValue({
      id: 'execution-without-provenance',
      result: { metadata: { surface: 'unknown-origin' } },
    });

    await expect(
      service.findOne({ id: 'execution-without-provenance' }),
    ).resolves.toMatchObject({
      metadata: {
        origin: ActionOrigin.UNKNOWN,
        surface: 'unknown-origin',
      },
    });
  });

  it('exposes scalar and child-table execution state through the canonical document', async () => {
    const { prisma, service } = makeService();
    prisma.workflowExecution.findFirst.mockResolvedValue({
      creditsUsed: 7,
      durationMs: 1200,
      failedNodeId: 'node-2',
      id: 'execution-1',
      nodeResults: [
        {
          nodeId: 'node-2',
          nodeType: 'generate',
          status: SharedWorkflowExecutionStatus.FAILED,
        },
      ],
      progress: 50,
      result: {
        inputValues: { prompt: 'Launch' },
        metadata: { phase: 'failed' },
      },
      trigger: 'manual',
    });

    await expect(service.findOne({ id: 'execution-1' })).resolves.toMatchObject(
      {
        creditsUsed: 7,
        durationMs: 1200,
        failedNodeId: 'node-2',
        inputValues: { prompt: 'Launch' },
        metadata: { origin: ActionOrigin.UNKNOWN, phase: 'failed' },
        nodeResults: [
          {
            nodeId: 'node-2',
            nodeType: 'generate',
            status: SharedWorkflowExecutionStatus.FAILED,
          },
        ],
        progress: 50,
        trigger: 'manual',
      },
    );
  });

  it('loads the workflow id, without which the run page loses its title', async () => {
    const { prisma, service } = makeService();
    prisma.workflowExecution.findFirst.mockResolvedValue({ id: 'execution-1' });

    await service.findOne({ id: 'execution-1' });

    expect(
      prisma.workflowExecution.findFirst.mock.calls[0][0].include.workflow
        .select,
    ).toMatchObject({ id: true, label: true });
  });

  it('counts execution stats in SQL, averaging only positive durations', async () => {
    const { prisma, service } = makeService();
    prisma.workflowExecution.groupBy.mockResolvedValue([
      {
        _count: { _all: 2 },
        status: PrismaWorkflowExecutionStatus.COMPLETED,
      },
      { _count: { _all: 1 }, status: PrismaWorkflowExecutionStatus.FAILED },
      { _count: { _all: 4 }, status: PrismaWorkflowExecutionStatus.CANCELLED },
    ]);
    prisma.workflowExecution.aggregate.mockResolvedValue({
      _avg: { durationMs: 2000 },
    });

    await expect(
      service.getExecutionStats('workflow-1', 'org-1'),
    ).resolves.toEqual({
      avgDurationMs: 2000,
      completed: 2,
      failed: 1,
      total: 7,
    });
    expect(prisma.workflowExecution.findMany).not.toHaveBeenCalled();
    const scope = expect.objectContaining({
      isDeleted: false,
      organizationId: 'org-1',
      workflowId: 'workflow-1',
    });
    expect(prisma.workflowExecution.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ by: ['status'], where: scope }),
    );
    expect(prisma.workflowExecution.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [scope, { durationMs: { gt: 0 } }] },
      }),
    );
  });

  it('reports a zero average when no execution has a recorded duration', async () => {
    const { prisma, service } = makeService();
    prisma.workflowExecution.groupBy.mockResolvedValue([]);
    prisma.workflowExecution.aggregate.mockResolvedValue({
      _avg: { durationMs: null },
    });

    await expect(
      service.getExecutionStats('workflow-1', 'org-1'),
    ).resolves.toEqual({ avgDurationMs: 0, completed: 0, failed: 0, total: 0 });
  });

  it('completes executions with scalar progress and ETA columns, not result JSON', async () => {
    const { prisma, service } = makeService();
    prisma.workflowExecution.findFirst.mockResolvedValue({
      estimatedDurationMs: 1000,
      organizationId: 'org-1',
      result: {},
      startedAt: new Date('2026-06-29T00:00:00.000Z'),
      trigger: 'manual',
      userId: 'actor-user-1',
      workflow: {
        label: 'Daily Posts',
        metadata: null,
        userId: 'owner-user-1',
      },
      workflowId: 'workflow-1',
    });

    await service.completeExecution('execution-1', 'org-1');

    expect(prisma.workflowExecution.findFirst).toHaveBeenCalledWith({
      select: {
        estimatedDurationMs: true,
        organizationId: true,
        retentionPolicy: true,
        startedAt: true,
        trigger: true,
        userId: true,
        workflowId: true,
        workflow: { select: { label: true, metadata: true, userId: true } },
      },
      where: { id: 'execution-1', isDeleted: false, organizationId: 'org-1' },
    });
    expect(prisma.workflowExecution.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          etaCurrentPhase: 'Completed',
          progress: 100,
          remainingDurationMs: 0,
          status: PrismaWorkflowExecutionStatus.COMPLETED,
        }),
        where: {
          id: 'execution-1',
          isDeleted: false,
          organizationId: 'org-1',
          status: {
            in: [
              PrismaWorkflowExecutionStatus.PENDING,
              PrismaWorkflowExecutionStatus.RUNNING,
            ],
          },
        },
      }),
    );
    expect(
      prisma.workflowExecution.updateMany.mock.calls[0]?.[0]?.data,
    ).not.toHaveProperty('result');
  });

  it('stores the brands of a brand-limited API key on the run it starts', async () => {
    const { prisma, service } = makeService();

    await runWithBrandLimit(['brand-1'], () =>
      service.createExecution('user-1', 'org-1', {
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      }),
    );

    expect(prisma.workflowExecution.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          result: expect.objectContaining({
            metadata: expect.objectContaining({ brandLimit: ['brand-1'] }),
          }),
        }),
      }),
    );
  });

  it.each([
    { expected: undefined, trigger: WorkflowExecutionTrigger.MANUAL },
    { expected: ['brand-1'], trigger: WorkflowExecutionTrigger.SCHEDULED },
    { expected: ['brand-1'], trigger: WorkflowExecutionTrigger.EVENT },
  ])(
    'holds a $trigger run of a version a limited key saved to $expected',
    async ({ expected, trigger }) => {
      const { prisma, service } = makeService();
      prisma.workflowVersion.findFirst.mockResolvedValue({
        graph: { brandLimit: ['brand-1'] },
      });

      await service.createExecution('user-1', 'org-1', {
        trigger,
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      });

      const data = prisma.workflowExecution.create.mock.calls[0]?.[0]?.data as {
        result: { metadata?: { brandLimit?: string[] } };
      };
      expect(data.result.metadata?.brandLimit).toEqual(expected);
    },
  );

  it('stores the background run retention policy as scalar state', async () => {
    const { prisma, service } = makeService();

    await service.createExecution('user-1', 'org-1', {
      metadata: { runRetention: 'background' },
      workflowId: 'workflow-1',
      workflowVersionId: 'version-1',
    });

    expect(prisma.workflowExecution.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ retentionPolicy: 'background' }),
      }),
    );
  });

  it('stores the kept retention policy so the run is never purged', async () => {
    const { prisma, service } = makeService();

    await service.createExecution('user-1', 'org-1', {
      metadata: { runRetention: 'kept' },
      workflowId: 'workflow-1',
      workflowVersionId: 'version-1',
    });

    expect(prisma.workflowExecution.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ retentionPolicy: 'kept' }),
      }),
    );
  });

  it('sets purgeAt one day after a background run succeeds', async () => {
    {
      const retentionPolicy = 'background';
      const { prisma, service } = makeService();
      prisma.workflowExecution.findFirst.mockResolvedValue({
        estimatedDurationMs: 1000,
        organizationId: 'org-1',
        result: {},
        retentionPolicy,
        startedAt: new Date('2026-06-29T00:00:00.000Z'),
        trigger: 'manual',
        userId: 'actor-user-1',
        workflow: { label: 'Daily Posts', metadata: null, userId: 'owner-1' },
        workflowId: 'workflow-1',
      });

      await service.completeExecution('execution-1', 'org-1');

      const data = prisma.workflowExecution.updateMany.mock.calls[0]?.[0]
        ?.data as { completedAt: Date; purgeAt: Date };
      expect(data.purgeAt.getTime() - data.completedAt.getTime()).toBe(
        24 * 60 * 60 * 1000,
      );
    }
  });

  it('sets no purgeAt when a run without a background policy succeeds', async () => {
    const { prisma, service } = makeService();
    prisma.workflowExecution.findFirst.mockResolvedValue({
      estimatedDurationMs: 1000,
      organizationId: 'org-1',
      result: {},
      retentionPolicy: null,
      startedAt: new Date('2026-06-29T00:00:00.000Z'),
      trigger: 'manual',
      userId: 'actor-user-1',
      workflow: { label: 'Daily Posts', metadata: null, userId: 'owner-1' },
      workflowId: 'workflow-1',
    });

    await service.completeExecution('execution-1', 'org-1');

    expect(
      prisma.workflowExecution.updateMany.mock.calls[0]?.[0]?.data,
    ).not.toHaveProperty('purgeAt');
  });

  it('sets purgeAt fourteen days after a background run fails', async () => {
    const { prisma, service } = makeService();
    prisma.workflowExecution.findFirst.mockResolvedValue({
      estimatedDurationMs: 1000,
      organizationId: 'org-1',
      result: {},
      retentionPolicy: 'background',
      startedAt: new Date('2026-06-29T00:00:00.000Z'),
      trigger: 'manual',
      userId: 'actor-user-1',
      workflow: { label: 'Daily Posts', metadata: null, userId: 'owner-1' },
      workflowId: 'workflow-1',
    });

    await service.completeExecution('execution-1', 'org-1', 'node blew up');

    const data = prisma.workflowExecution.updateMany.mock.calls[0]?.[0]
      ?.data as { completedAt: Date; purgeAt: Date };
    expect(data.purgeAt.getTime() - data.completedAt.getTime()).toBe(
      14 * 24 * 60 * 60 * 1000,
    );
  });

  it('recovers a transaction start timeout and settles the execution once', async () => {
    const billing = { closeTerminal: vi.fn() };
    const { prisma, service, activityRecorder, workflowEventWebhookService } =
      makeService(billing);
    prisma.$transaction.mockRejectedValueOnce(
      Object.assign(
        new Error('Unable to start a transaction in the given time'),
        { code: 'P2028' },
      ),
    );
    await expect(
      service.completeExecution('execution-1', 'org-1'),
    ).resolves.not.toBeNull();
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(prisma.workflowExecution.updateMany).toHaveBeenCalledTimes(1);
    expect(activityRecorder.afterCommit).toHaveBeenCalledTimes(1);
    expect(billing.closeTerminal).toHaveBeenCalledTimes(1);
    expect(
      workflowEventWebhookService.emitExecutionOutcome,
    ).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Unable to start a transaction in the given time', 5],
    ['Transaction already closed', 1],
  ] as const)(
    'surfaces %s without emitting a terminal outcome',
    async (message, attempts) => {
      vi.useFakeTimers();
      try {
        const billing = { closeTerminal: vi.fn() };
        const {
          prisma,
          service,
          activityRecorder,
          workflowEventWebhookService,
        } = makeService(billing);
        const error = Object.assign(new Error(message), { code: 'P2028' });
        prisma.$transaction.mockRejectedValue(error);
        const rejection = expect(
          service.completeExecution('execution-1', 'org-1'),
        ).rejects.toBe(error);
        await vi.runAllTimersAsync();
        await rejection;
        expect(prisma.$transaction).toHaveBeenCalledTimes(attempts);
        expect(prisma.workflowExecution.updateMany).not.toHaveBeenCalled();
        expect(activityRecorder.afterCommit).not.toHaveBeenCalled();
        expect(billing.closeTerminal).not.toHaveBeenCalled();
        expect(
          workflowEventWebhookService.emitExecutionOutcome,
        ).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('creates one terminal outcome when concurrent completion attempts race', async () => {
    const { prisma, service, workflowEventWebhookService, activityRecorder } =
      makeService();
    prisma.workflowExecution.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    await expect(
      service.completeExecution('execution-1', 'org-1'),
    ).resolves.not.toBe(null);
    await expect(
      service.completeExecution('execution-1', 'org-1', 'Provider timed out'),
    ).resolves.toBeNull();

    expect(activityRecorder.recordInTransaction).toHaveBeenCalledTimes(1);
    expect(activityRecorder.afterCommit).toHaveBeenCalledTimes(1);
    expect(
      workflowEventWebhookService.emitExecutionOutcome,
    ).toHaveBeenCalledTimes(1);
    expect(activityRecorder.recordInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        key: ActivityKey.WORKFLOW_EXECUTION_COMPLETED,
      }),
    );
  });

  it('emits a terminal workflow execution webhook for both outcomes', async () => {
    const { prisma, service, workflowEventWebhookService } = makeService();
    prisma.workflowExecution.findFirst.mockResolvedValue({
      creditsUsed: 12,
      failedNodeId: 'node-3',
      organizationId: 'org-1',
      result: {},
      startedAt: new Date('2026-06-29T00:00:00.000Z'),
      trigger: 'scheduled',
      userId: 'actor-user-1',
      workflow: {
        label: 'Daily Posts',
        metadata: null,
        userId: 'owner-user-1',
      },
      workflowId: 'workflow-1',
    });
    await service.completeExecution('execution-1', 'org-1');
    await service.completeExecution(
      'execution-1',
      'org-1',
      'Provider timed out',
    );

    expect(
      workflowEventWebhookService.emitExecutionOutcome,
    ).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        creditsUsed: 12,
        errorMessage: null,
        executionId: 'execution-1',
        organizationId: 'org-1',
        progress: 100,
        status: SharedWorkflowExecutionStatus.COMPLETED,
        trigger: 'scheduled',
        workflowId: 'workflow-1',
      }),
    );
    expect(
      workflowEventWebhookService.emitExecutionOutcome,
    ).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        errorMessage: 'Provider timed out',
        failedNodeId: 'node-3',
        status: SharedWorkflowExecutionStatus.FAILED,
      }),
    );
  });

  it('upserts one child node result without rewriting execution.result', async () => {
    const { prisma, service } = makeService();
    prisma.$queryRaw.mockResolvedValue([
      {
        id: 'execution-1',
        progress: 50,
      },
    ]);

    await expect(
      service.updateNodeResult(
        'execution-1',
        {
          nodeId: 'node-1',
          nodeType: 'input',
          status: SharedWorkflowExecutionStatus.COMPLETED,
        },
        2,
      ),
    ).resolves.toEqual({
      id: 'execution-1',
      metadata: {},
      progress: 50,
    });

    const query = prisma.$queryRaw.mock.calls[0]?.[0] as { sql: string };
    const sql = query.sql.replace(/\s+/g, ' ').trim();

    expect(sql).toContain('INSERT INTO workflow_execution_node_results');
    expect(sql).toContain(
      'ON CONFLICT ("executionId", "nodeId") DO UPDATE SET',
    );
    expect(sql).toContain('UPDATE workflow_executions AS execution');
    expect(sql).toContain('RETURNING execution.id, execution.progress');
    expect(sql).not.toContain('jsonb_array_elements');
    expect(sql).not.toContain('execution.result');
    expect(prisma.workflowExecution.findFirst).not.toHaveBeenCalled();
    expect(prisma.workflowExecution.update).not.toHaveBeenCalled();
  });

  it('casts every interpolated parameter so postgres can infer its type', async () => {
    const { prisma, service } = makeService();
    prisma.$queryRaw.mockResolvedValue([{ id: 'execution-1', progress: 50 }]);

    await service.updateNodeResult('execution-1', {
      nodeId: 'node-1',
      nodeType: 'input',
      status: SharedWorkflowExecutionStatus.COMPLETED,
    });

    // Postgres cannot infer the type of a bare parameter inside `concat()` or an
    // `INSERT ... SELECT` select-list, and answers 42P18. Every placeholder in the
    // tagged template must therefore be followed immediately by an explicit cast.
    const query = prisma.$queryRaw.mock.calls[0]?.[0] as { sql: string };
    const uncastParameterIndexes = query.sql
      .split('?')
      .slice(1)
      .reduce<number[]>((indexes, chunk, index) => {
        if (!chunk.trimStart().startsWith('::')) {
          indexes.push(index + 1);
        }
        return indexes;
      }, []);

    expect(uncastParameterIndexes).toEqual([]);
  });

  it('writes the ETA columns in the node-result statement when given', async () => {
    const { prisma, service } = makeService();
    prisma.$queryRaw.mockResolvedValue([{ id: 'execution-1', progress: 50 }]);

    await service.updateNodeResult(
      'execution-1',
      {
        nodeId: 'node-1',
        nodeType: 'input',
        status: SharedWorkflowExecutionStatus.COMPLETED,
      },
      undefined,
      {
        currentPhase: 'Completed node-1',
        lastEtaUpdateAt: '2026-11-04T12:00:00.000Z',
        remainingDurationMs: 4_000,
      },
    );

    const query = prisma.$queryRaw.mock.calls[0]?.[0] as {
      sql: string;
      values: unknown[];
    };
    expect(query.sql).toContain('"etaCurrentPhase" = COALESCE(');
    expect(query.values).toEqual(
      expect.arrayContaining([
        'Completed node-1',
        4_000,
        new Date('2026-11-04T12:00:00.000Z'),
      ]),
    );
  });

  it('reads scalar runtime state for delay resume ETA updates', async () => {
    const { prisma, service } = makeService();
    const startedAt = new Date('2026-06-29T00:00:00.000Z');
    prisma.workflowExecution.findFirst.mockResolvedValue({
      estimatedDurationMs: 12_000,
      etaCurrentPhase: 'Waiting',
      isDeleted: false,
      progress: 37,
      result: { metadata: { surface: 'delay' } },
      startedAt,
    });

    await expect(
      service.getRuntimeState('execution-1', 'org-1'),
    ).resolves.toEqual({
      metadata: {
        eta: {
          currentPhase: 'Waiting',
          estimatedDurationMs: 12_000,
        },
        surface: 'delay',
      },
      progress: 37,
      startedAt,
    });
    expect(prisma.workflowExecution.findFirst).toHaveBeenCalledWith({
      select: {
        creditsUsed: true,
        durationMs: true,
        estimatedDurationMs: true,
        etaConfidence: true,
        etaCurrentPhase: true,
        etaUpdatedAt: true,
        failedNodeId: true,
        isDeleted: true,
        progress: true,
        remainingDurationMs: true,
        result: true,
        startedAt: true,
      },
      where: { id: 'execution-1', isDeleted: false, organizationId: 'org-1' },
    });
  });

  it('treats deleted execution runtime state as missing', async () => {
    const { prisma, service } = makeService();
    prisma.workflowExecution.findFirst.mockResolvedValue({
      isDeleted: true,
      result: { progress: 50 },
      startedAt: new Date('2026-06-29T00:00:00.000Z'),
    });

    await expect(
      service.getRuntimeState('execution-1', 'org-1'),
    ).resolves.toBeNull();
  });

  it('patches credits and failed node as independent scalar columns', async () => {
    const { prisma, service } = makeService();

    await service.setFailedNodeId('execution-1', 'org-1', 'node-1');
    await service.setCreditsUsed('execution-1', 'org-1', 17);

    expect(prisma.workflowExecution.update).toHaveBeenNthCalledWith(1, {
      data: { failedNodeId: 'node-1' },
      where: { id: 'execution-1', isDeleted: false, organizationId: 'org-1' },
    });
    expect(prisma.workflowExecution.update).toHaveBeenNthCalledWith(2, {
      data: { creditsUsed: 17 },
      where: { id: 'execution-1', isDeleted: false, organizationId: 'org-1' },
    });
    expect(prisma.workflowExecution.findFirst).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('returns null when the atomic metadata update misses', async () => {
    const { prisma, service } = makeService();

    await expect(
      service.updateExecutionMetadata('missing-execution', { phase: 'queued' }),
    ).resolves.toBeNull();

    expect(prisma.workflowExecution.findFirst).not.toHaveBeenCalled();
    expect(prisma.workflowExecution.update).not.toHaveBeenCalled();
  });

  it('updates execution metadata without returning the result blob', async () => {
    const { prisma, service } = makeService();
    prisma.$queryRaw.mockResolvedValue([
      {
        id: 'execution-1',
        progress: 20,
      },
    ]);

    await expect(
      service.updateExecutionMetadata('execution-1', { phase: 'running' }),
    ).resolves.toEqual({
      id: 'execution-1',
      metadata: { phase: 'running' },
      progress: 20,
    });

    const query = prisma.$queryRaw.mock.calls[0]?.[0] as readonly string[];
    const sql = query.join('?').replace(/\s+/g, ' ').trim();

    expect(sql).toContain('UPDATE workflow_executions AS execution');
    expect(sql).toContain("'{metadata}'");
    expect(sql).toContain('WHERE execution.id = ?');
    expect(sql).toContain('RETURNING execution.id, execution.progress');
    expect(sql).not.toContain('RETURNING execution.id, execution.result');
    expect(prisma.workflowExecution.findFirst).not.toHaveBeenCalled();
  });

  it('leases review-gate resolution and can complete or release that claim', async () => {
    const { prisma, service } = makeService();
    prisma.$executeRaw.mockResolvedValue(1);

    await expect(
      service.claimPendingReviewGate(
        'execution-1',
        'review-node',
        'claim-token',
      ),
    ).resolves.toBe(true);
    await expect(
      service.completePendingReviewGateClaim(
        'execution-1',
        'review-node',
        'claim-token',
      ),
    ).resolves.toBe(true);
    await expect(
      service.releasePendingReviewGateClaim(
        'execution-1',
        'review-node',
        'claim-token',
      ),
    ).resolves.toBe(true);

    const statements = prisma.$executeRaw.mock.calls.map((call) =>
      (call[0] as readonly string[]).join('?').replace(/\s+/g, ' ').trim(),
    );
    expect(statements[0]).toContain(
      "'{metadata,pendingApproval,resolutionClaim}'",
    );
    expect(statements[0]).toContain("'expiresAtMs'");
    expect(statements[1]).toContain(
      "'{metadata,pendingApproval}', 'null'::jsonb",
    );
    expect(statements[2]).toContain("- 'resolutionClaim'");
  });

  it('writes ETA snapshots onto scalar columns without returning result JSON', async () => {
    const { prisma, service } = makeService();
    prisma.workflowExecution.update.mockResolvedValue({
      id: 'execution-1',
      progress: 40,
    });

    await expect(
      service.updateExecutionProgress('execution-1', 'org-1', {
        eta: {
          currentPhase: 'Running image',
          estimatedDurationMs: 20_000,
          remainingDurationMs: 12_000,
        },
        progress: 40,
      }),
    ).resolves.toEqual({
      id: 'execution-1',
      metadata: {
        eta: {
          currentPhase: 'Running image',
          estimatedDurationMs: 20_000,
          remainingDurationMs: 12_000,
        },
      },
      progress: 40,
    });

    expect(prisma.workflowExecution.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          etaCurrentPhase: 'Running image',
          estimatedDurationMs: 20_000,
          progress: 40,
          remainingDurationMs: 12_000,
        }),
        select: { id: true, progress: true },
        where: { id: 'execution-1', isDeleted: false, organizationId: 'org-1' },
      }),
    );
  });

  it('preserves concurrent creditsUsed and failedNodeId under terminal completion', async () => {
    const { prisma, service, workflowEventWebhookService } = makeService();
    prisma.workflowExecution.findFirst
      .mockResolvedValueOnce({
        creditsUsed: 0,
        failedNodeId: null,
        organizationId: 'org-1',
        result: {},
        startedAt: new Date('2026-06-29T00:00:00.000Z'),
        trigger: 'manual',
        userId: 'actor-user-1',
        workflow: {
          label: 'Daily Posts',
          metadata: null,
          userId: 'owner-user-1',
        },
        workflowId: 'workflow-1',
      })
      .mockResolvedValueOnce({
        creditsUsed: 17,
        failedNodeId: 'node-1',
        id: 'execution-1',
      });
    await Promise.all([
      service.setCreditsUsed('execution-1', 'org-1', 17),
      service.setFailedNodeId('execution-1', 'org-1', 'node-1'),
      service.completeExecution('execution-1', 'org-1', 'Provider timed out', {
        creditsUsed: 17,
        failedNodeId: 'node-1',
      }),
    ]);

    const completionWrite = prisma.workflowExecution.updateMany.mock.calls.find(
      (call) => call[0]?.data?.status === PrismaWorkflowExecutionStatus.FAILED,
    )?.[0];

    expect(completionWrite?.data).toEqual(
      expect.objectContaining({
        creditsUsed: 17,
        failedNodeId: 'node-1',
        progress: 100,
        status: PrismaWorkflowExecutionStatus.FAILED,
      }),
    );
    expect(completionWrite?.data).not.toHaveProperty('result');
    expect(
      workflowEventWebhookService.emitExecutionOutcome,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        creditsUsed: 17,
        failedNodeId: 'node-1',
        status: SharedWorkflowExecutionStatus.FAILED,
      }),
    );
  });

  it('records the workflow owner delivery in the terminal transaction', async () => {
    const { service, activityRecorder } = makeService();

    await service.completeExecution('execution-1', 'org-1');

    expect(activityRecorder.recordInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        alert: expect.objectContaining({ actorUserId: 'actor-user-1' }),
        entityId: 'execution-1',
        key: ActivityKey.WORKFLOW_EXECUTION_COMPLETED,
        userId: 'owner-user-1',
      }),
    );
    expect(activityRecorder.afterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ pendingDeliveryIds: ['delivery-1'] }),
    );
  });

  it('targets the tenant actor for a hidden system workflow failure', async () => {
    const { prisma, service, activityRecorder } = makeService();
    prisma.workflowExecution.findFirst.mockResolvedValueOnce({
      organizationId: 'org-1',
      result: {},
      startedAt: new Date('2026-06-29T00:00:00.000Z'),
      trigger: 'manual',
      userId: 'actor-user-1',
      workflow: {
        label: 'Hidden Workflow',
        metadata: {
          sourceType: 'hidden-system-workflow',
          systemWorkflow: {
            canonicalId: 'hidden-workflow',
            changeSummary: 'Initial system workflow template version.',
            credentialPolicy: 'tenant-connected-account',
            duplicable: false,
            immutable: true,
            kind: 'system-workflow',
            owner: 'genfeed',
            productizationIssue: 1011,
            version: 1,
            visibility: 'internal',
          },
        },
        userId: 'genfeed-public-tools',
      },
      workflowId: 'workflow-1',
    });

    await service.completeExecution(
      'execution-1',
      'org-1',
      'HTTP 429 too many requests',
    );

    expect(activityRecorder.recordInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        alert: expect.objectContaining({ actorUserId: 'actor-user-1' }),
        userId: 'actor-user-1',
      }),
    );
  });
  it('persists failure classification and outbox payload in the same terminal transition', async () => {
    const { prisma, service, activityRecorder } = makeService();
    await service.completeExecution(
      'execution-1',
      'org-1',
      'HTTP 429 too many requests',
    );
    const data = prisma.workflowExecution.updateMany.mock.calls[0][0].data;
    expect(data.failureReason).toBe('RATE_LIMITED');
    expect(data.failure).toEqual(
      expect.objectContaining({
        reason: 'RATE_LIMITED',
        title: 'Provider rate limited',
        recovery: expect.any(String),
      }),
    );
    expect(activityRecorder.recordInTransaction).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        alert: expect.objectContaining({
          payload: expect.objectContaining({
            error: 'HTTP 429 too many requests',
            failure: null,
          }),
        }),
        key: ActivityKey.WORKFLOW_EXECUTION_FAILED,
      }),
    );
  });

  it('does not create another failure notification after a terminal race', async () => {
    const { prisma, service, activityRecorder } = makeService();
    prisma.workflowExecution.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(
      await service.completeExecution('execution-1', 'org-1', 'HTTP 429'),
    ).toBeNull();
    expect(activityRecorder.recordInTransaction).not.toHaveBeenCalled();
    expect(activityRecorder.afterCommit).not.toHaveBeenCalled();
  });

  it.each([
    'agent.turn.execute',
    'agent.thread.ui-action',
    'agent.thread.input-response',
  ])(
    'routes the terminal failure of %s to the agent topic',
    async (canonicalId) => {
      const { service, prisma, activityRecorder } = makeService();
      prisma.workflowExecution.findFirst.mockResolvedValueOnce({
        organizationId: 'org-1',
        startedAt: null,
        estimatedDurationMs: null,
        trigger: 'manual',
        userId: 'actor-user-1',
        workflowId: 'workflow-1',
        workflow: {
          label: 'Agent',
          userId: 'genfeed-public-tools',
          metadata: {
            sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
            systemWorkflow: buildHiddenSystemWorkflowMetadata({ canonicalId }),
          },
        },
      });
      await service.completeExecution('execution-1', 'org-1', 'HTTP 429');
      expect(activityRecorder.recordInTransaction).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({
          key: ActivityKey.AGENT_RUN_FAILED,
          userId: 'actor-user-1',
        }),
      );
    },
  );

  it.each([
    'agent.turn.execute',
    'agent.thread.ui-action',
    'agent.thread.input-response',
    'knowledge.source.ingest',
    'knowledge.source.backfill',
  ])(
    'does not notify Workflow completed when %s succeeds',
    async (canonicalId) => {
      const { service, prisma, activityRecorder } = makeService();
      prisma.workflowExecution.findFirst.mockResolvedValueOnce({
        organizationId: 'org-1',
        startedAt: null,
        estimatedDurationMs: null,
        trigger: 'manual',
        userId: 'actor-user-1',
        workflowId: 'workflow-1',
        workflow: {
          label: 'Agent',
          userId: 'genfeed-public-tools',
          metadata: {
            sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
            systemWorkflow: buildHiddenSystemWorkflowMetadata({ canonicalId }),
          },
        },
      });
      await service.completeExecution('execution-1', 'org-1');
      expect(activityRecorder.recordInTransaction).not.toHaveBeenCalled();
      expect(activityRecorder.afterCommit).not.toHaveBeenCalled();
    },
  );

  it.each(
    [
      'lifecycle-email.delivery',
      'lifecycle-email.scheduling',
      'lifecycle-email.schedule-delivery',
      'lifecycle-email.cancel-checkout',
      'lifecycle-email.enqueue-delivery',
      'lifecycle-email.sweep',
      'lifecycle-email.organization',
    ].flatMap((canonicalId) => [
      {
        canonicalId,
        error: undefined,
        status: PrismaWorkflowExecutionStatus.COMPLETED,
      },
      {
        canonicalId,
        error: 'Email provider temporarily unavailable',
        status: PrismaWorkflowExecutionStatus.FAILED,
      },
    ]),
  )(
    'keeps $status execution state and webhooks without notification recursion for $canonicalId',
    async ({ canonicalId, error, status }) => {
      const { service, prisma, activityRecorder, workflowEventWebhookService } =
        makeService();
      prisma.workflowExecution.findFirst.mockResolvedValueOnce({
        organizationId: 'org-1',
        startedAt: null,
        estimatedDurationMs: null,
        trigger: 'scheduled',
        userId: 'actor-user-1',
        workflowId: 'internal-email-workflow-1',
        workflow: {
          label: 'System email maintenance',
          userId: 'genfeed-public-tools',
          metadata: {
            sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
            systemWorkflow: buildHiddenSystemWorkflowMetadata({ canonicalId }),
          },
        },
      });

      await expect(
        service.completeExecution('execution-1', 'org-1', error),
      ).resolves.not.toBeNull();
      expect(prisma.workflowExecution.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status,
            completedAt: expect.any(Date),
            progress: 100,
          }),
          where: expect.objectContaining({
            id: 'execution-1',
            organizationId: 'org-1',
            isDeleted: false,
          }),
        }),
      );
      expect(
        workflowEventWebhookService.emitExecutionOutcome,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 'org-1',
          workflowId: 'internal-email-workflow-1',
          executionId: 'execution-1',
          errorMessage: error ?? null,
          status: error
            ? SharedWorkflowExecutionStatus.FAILED
            : SharedWorkflowExecutionStatus.COMPLETED,
        }),
      );
      expect(activityRecorder.recordInTransaction).not.toHaveBeenCalled();
      expect(activityRecorder.afterCommit).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, 'Provider timed out'])(
    'still notifies a user-owned workflow with an email-like canonical ID (error=%s)',
    async (error) => {
      const { service, prisma, activityRecorder } = makeService();
      prisma.workflowExecution.findFirst.mockResolvedValueOnce({
        organizationId: 'org-1',
        startedAt: null,
        estimatedDurationMs: null,
        trigger: 'manual',
        userId: 'actor-user-1',
        workflowId: 'workflow-1',
        workflow: {
          label: 'My email workflow',
          userId: 'owner-user-1',
          metadata: {
            sourceType: 'user-workflow',
            systemWorkflow: buildHiddenSystemWorkflowMetadata({
              canonicalId: 'lifecycle-email.delivery',
            }),
          },
        },
      });
      await service.completeExecution('execution-1', 'org-1', error);
      expect(activityRecorder.recordInTransaction).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({
          key: error
            ? ActivityKey.WORKFLOW_EXECUTION_FAILED
            : ActivityKey.WORKFLOW_EXECUTION_COMPLETED,
          userId: 'owner-user-1',
        }),
      );
      expect(activityRecorder.afterCommit).toHaveBeenCalledWith(
        expect.objectContaining({ pendingDeliveryIds: ['delivery-1'] }),
      );
    },
  );

  describe('pending review gates', () => {
    type RunningWhere = {
      OR?: [
        { createdAt: { gt: Date } },
        { AND: [{ createdAt: Date }, { id: { gt: string } }] },
      ];
    };

    const makeRunningRow = (index: number, paused: boolean) => ({
      // Rows share timestamps, so a page boundary can fall inside a tie.
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, Math.floor(index / 7))),
      id: `execution-${String(index).padStart(4, '0')}`,
      organizationId: 'org-1',
      result: paused
        ? {
            metadata: {
              pendingApproval: {
                nodeId: `review-${index}`,
                requestedAt: '2026-01-01T00:00:00.000Z',
              },
            },
          }
        : {},
      workflowId: 'workflow-1',
    });

    it('finds gates paused behind a large backlog of running executions', async () => {
      const harness = makeService();
      const rows = Array.from({ length: 1203 }, (_, index) =>
        makeRunningRow(index, index === 3 || index >= 1200),
      );
      harness.prisma.workflowExecution.findMany.mockImplementation(
        async ({ take, where }: { take: number; where: RunningWhere }) => {
          const after = where.OR?.[1].AND;
          return rows
            .filter(
              (row) =>
                !after ||
                row.createdAt > after[0].createdAt ||
                (row.createdAt.getTime() === after[0].createdAt.getTime() &&
                  row.id > after[1].id.gt),
            )
            .slice(0, take);
        },
      );

      const pending = await harness.service.findPendingReviewGateExecutions();

      expect(pending.map((gate) => gate.executionId)).toEqual([
        'execution-0003',
        'execution-1200',
        'execution-1201',
        'execution-1202',
      ]);
    });
  });

  describe('task rollup reads', () => {
    type ExecutionWhere = {
      id: { in: string[] };
      isDeleted: boolean;
      organizationId: string;
    };

    const rows = [
      { id: 'mine-2', organizationId: 'org-1', summary: 'second' },
      { id: 'mine-1', organizationId: 'org-1', summary: 'first' },
      { id: 'theirs', organizationId: 'org-2', summary: 'other org' },
      {
        id: 'deleted',
        isDeleted: true,
        organizationId: 'org-1',
        summary: 'deleted',
      },
    ];
    const requested = ['mine-1', 'theirs', 'deleted', 'mine-2'];

    const makeRollupService = () => {
      const harness = makeService();
      harness.prisma.workflowExecution.findMany.mockImplementation(
        async ({ where }: { where: ExecutionWhere }) =>
          rows
            .filter(
              (row) =>
                where.id.in.includes(row.id) &&
                row.organizationId === where.organizationId &&
                (row.isDeleted ?? false) === where.isDeleted,
            )
            .map((row) => ({
              id: row.id,
              progress: 40,
              result: { metadata: { summary: row.summary } },
              status: PrismaWorkflowExecutionStatus.COMPLETED,
              workflow: { label: `${row.id} workflow` },
            })),
      );
      return harness.service;
    };

    it("returns the organization's live executions in the order asked for", async () => {
      const snapshots = await makeRollupService().findRollupSnapshots(
        requested,
        'org-1',
      );

      expect(
        snapshots.map((execution) => ({
          id: execution.id,
          label: (execution.workflow as { label?: string }).label,
          progress: execution.progress,
          summary: execution.metadata?.summary,
        })),
      ).toEqual([
        {
          id: 'mine-1',
          label: 'mine-1 workflow',
          progress: 40,
          summary: 'first',
        },
        {
          id: 'mine-2',
          label: 'mine-2 workflow',
          progress: 40,
          summary: 'second',
        },
      ]);
    });

    it("reads statuses of the organization's live executions only", async () => {
      const statuses = await makeRollupService().findStatusesByIds(
        requested,
        'org-1',
      );

      expect(statuses.map((execution) => execution.id).sort()).toEqual([
        'mine-1',
        'mine-2',
      ]);
    });
  });
});
