import { WorkflowEngineConverterService } from '@api/collections/workflows/services/workflow-engine-converter.service';
import { WorkflowExecutionGraphService } from '@api/collections/workflows/services/workflow-execution-graph.service';
import { WorkflowExecutionRunnerService } from '@api/collections/workflows/services/workflow-execution-runner.service';
import type { TriggerEvent } from '@api/collections/workflows/services/workflow-executor.types';
import { WorkflowExecutionTrigger } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock(
  '@api/collections/workflow-executions/services/workflow-cost-estimate',
  () => ({ captureWorkflowCostEstimate: vi.fn().mockResolvedValue(undefined) }),
);

/**
 * Admission runs after the run row is created. When it refuses the run (an
 * unavailable model, an unresolved provider contract), the row must close as
 * failed with that reason instead of staying PENDING with no node results.
 */
describe('WorkflowExecutionRunnerService refused admission', () => {
  const converter = new WorkflowEngineConverterService();
  const refusal = new Error(
    'Workflow selected media operations are unresolved: generate-video',
  );
  const completedExecutions: Array<{ error?: string; id: string }> = [];
  const dispatchedGraphs: string[] = [];
  const executionsService = {
    captureMissingCostEstimate: vi.fn(),
    completeExecution: async (id: string, _org: string, error?: string) => {
      completedExecutions.push({ error, id });
      return { metadata: undefined };
    },
    createExecution: async () => ({ id: 'execution-1' }),
    startExecution: vi.fn(async () => true),
  };
  const admissionPlan = { fundExecution: vi.fn() };
  const event: TriggerEvent = {
    data: {},
    organizationId: 'org-1',
    platform: 'manual',
    type: 'manual',
    userId: 'user-1',
  };
  const workflow = {
    brandId: null,
    edges: [],
    id: 'workflow-1',
    inputVariables: [],
    lockedNodeIds: [],
    nodes: [
      {
        data: {
          config: { actionId: 'videoGen', parameters: { model: 'a/b' } },
          label: 'Generate',
        },
        id: 'generate-video',
        position: { x: 0, y: 0 },
        type: 'genfeedAction',
      },
    ],
    organizationId: 'org-1',
    userId: 'user-1',
    versionId: 'version-1',
  };

  let runner: WorkflowExecutionRunnerService;

  beforeEach(() => {
    vi.clearAllMocks();
    completedExecutions.length = 0;
    dispatchedGraphs.length = 0;
    runner = new WorkflowExecutionRunnerService(
      { model: { findMany: async () => [] } } as never,
      { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
      {
        applyRuntimeInputValues: (
          ...args: Parameters<typeof converter.applyRuntimeInputValues>
        ) => converter.applyRuntimeInputValues(...args),
        convertToExecutableWorkflow: (
          ...args: Parameters<typeof converter.convertToExecutableWorkflow>
        ) => converter.convertToExecutableWorkflow(...args),
      } as never,
      executionsService as never,
      { getWorkflowLabel: () => 'Video workflow' } as never,
      new WorkflowExecutionGraphService(),
      {
        clearEtaPlan: vi.fn(),
        emitEvent: vi.fn(),
        rememberEtaPlan: vi.fn(),
      } as never,
      {} as never,
      {
        executeNodeGraph: async () => {
          dispatchedGraphs.push('dispatched');
          throw new Error('unreachable');
        },
      } as never,
      undefined,
      admissionPlan as never,
    );
  });

  it('closes the run as failed with the admission reason', async () => {
    admissionPlan.fundExecution.mockRejectedValue(refusal);

    const failure = await runner
      .executeWorkflowDocument(
        workflow as never,
        event,
        WorkflowExecutionTrigger.MANUAL,
      )
      .catch((error: unknown) => error);

    expect(failure).toBe(refusal);
    expect(completedExecutions).toEqual([
      { error: refusal.message, id: 'execution-1' },
    ]);
    expect(executionsService.startExecution).not.toHaveBeenCalled();
    expect(dispatchedGraphs).toEqual([]);
  });
});
