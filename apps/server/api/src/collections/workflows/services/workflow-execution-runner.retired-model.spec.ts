import { WorkflowEngineConverterService } from '@api/collections/workflows/services/workflow-engine-converter.service';
import { WorkflowExecutionGraphService } from '@api/collections/workflows/services/workflow-execution-graph.service';
import { WorkflowExecutionRunnerService } from '@api/collections/workflows/services/workflow-execution-runner.service';
import type { TriggerEvent } from '@api/collections/workflows/services/workflow-executor.types';
import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import {
  ModelLifecycle,
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock(
  '@api/collections/workflow-executions/services/workflow-node-credits',
  () => ({ sumPersistedNodeCredits: vi.fn().mockResolvedValue(0) }),
);
vi.mock(
  '@api/collections/workflow-executions/services/workflow-cost-estimate',
  () => ({ captureWorkflowCostEstimate: vi.fn().mockResolvedValue(undefined) }),
);

type ModelRow = {
  isDeleted: boolean;
  key: string;
  label: string;
  lifecycle: ModelLifecycle;
  organizationId: string | null;
};

/**
 * A run whose node names a retired model fails at the start, naming the
 * model, before any node is dispatched. The graph runner is the provider
 * boundary: when it never runs, nothing was dispatched or billed.
 */
describe('WorkflowExecutionRunnerService retired model at run start', () => {
  const converter = new WorkflowEngineConverterService();
  const models: ModelRow[] = [];
  const prisma = {
    model: {
      // Evaluates the filter the check sends, so a wrong filter shows up as a
      // wrong answer rather than as a call-count mismatch.
      findMany: async (args: {
        where: {
          AND: Array<{ OR: Array<{ organizationId: string | null }> }>;
          isDeleted: boolean;
          OR: Array<{ key: { endsWith: string } | { in: string[] } }>;
        };
      }) =>
        models.filter(
          (row) =>
            row.isDeleted === args.where.isDeleted &&
            args.where.OR.some((match) =>
              'in' in match.key
                ? match.key.in.includes(row.key)
                : row.key.endsWith(match.key.endsWith),
            ) &&
            args.where.AND.every((clause) =>
              clause.OR.some(
                (scope) => scope.organizationId === row.organizationId,
              ),
            ),
        ),
    },
    workflow: { update: vi.fn() },
  };
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const engineAdapter = {
    applyRuntimeInputValues: (
      ...args: Parameters<typeof converter.applyRuntimeInputValues>
    ) => converter.applyRuntimeInputValues(...args),
    convertToExecutableWorkflow: (
      ...args: Parameters<typeof converter.convertToExecutableWorkflow>
    ) => converter.convertToExecutableWorkflow(...args),
  };
  const failedExecutions: Array<{ error: string; id: string }> = [];
  const dispatchedGraphs: string[] = [];
  const executionsService = {
    captureMissingCostEstimate: vi.fn(),
    completeExecution: async (id: string, _org: string, error?: string) => {
      failedExecutions.push({ error: error ?? '', id });
      return { metadata: undefined };
    },
    createExecution: async () => ({ id: 'execution-1' }),
    startExecution: async () => true,
  };
  const progressService = {
    clearEtaPlan: vi.fn(),
    emitEvent: vi.fn(),
    extractEtaFromMetadata: vi.fn(),
    publishWorkflowTaskUpdate: vi.fn(),
    rememberEtaPlan: vi.fn(),
  };
  const finalizer = {
    finalizeExecution: vi.fn(),
    mapRunResultToExecutionStatus: vi.fn(),
  };
  const graphRunner = {
    executeNodeGraph: async () => {
      dispatchedGraphs.push('dispatched');
      return {
        completedAt: new Date(),
        nodeResults: new Map(),
        runId: 'execution-1',
        startedAt: new Date(),
        status: 'completed',
        totalCreditsUsed: 0,
        workflowId: 'workflow-1',
      };
    },
  };

  const buildWorkflow = (model: string) => ({
    brandId: null,
    edges: [],
    id: 'workflow-1',
    inputVariables: [],
    lockedNodeIds: [],
    nodes: [
      {
        data: {
          config: { actionId: 'imageGen', parameters: { model } },
          label: 'Generate',
        },
        id: 'generate',
        position: { x: 0, y: 0 },
        type: 'genfeedAction',
      },
    ],
    organizationId: 'org-1',
    userId: 'user-1',
    versionId: 'version-1',
  });
  const event: TriggerEvent = {
    data: {},
    organizationId: 'org-1',
    platform: 'manual',
    type: 'manual',
    userId: 'user-1',
  };
  const modelRow = (overrides: Partial<ModelRow>): ModelRow => ({
    isDeleted: false,
    key: 'vendor/model',
    label: 'Vendor Model',
    lifecycle: ModelLifecycle.AVAILABLE,
    organizationId: null,
    ...overrides,
  });

  let runner: WorkflowExecutionRunnerService;
  const run = (model: string) =>
    runner.executeWorkflowDocument(
      buildWorkflow(model) as never,
      event,
      WorkflowExecutionTrigger.MANUAL,
    );

  beforeEach(() => {
    vi.clearAllMocks();
    models.length = 0;
    failedExecutions.length = 0;
    dispatchedGraphs.length = 0;
    finalizer.finalizeExecution.mockResolvedValue({ metadata: undefined });
    finalizer.mapRunResultToExecutionStatus.mockReturnValue(
      WorkflowExecutionStatus.COMPLETED,
    );
    runner = new WorkflowExecutionRunnerService(
      prisma as never,
      logger as never,
      engineAdapter as never,
      executionsService as never,
      { getWorkflowLabel: () => 'Review workflow' } as never,
      new WorkflowExecutionGraphService(),
      progressService as never,
      finalizer as never,
      graphRunner as never,
      undefined,
    );
  });

  it('fails the run naming the retired model and dispatches nothing', async () => {
    models.push(
      modelRow({
        key: 'vendor/old',
        label: 'Old Flux',
        lifecycle: ModelLifecycle.RETIRED,
      }),
    );

    const failure = await run('vendor/old').catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RetiredModelException);
    expect((failure as RetiredModelException).message).toBe(
      'The model Old Flux was retired. Pick a new model, then run it again.',
    );
    expect(dispatchedGraphs).toEqual([]);
    expect(failedExecutions).toEqual([
      {
        error:
          'The model Old Flux was retired. Pick a new model, then run it again.',
        id: 'execution-1',
      },
    ]);
  });

  it('fails the run for a retired model owned by the organization', async () => {
    models.push(
      modelRow({
        key: 'org/custom',
        lifecycle: ModelLifecycle.RETIRED,
        organizationId: 'org-1',
      }),
    );

    const failure = await run('org/custom').catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RetiredModelException);
    expect(dispatchedGraphs).toEqual([]);
  });

  it('still runs a legacy model', async () => {
    models.push(modelRow({ lifecycle: ModelLifecycle.LEGACY }));

    const result = await run('vendor/model');

    expect(result.status).toBe(WorkflowExecutionStatus.COMPLETED);
    expect(dispatchedGraphs).toEqual(['dispatched']);
  });

  it('ignores a retired model that belongs to another organization', async () => {
    models.push(
      modelRow({
        lifecycle: ModelLifecycle.RETIRED,
        organizationId: 'org-2',
      }),
    );

    const result = await run('vendor/model');

    expect(result.status).toBe(WorkflowExecutionStatus.COMPLETED);
    expect(dispatchedGraphs).toEqual(['dispatched']);
  });
});
