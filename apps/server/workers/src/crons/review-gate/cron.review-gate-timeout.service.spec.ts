import type { SystemWorkflowActionExecutor } from '@api/collections/workflows/system-workflow-runner.service';
import { CronReviewGateTimeoutService } from '@workers/crons/review-gate/cron.review-gate-timeout.service';
import {
  buildReviewGateTimeoutResolveDefinition,
  buildReviewGateTimeoutSweepDefinition,
} from '@workers/crons/review-gate/review-gate-timeout-workflow-definition';
import {
  nextPageNodes,
  runSweepPages,
} from '@workers/crons/sweep-pages.fixture';

describe('review gate timeout workflows', () => {
  it('discovers timed-out gates and fans into the resolver workflow', () => {
    const sweep = buildReviewGateTimeoutSweepDefinition();
    expect(sweep.definition.nodes[1]?.data.config.actionId).toBe(
      'workflow.for-each-tenant',
    );
    expect(
      buildReviewGateTimeoutResolveDefinition().definition.nodes,
    ).toHaveLength(1);
  });
});

describe('CronReviewGateTimeoutService.resolveTimedOutReviewGates', () => {
  const HOUR_MS = 60 * 60 * 1000;

  function createService(
    pending: Array<{
      executionId: string;
      nodeId: string;
      organizationId: string;
      requestedAt: Date;
      timeoutHours: number;
      workflowId: string;
    }>,
  ) {
    const executorService = {
      findPendingReviewGateExecutions: vi.fn().mockResolvedValue(pending),
    };
    const workflowQueue = {
      queueSystemWorkflow: vi.fn().mockResolvedValue('job-1'),
    };
    const service = new CronReviewGateTimeoutService(
      executorService as never,
      { registerAction: vi.fn(), registerWorkflow: vi.fn() } as never,
      workflowQueue as never,
    );
    return { service, workflowQueue };
  }

  const gate = (requestedAt: Date) => ({
    executionId: 'execution-1',
    nodeId: 'review',
    organizationId: 'org-1',
    requestedAt,
    timeoutHours: 24,
    workflowId: 'workflow-1',
  });

  it('queues nothing when no gate is pending (#5634)', async () => {
    const { service, workflowQueue } = createService([]);

    await service.resolveTimedOutReviewGates();

    expect(workflowQueue.queueSystemWorkflow).not.toHaveBeenCalled();
  });

  it('queues nothing when every pending gate is still within its timeout (#5634)', async () => {
    const { service, workflowQueue } = createService([
      gate(new Date(Date.now() - HOUR_MS)),
    ]);

    await service.resolveTimedOutReviewGates();

    expect(workflowQueue.queueSystemWorkflow).not.toHaveBeenCalled();
  });

  it('queues the sweep when a gate has timed out', async () => {
    const { service, workflowQueue } = createService([
      gate(new Date(Date.now() - 25 * HOUR_MS)),
    ]);

    await service.resolveTimedOutReviewGates();

    expect(workflowQueue.queueSystemWorkflow).toHaveBeenCalledOnce();
    expect(workflowQueue.queueSystemWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'review_gate_timeout_sweep' }),
      expect.stringMatching(/^review-gate-timeout-sweep-\d+$/),
      expect.objectContaining({ attempts: 3 }),
    );
  });
});

describe('CronReviewGateTimeoutService actions', () => {
  const request = {
    executionId: 'execution-1',
    nodeId: 'review',
    organizationId: 'org-1',
    workflowId: 'workflow-1',
  };

  function registerActions() {
    const actions = new Map<string, SystemWorkflowActionExecutor>();
    const executorService = {
      findPendingReviewGateExecutions: vi
        .fn()
        .mockResolvedValue([
          { ...request, requestedAt: new Date(0), timeoutHours: 1 },
        ]),
      resolveTimedOutReviewGate: vi.fn().mockResolvedValue(null),
    };
    new CronReviewGateTimeoutService(
      executorService as never,
      {
        registerAction: (id: string, executor: SystemWorkflowActionExecutor) =>
          actions.set(id, executor),
        registerWorkflow: vi.fn(),
      } as never,
      {} as never,
    ).onModuleInit();
    const run = async (
      actionId: string,
      organizationId: string,
      input: Record<string, unknown> = {},
    ) =>
      actions.get(actionId)?.({
        context: { organizationId },
        input,
      } as never);
    return { executorService, run };
  }

  const sweepInput = {
    request: { requestedAt: '2026-09-10T00:00:00.000Z' },
  };

  it('discovers gates for the maintenance sweep', async () => {
    const { run } = registerActions();

    await expect(
      run('review-gate.timeout.discover', 'genfeed-public-tools', sweepInput),
    ).resolves.toEqual({ continuations: [], items: [request] });
  });

  it('discovers every expired gate in pages the fan-out accepts (#15101)', async () => {
    const executionIds = Array.from(
      { length: 1201 },
      (_, index) => `execution-${String(index).padStart(4, '0')}`,
    );
    const { executorService, run } = registerActions();
    // Listed newest first, so paging cannot lean on the order of the scan.
    executorService.findPendingReviewGateExecutions.mockResolvedValue(
      [...executionIds].reverse().map((executionId) => ({
        ...request,
        executionId,
        requestedAt: new Date(0),
        timeoutHours: 1,
      })),
    );

    const pages = await runSweepPages(
      'review-gate.timeout.discover',
      (page) =>
        run('review-gate.timeout.discover', 'genfeed-public-tools', {
          request: page,
        }),
      sweepInput.request,
    );

    expect(pages.map((page) => page.length)).toEqual([500, 500, 201]);
    expect(
      pages.flat().map((gate) => (gate as { executionId: string }).executionId),
    ).toEqual(executionIds);
  });

  it('queues the next page and keeps going past a failed gate', () => {
    const sweep = buildReviewGateTimeoutSweepDefinition();

    expect(nextPageNodes(sweep)).toEqual([
      expect.objectContaining({
        parameters: expect.objectContaining({
          childWorkflowId: sweep.canonicalId,
          mode: 'scheduled',
        }),
      }),
    ]);
    expect(sweep.definition.nodes[1]?.data.config).toMatchObject({
      parameters: { failureMode: 'collect' },
    });
  });

  it('refuses discovery inside an organization workflow', async () => {
    const { run } = registerActions();

    await expect(run('review-gate.timeout.discover', 'org-1')).rejects.toThrow(
      'runs for the maintenance sweep only',
    );
  });

  it('resolves a gate as the organization running the workflow', async () => {
    const { executorService, run } = registerActions();

    await run('review-gate.timeout.resolve', 'org-1', { request });

    expect(executorService.resolveTimedOutReviewGate).toHaveBeenCalledWith(
      'workflow-1',
      'execution-1',
      'org-1',
      'review',
    );
  });

  it('only resolves gates for the organization running the workflow', async () => {
    const { executorService, run } = registerActions();

    await expect(
      run('review-gate.timeout.resolve', 'org-2', { request }),
    ).rejects.toThrow("may only act for the workflow's own organization");
    expect(executorService.resolveTimedOutReviewGate).not.toHaveBeenCalled();
  });
});
