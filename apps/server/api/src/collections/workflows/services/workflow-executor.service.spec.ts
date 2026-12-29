import { AgentCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import { WorkflowEngineConverterService } from '@api/collections/workflows/services/workflow-engine-converter.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { WorkflowRunControlService } from '@api/collections/workflows/services/workflow-run-control.service';
import { WorkflowFundingAdmissionClosedException } from '@api/exceptions/business-logic.exception';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import {
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
  WorkflowStatus,
} from '@genfeedai/contracts';
import { WORKFLOW_EXECUTION_QUEUE } from '@genfeedai/contracts/queue';
import {
  createExecutableActionNode,
  type ExecutableNode,
  type ExecutableWorkflow,
  type NodeExecutionResult,
} from '@genfeedai/workflows/engine';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const converter = new WorkflowEngineConverterService();
const WORKFLOW_VERSION_ID = 'workflow-version-1';

function currentVersion(input: {
  edges?: unknown[];
  inputVariables?: unknown[];
  lockedNodeIds?: string[];
  nodes?: unknown[];
}) {
  return {
    graph: {
      edges: input.edges ?? [],
      lockedNodeIds: input.lockedNodeIds ?? [],
      nodes: input.nodes ?? [],
    },
    id: WORKFLOW_VERSION_ID,
    inputSchema: input.inputVariables ?? [],
    version: 1,
  };
}

function pinnedVersion(input: {
  brandId?: string;
  edges?: unknown[];
  id: string;
  inputVariables?: unknown[];
  isDeleted?: boolean;
  label: string;
  nodes?: unknown[];
}) {
  const version = currentVersion(input);
  return {
    ...version,
    organizationId: 'org-1',
    userId: 'user-1',
    workflow: {
      brandId: input.brandId,
      config: {},
      description: null,
      id: input.id,
      isDeleted: input.isDeleted ?? false,
      label: input.label,
      metadata: {},
      organizationId: 'org-1',
      userId: 'user-1',
    },
  };
}

describe('WorkflowExecutorService', () => {
  const prisma = {
    $transaction: vi.fn(),
    member: {
      findFirst: vi.fn(),
    },
    workflow: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    workflowVersion: {
      findFirst: vi.fn(),
    },
    workflowNodeClaim: {
      createMany: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    workflowExecution: {
      count: vi.fn(),
      updateMany: vi.fn(),
    },
  };
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const engineAdapter = {
    applyRuntimeInputValues: vi.fn(),
    convertToExecutableWorkflow: vi.fn(),
    executeNode: vi.fn(),
    executeWorkflow: vi.fn(),
  };
  const executionsService = {
    captureMissingCostEstimate: vi.fn(),
    completeExecution: vi.fn(),
    createExecution: vi.fn(),
    findOne: vi.fn(),
    findOneSelect: delegateFindOneSelect(),
    getRuntimeState: vi.fn(),
    reopenStrategyRun: vi.fn(),
    setCreditsUsed: vi.fn(),
    setFailedNodeId: vi.fn(),
    startExecution: vi.fn(),
    updateExecutionMetadata: vi.fn(),
    updateExecutionProgress: vi.fn(),
    updateNodeResult: vi.fn(),
  };
  const queueService = {
    queueDelayedResume: vi.fn(),
  };
  const websocketService = {
    emit: vi.fn(),
    publishBackgroundTaskUpdate: vi.fn(),
    publishWorkflowStatus: vi.fn(),
  };

  // An owner reaches every brand, so no brand limit stops these runs.
  const ownerMember = { brands: [], id: 'member-1', role: { key: 'owner' } };

  let service: WorkflowExecutorService;

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.$transaction.mockImplementation(
      async (work: (tx: typeof prisma) => Promise<unknown>) => work(prisma),
    );
    prisma.workflowExecution.count.mockResolvedValue(0);
    prisma.member.findFirst.mockResolvedValue(ownerMember);
    prisma.workflowNodeClaim.createMany.mockResolvedValue({ count: 1 });
    prisma.workflowNodeClaim.findFirst.mockResolvedValue(null);
    prisma.workflowNodeClaim.updateMany.mockResolvedValue({ count: 1 });

    service = new WorkflowExecutorService(
      prisma as never,
      logger as never,
      engineAdapter as never,
      executionsService as never,
      queueService as never,
      websocketService as never,
    );
  });

  it('reports a held node claim for a run through its own claim store', async () => {
    const leaseExpiresAt = new Date('2030-01-01T00:00:00.000Z');
    const held = new WorkflowExecutorService(
      {
        ...prisma,
        workflowNodeClaim: {
          findMany: async () => [
            { leaseExpiresAt, nodeId: 'publish', updatedAt: leaseExpiresAt },
          ],
        },
        workflowNodeContinuation: { findMany: async () => [] },
      } as never,
      logger as never,
      engineAdapter as never,
      executionsService as never,
      queueService as never,
      websocketService as never,
    );

    await expect(
      held.findHeldClaimExpiry({
        executionId: 'exec-1',
        organizationId: 'org-1',
      }),
    ).resolves.toEqual(leaseExpiresAt);
  });

  it('executes an exact immutable tenant workflow version', async () => {
    prisma.workflowVersion.findFirst.mockResolvedValue(
      pinnedVersion({
        id: 'workflow-1',
        label: 'Pinned workflow',
        nodes: [],
      }),
    );
    vi.spyOn(service, 'executeManualWorkflowDocument').mockResolvedValue({
      executionId: 'execution-1',
      nodeResults: [],
      startedAt: new Date(),
      status: WorkflowExecutionStatus.COMPLETED,
      totalCreditsUsed: 0,
      workflowId: 'workflow-1',
    });

    await expect(
      service.executePinnedManualWorkflow(
        'workflow-1',
        WORKFLOW_VERSION_ID,
        'user-1',
        'org-1',
        { ingredientId: 'ingredient-1' },
        { parentExecutionId: 'parent-1' },
      ),
    ).resolves.toMatchObject({
      execution: { executionId: 'execution-1' },
      workflowLabel: 'Pinned workflow',
    });
    expect(prisma.workflowVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: WORKFLOW_VERSION_ID, workflowId: 'workflow-1' },
      }),
    );
  });

  it('fails closed when the workflow/version tuple is unavailable to the tenant', async () => {
    prisma.workflowVersion.findFirst.mockResolvedValue(null);

    await expect(
      service.executePinnedManualWorkflow(
        'workflow-1',
        'other-version',
        'user-1',
        'org-1',
      ),
    ).rejects.toThrow(
      'Workflow workflow-1 version other-version is unavailable in organization org-1',
    );
  });

  it('ends a run that can never go on with the reason it was given', async () => {
    const row = { error: '', status: WorkflowExecutionStatus.RUNNING };
    executionsService.completeExecution.mockImplementation(
      async (_id: string, _organizationId: string, error: string) => {
        Object.assign(row, { error, status: WorkflowExecutionStatus.FAILED });
        return { metadata: {} };
      },
    );

    const result = await service.failUnresumableExecution({
      errorMessage: 'Workflows is switched off.',
      executionId: 'exec-1',
      organizationId: 'org-1',
      startedAt: new Date(),
      userId: 'user-1',
      workflowId: 'workflow-1',
    });

    const ended = {
      error: 'Workflows is switched off.',
      status: WorkflowExecutionStatus.FAILED,
    };
    expect(row).toEqual(ended);
    expect(result).toMatchObject({ executionId: 'exec-1', ...ended });
  });

  it('rejects a new manual run against a retired pinned workflow', async () => {
    prisma.workflowVersion.findFirst.mockResolvedValue(
      pinnedVersion({
        id: 'workflow-1',
        isDeleted: true,
        label: 'Retired workflow',
      }),
    );

    await expect(
      service.executePinnedManualWorkflow(
        'workflow-1',
        WORKFLOW_VERSION_ID,
        'user-1',
        'org-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(executionsService.createExecution).not.toHaveBeenCalled();
  });

  it('resolves a completed child by its durable idempotency key', async () => {
    prisma.workflowVersion.findFirst.mockResolvedValue(
      pinnedVersion({ id: 'workflow-1', label: 'Pinned workflow', nodes: [] }),
    );
    executionsService.findOne.mockResolvedValue({
      completedAt: new Date(),
      creditsUsed: 2,
      id: 'existing-child',
      metadata: { parentExecutionId: 'parent-1' },
      nodeResults: [
        {
          creditsUsed: 2,
          nodeId: 'result',
          nodeType: 'generate',
          output: { ingredientId: 'output-1' },
          retryCount: 0,
          status: WorkflowExecutionStatus.COMPLETED,
        },
      ],
      startedAt: new Date(),
      status: WorkflowExecutionStatus.COMPLETED,
      trigger: WorkflowExecutionTrigger.API,
      workflowId: 'workflow-1',
      workflowVersionId: WORKFLOW_VERSION_ID,
    });
    await expect(
      service.executePinnedManualWorkflow(
        'workflow-1',
        WORKFLOW_VERSION_ID,
        'user-1',
        'org-1',
        { ingredientId: 'ingredient-1' },
        { parentExecutionId: 'parent-1' },
        'workflow-for-each:stable-key',
      ),
    ).resolves.toMatchObject({
      execution: {
        executionId: 'existing-child',
        nodeResults: [
          expect.objectContaining({ output: { ingredientId: 'output-1' } }),
        ],
      },
    });
    expect(executionsService.findOne).toHaveBeenCalledWith({
      idempotencyKey: 'workflow-for-each:stable-key',
      isDeleted: false,
      organizationId: 'org-1',
    });
    expect(executionsService.createExecution).not.toHaveBeenCalled();
  });

  it('reports the existing run for a redelivered manual request instead of starting another', async () => {
    const startedAt = new Date('2026-01-01T00:00:00Z');
    executionsService.findOne.mockResolvedValue({
      completedAt: null,
      creditsUsed: 0,
      id: 'existing-run',
      startedAt,
      status: WorkflowExecutionStatus.RUNNING,
      workflowId: 'workflow-1',
    });
    const executeDocument = vi.spyOn(service, 'executeManualWorkflowDocument');

    const result = await service.executeManualWorkflow(
      'workflow-1',
      'user-1',
      'org-1',
      {},
      undefined,
      WorkflowExecutionTrigger.API,
      undefined,
      'webhook:workflow-1:abc',
    );

    expect(result).toMatchObject({
      executionId: 'existing-run',
      startedAt,
      status: WorkflowExecutionStatus.RUNNING,
      workflowId: 'workflow-1',
    });
    expect(executionsService.findOne).toHaveBeenCalledWith({
      idempotencyKey: 'webhook:workflow-1:abc',
      isDeleted: false,
      organizationId: 'org-1',
    });
    expect(executeDocument).not.toHaveBeenCalled();
    expect(executionsService.createExecution).not.toHaveBeenCalled();
  });

  it('passes the idempotency key to the new run when none exists yet', async () => {
    executionsService.findOne.mockResolvedValue(null);
    prisma.workflow.findFirst.mockResolvedValue({
      config: {},
      currentVersion: currentVersion({ nodes: [] }),
      id: 'workflow-1',
      organizationId: 'org-1',
      userId: 'user-1',
    });
    const executeDocument = vi
      .spyOn(service, 'executeManualWorkflowDocument')
      .mockResolvedValue({
        executionId: 'new-run',
        nodeResults: [],
        startedAt: new Date(),
        status: WorkflowExecutionStatus.RUNNING,
        totalCreditsUsed: 0,
        workflowId: 'workflow-1',
      });

    await service.executeManualWorkflow(
      'workflow-1',
      'user-1',
      'org-1',
      {},
      undefined,
      WorkflowExecutionTrigger.API,
      undefined,
      'webhook:workflow-1:abc',
    );

    expect(executeDocument.mock.calls).toHaveLength(1);
    expect(executeDocument.mock.calls[0][6]).toBe('webhook:workflow-1:abc');
  });

  it('executes a multi-node manual workflow through persistence and completion', async () => {
    const firstOutput = { draft: 'Ready to publish' };
    const executedNodes: Array<{
      inputs: Map<string, unknown>;
      node: ExecutableNode;
    }> = [];
    const executableWorkflow: ExecutableWorkflow = {
      edges: [
        {
          id: 'draft-publish',
          source: 'draft-node',
          target: 'publish-node',
          targetHandle: 'content',
        },
      ],
      id: 'workflow-1',
      lockedNodeIds: [],
      nodes: [
        createExecutableActionNode({
          actionId: 'llm',
          id: 'draft-node',
          label: 'Draft',
        }),
        createExecutableActionNode({
          actionId: 'publish',
          id: 'publish-node',
          label: 'Publish',
        }),
      ],
      organizationId: 'org-1',
      userId: 'user-1',
      versionId: WORKFLOW_VERSION_ID,
    };

    prisma.workflow.findFirst.mockResolvedValue({
      config: {},
      currentVersion: currentVersion({
        edges: executableWorkflow.edges,
        nodes: [],
      }),
      id: 'workflow-1',
      label: 'Multi-node workflow',
      metadata: {},
      organizationId: 'org-1',
      userId: 'user-1',
    });
    prisma.workflow.update.mockResolvedValue({ id: 'workflow-1' });
    // A fresh manual run has no prior execution to hydrate completed nodes from.
    executionsService.findOne.mockResolvedValue(null);
    engineAdapter.convertToExecutableWorkflow.mockReturnValue(
      executableWorkflow,
    );
    engineAdapter.applyRuntimeInputValues.mockReturnValue(executableWorkflow);
    executionsService.createExecution.mockResolvedValue({ id: 'execution-1' });
    executionsService.startExecution.mockResolvedValue({
      id: 'execution-1',
    });
    executionsService.updateExecutionMetadata.mockResolvedValue({
      id: 'execution-1',
    });
    executionsService.updateExecutionProgress.mockResolvedValue({
      id: 'execution-1',
      progress: 50,
    });
    executionsService.updateNodeResult.mockResolvedValue({
      id: 'execution-1',
      progress: 50,
    });
    executionsService.completeExecution.mockResolvedValue({
      id: 'execution-1',
      metadata: {},
    });

    engineAdapter.executeNode.mockImplementation(
      async (node: ExecutableNode, inputs: Map<string, unknown>) => {
        executedNodes.push({ inputs, node });
        return {
          completedAt: new Date(),
          creditsUsed: node.id === 'draft-node' ? 2 : 1,
          nodeId: node.id,
          output:
            node.id === 'draft-node'
              ? firstOutput
              : { published: true, source: firstOutput.draft },
          retryCount: 0,
          startedAt: new Date(),
          status: 'completed' as const,
        };
      },
    );

    const result = await service.executeManualWorkflow(
      'workflow-1',
      'user-1',
      'org-1',
      { topic: 'launch' },
    );

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(WorkflowExecutionStatus.COMPLETED);
    expect(result.totalCreditsUsed).toBe(3);
    expect(result.nodeResults).toEqual([
      expect.objectContaining({
        nodeId: 'draft-node',
        output: firstOutput,
        status: WorkflowExecutionStatus.COMPLETED,
      }),
      expect.objectContaining({
        nodeId: 'publish-node',
        output: { published: true, source: firstOutput.draft },
        status: WorkflowExecutionStatus.COMPLETED,
      }),
    ]);
    expect(engineAdapter.executeNode).toHaveBeenCalledTimes(2);
    const publishCall = executedNodes.find(
      (entry) => entry.node.id === 'publish-node',
    );
    if (!publishCall) {
      throw new Error('Expected the publish-node execution');
    }
    expect(publishCall.inputs.get('content')).toEqual(firstOutput);
    expect(executionsService.createExecution).toHaveBeenCalledWith(
      'user-1',
      'org-1',
      expect.objectContaining({
        inputValues: { topic: 'launch' },
        workflowId: 'workflow-1',
        workflowVersionId: WORKFLOW_VERSION_ID,
      }),
    );
    expect(executionsService.startExecution).toHaveBeenCalledWith(
      'execution-1',
      'org-1',
    );
    expect(executionsService.completeExecution).toHaveBeenCalledWith(
      'execution-1',
      'org-1',
      undefined,
      { creditsUsed: 3 },
    );
    expect(prisma.workflow.update).toHaveBeenNthCalledWith(1, {
      data: expect.objectContaining({
        executionCount: { increment: 1 },
      }),
      where: {
        id: 'workflow-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
    expect(executionsService.setCreditsUsed).not.toHaveBeenCalled();
    expect(
      websocketService.publishBackgroundTaskUpdate,
    ).toHaveBeenLastCalledWith(
      expect.objectContaining({
        progress: 100,
        resultId: 'execution-1',
        status: 'completed',
        taskId: 'execution-1',
      }),
    );

    await service.executeManualWorkflow('workflow-1', 'user-1', 'org-1', {
      topic: 'second run',
    });

    expect(engineAdapter.executeNode).toHaveBeenCalledTimes(4);
  });

  it('tenant-scopes status updates when manual execution fails', async () => {
    const executableWorkflow: ExecutableWorkflow = {
      edges: [],
      id: 'workflow-failure',
      lockedNodeIds: [],
      nodes: [
        createExecutableActionNode({
          actionId: 'publish',
          id: 'publish-node',
          label: 'Publish',
        }),
      ],
      organizationId: 'org-1',
      userId: 'user-1',
      versionId: WORKFLOW_VERSION_ID,
    };

    prisma.workflow.findFirst.mockResolvedValue({
      config: {},
      currentVersion: currentVersion({ nodes: [] }),
      id: 'workflow-failure',
      label: 'Failing workflow',
      metadata: {},
      organizationId: 'org-1',
      userId: 'user-1',
    });
    prisma.workflow.update.mockResolvedValue({ id: 'workflow-failure' });
    executionsService.findOne.mockResolvedValue(null);
    engineAdapter.convertToExecutableWorkflow.mockReturnValue(
      executableWorkflow,
    );
    engineAdapter.applyRuntimeInputValues.mockReturnValue(executableWorkflow);
    executionsService.createExecution.mockResolvedValue({
      id: 'execution-failure',
    });
    executionsService.startExecution.mockRejectedValue(
      new Error('Failed to start execution'),
    );
    executionsService.completeExecution.mockResolvedValue({
      id: 'execution-failure',
      metadata: {},
    });
    await expect(
      service.executeManualWorkflow('workflow-failure', 'user-1', 'org-1'),
    ).rejects.toThrow('Failed to start execution');

    expect(prisma.workflow.update).toHaveBeenCalledTimes(1);
    expect(prisma.workflow.update).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: WorkflowStatus.FAILED }),
      where: {
        id: 'workflow-failure',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
  });

  it('surfaces the original failure when failure bookkeeping cannot write', async () => {
    const executableWorkflow: ExecutableWorkflow = {
      edges: [],
      id: 'workflow-bookkeeping',
      lockedNodeIds: [],
      nodes: [
        createExecutableActionNode({
          actionId: 'publish',
          id: 'publish-node',
          label: 'Publish',
        }),
      ],
      organizationId: 'org-1',
      userId: 'user-1',
      versionId: WORKFLOW_VERSION_ID,
    };

    prisma.workflow.findFirst.mockResolvedValue({
      config: {},
      currentVersion: currentVersion({ nodes: [] }),
      id: 'workflow-bookkeeping',
      label: 'Failing workflow',
      metadata: {},
      organizationId: 'org-1',
      userId: 'user-1',
    });
    executionsService.findOne.mockResolvedValue(null);
    engineAdapter.convertToExecutableWorkflow.mockReturnValue(
      executableWorkflow,
    );
    engineAdapter.applyRuntimeInputValues.mockReturnValue(executableWorkflow);
    executionsService.createExecution.mockResolvedValue({
      id: 'execution-bookkeeping',
    });
    executionsService.startExecution.mockRejectedValue(
      new Error('Replicate rejected the prompt'),
    );
    executionsService.completeExecution.mockResolvedValue({
      id: 'execution-bookkeeping',
      metadata: {},
    });
    prisma.workflow.update.mockRejectedValue(
      new Error('No record was found for an update'),
    );

    await expect(
      service.executeManualWorkflow('workflow-bookkeeping', 'user-1', 'org-1'),
    ).rejects.toThrow('Replicate rejected the prompt');
  });

  it('leaves the shared system-workflow mirror untouched on a system action', async () => {
    // The hidden system mirror is owned by the system principal, but every
    // caller executes it with its own organizationId on the runtime document.
    // Tenant-scoped bookkeeping against that row matches nothing (Prisma
    // P2025) and would fail the run before any node output reached the user.
    const executableWorkflow: ExecutableWorkflow = {
      edges: [],
      id: 'system-workflow-mirror',
      lockedNodeIds: [],
      nodes: [
        createExecutableActionNode({
          actionId: 'content.pipeline.generate-image',
          id: 'generate-node',
          label: 'Generate',
        }),
      ],
      organizationId: 'org-1',
      userId: 'user-1',
      versionId: WORKFLOW_VERSION_ID,
    };

    engineAdapter.convertToExecutableWorkflow.mockReturnValue(
      executableWorkflow,
    );
    engineAdapter.applyRuntimeInputValues.mockReturnValue(executableWorkflow);
    executionsService.findOne.mockResolvedValue(null);
    executionsService.createExecution.mockResolvedValue({
      id: 'execution-sys',
    });
    executionsService.startExecution.mockResolvedValue({ id: 'execution-sys' });
    executionsService.updateExecutionProgress.mockResolvedValue({
      id: 'execution-sys',
      progress: 100,
    });
    executionsService.updateNodeResult.mockResolvedValue({
      id: 'execution-sys',
      progress: 100,
    });
    executionsService.completeExecution.mockResolvedValue({
      id: 'execution-sys',
      metadata: {},
    });
    engineAdapter.executeNode.mockImplementation(
      async (node: ExecutableNode) => {
        return {
          completedAt: new Date(),
          creditsUsed: 0,
          nodeId: node.id,
          output: { ingredientId: 'ingredient-1' },
          retryCount: 0,
          startedAt: new Date(),
          status: 'completed' as const,
        };
      },
    );

    const result = await service.executeManualWorkflowDocument(
      {
        config: {},
        currentVersion: currentVersion({ nodes: [] }),
        edges: [],
        id: 'system-workflow-mirror',
        inputVariables: [],
        label: 'System image generation',
        metadata: {},
        nodes: [],
        // The mirror row itself belongs to the system principal.
        organizationId: 'system-principal',
        userId: 'system-principal',
      } as never,
      'user-1',
      'org-1',
      {},
      { canonicalId: 'generate-image', isSystemAction: true },
    );

    expect(result.status).toBe(WorkflowExecutionStatus.COMPLETED);
    expect(prisma.workflow.update).not.toHaveBeenCalled();
  });

  it('executes a 1-node text generation through the live Run path and records a node result', async () => {
    const workflowDoc = {
      config: {},
      edges: [],
      id: 'workflow-prompt',
      inputVariables: [],
      label: 'Curie prompt',
      metadata: {},
      nodes: [
        {
          data: {
            config: {
              actionId: 'llm',
              parameters: { prompt: 'Write a FUD News brief' },
            },
            label: 'Prompt',
          },
          id: 'PyHRz6uB',
          type: 'genfeedAction',
        },
      ],
      organizationId: 'org-1',
      userId: 'user-1',
    };

    prisma.workflow.findFirst.mockResolvedValue({
      config: workflowDoc.config,
      currentVersion: currentVersion(workflowDoc),
      id: workflowDoc.id,
      label: workflowDoc.label,
      metadata: workflowDoc.metadata,
      organizationId: workflowDoc.organizationId,
      userId: workflowDoc.userId,
    });
    prisma.workflow.update.mockResolvedValue({ id: 'workflow-prompt' });
    engineAdapter.convertToExecutableWorkflow.mockImplementation((doc) =>
      converter.convertToExecutableWorkflow(doc),
    );
    engineAdapter.applyRuntimeInputValues.mockImplementation(
      (doc, workflow, values) =>
        converter.applyRuntimeInputValues(doc, workflow, values),
    );
    executionsService.createExecution.mockResolvedValue({
      id: 'execution-prompt',
    });
    executionsService.startExecution.mockResolvedValue({
      id: 'execution-prompt',
    });
    executionsService.findOne.mockResolvedValue({
      id: 'execution-prompt',
      result: {},
    });
    executionsService.updateExecutionMetadata.mockResolvedValue({
      id: 'execution-prompt',
    });
    executionsService.updateExecutionProgress.mockResolvedValue({
      id: 'execution-prompt',
      progress: 100,
    });
    executionsService.updateNodeResult.mockResolvedValue({
      id: 'execution-prompt',
      progress: 100,
    });
    executionsService.completeExecution.mockResolvedValue({
      id: 'execution-prompt',
      metadata: {},
    });

    engineAdapter.executeNode.mockImplementation(
      async (node: ExecutableNode) => {
        return {
          completedAt: new Date(),
          creditsUsed: 0,
          nodeId: node.id,
          output: String(
            (node.config.parameters as Record<string, unknown> | undefined)
              ?.prompt ?? '',
          ),
          retryCount: 0,
          startedAt: new Date(),
          status: 'completed' as const,
        };
      },
    );

    const result = await service.executeManualWorkflow(
      'workflow-prompt',
      'user-1',
      'org-1',
    );

    expect(result.status).toBe(WorkflowExecutionStatus.COMPLETED);
    expect(result.nodeResults).toEqual([
      expect.objectContaining({
        nodeId: 'PyHRz6uB',
        output: 'Write a FUD News brief',
        status: WorkflowExecutionStatus.COMPLETED,
      }),
    ]);
    expect(engineAdapter.executeNode).toHaveBeenCalledTimes(1);
    expect(executionsService.updateNodeResult).toHaveBeenCalledWith(
      'execution-prompt',
      // Node results record the action id, not the shared envelope type.
      expect.objectContaining({
        nodeId: 'PyHRz6uB',
        nodeType: 'llm',
      }),
      undefined,
      // The ETA rides along in the same node-result write.
      expect.objectContaining({ currentPhase: expect.any(String) }),
    );
  });

  it('reuses the previous ETA duration when resuming after a delay', async () => {
    const startedAt = new Date();
    const executableWorkflow = {
      organizationId: 'org-1',
      edges: [
        { source: 'completed-node', target: 'next-node' },
        { source: 'next-node', target: 'pause-node' },
        { source: 'pause-node', target: 'after-pause' },
      ],
      id: 'workflow-1',
      nodes: [
        {
          id: 'completed-node',
          label: 'Completed node',
          type: 'trigger-manual',
        },
        createExecutableActionNode({
          actionId: 'publish',
          id: 'next-node',
          label: 'Next node',
        }),
        {
          config: { delayMs: 60_000 },
          id: 'pause-node',
          inputs: [],
          label: 'Pause',
          type: 'delay',
        },
        createExecutableActionNode({
          actionId: 'publish',
          id: 'after-pause',
          label: 'After pause',
        }),
      ],
    };

    executionsService.findOne.mockResolvedValue({
      id: 'exec-1',
      workflowId: 'workflow-1',
      workflowVersionId: WORKFLOW_VERSION_ID,
      userId: 'recorded-delay-actor',
    });
    prisma.workflowVersion.findFirst.mockResolvedValue(
      pinnedVersion({
        edges: executableWorkflow.edges,
        id: 'workflow-1',
        label: 'Delayed workflow',
        nodes: [],
      }),
    );
    engineAdapter.convertToExecutableWorkflow.mockImplementation((doc) => ({
      ...executableWorkflow,
      userId: doc.userId,
    }));
    engineAdapter.applyRuntimeInputValues.mockImplementation(
      (_doc, workflow) => workflow,
    );
    executionsService.getRuntimeState.mockResolvedValue({
      metadata: {
        eta: {
          currentPhase: 'Waiting to resume',
          estimatedDurationMs: 123_456,
        },
      },
      progress: 40,
      startedAt,
    });
    executionsService.updateNodeResult.mockResolvedValue({ progress: 55 });
    engineAdapter.executeNode.mockImplementation(
      async (node: ExecutableNode) => {
        const output =
          node.id === 'pause-node'
            ? {
                delayMs: 60_000,
                resumeAt: new Date(startedAt.getTime() + 60_000).toISOString(),
              }
            : { published: true };
        return {
          completedAt: new Date(),
          creditsUsed: 0,
          nodeId: node.id,
          output,
          retryCount: 0,
          startedAt,
          status: 'completed' as const,
        };
      },
    );

    await service.resumeAfterDelay({
      delayNodeId: 'delay-node',
      executionId: 'exec-1',
      nodeOutputCache: { 'completed-node': { value: 'done' } },
      organizationId: 'org-1',
      remainingNodeIds: ['next-node', 'pause-node'],
      triggerEvent: {
        data: { source: 'webhook' },
        organizationId: 'org-1',
        platform: 'twitter',
        type: 'mention',
        userId: 'queued-event-actor',
      },
      userId: 'queued-top-level-actor',
      workflowId: 'workflow-1',
    });

    // The version tuple is globally unique, so the pinned lookup is keyed on
    // it alone and tenant ownership is asserted against the loaded row.
    expect(prisma.workflowVersion.findFirst).toHaveBeenCalledWith({
      select: expect.objectContaining({
        graph: true,
        id: true,
        organizationId: true,
        userId: true,
      }),
      where: {
        id: WORKFLOW_VERSION_ID,
        workflowId: 'workflow-1',
      },
    });
    expect(executionsService.getRuntimeState).toHaveBeenCalledWith(
      'exec-1',
      'org-1',
    );
    expect(executionsService.findOne).toHaveBeenCalledWith({
      id: 'exec-1',
      organizationId: 'org-1',
    });
    expect(executionsService.updateNodeResult).toHaveBeenCalledWith(
      'exec-1',
      expect.objectContaining({ nodeId: 'next-node' }),
      undefined,
      expect.objectContaining({
        currentPhase: 'Running Next node',
        estimatedDurationMs: 123_456,
      }),
    );
    expect(websocketService.publishBackgroundTaskUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        estimatedDurationMs: 123_456,
        progress: 55,
        status: 'processing',
        taskId: 'exec-1',
      }),
    );
    expect(engineAdapter.executeNode).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(Map),
      expect.objectContaining({ userId: 'recorded-delay-actor' }),
      expect.objectContaining({ executionId: 'exec-1' }),
    );
    // The run queued its own resume: nothing is left for the caller to do.
    expect(queueService.queueDelayedResume).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        delayNodeId: 'pause-node',
        userId: 'recorded-delay-actor',
        remainingNodeIds: ['after-pause'],
        triggerEvent: expect.objectContaining({
          userId: 'recorded-delay-actor',
        }),
      }),
      expect.any(Number),
      WORKFLOW_EXECUTION_QUEUE,
    );
    expect(prisma.workflow.update).not.toHaveBeenCalled();
    expect(executionsService.completeExecution).not.toHaveBeenCalled();
  });

  it('terminalizes a delayed execution when its pinned workflow was retired', async () => {
    const startedAt = new Date('2026-08-28T10:00:00.000Z');
    executionsService.findOne.mockResolvedValue({
      id: 'exec-1',
      startedAt,
      userId: 'user-1',
      workflowId: 'workflow-1',
      workflowVersionId: WORKFLOW_VERSION_ID,
    });
    prisma.workflowVersion.findFirst.mockResolvedValue(
      pinnedVersion({
        id: 'workflow-1',
        isDeleted: true,
        label: 'Retired workflow',
      }),
    );
    executionsService.completeExecution.mockResolvedValue({
      id: 'exec-1',
      metadata: {},
    });

    const result = await service.resumeAfterDelay({
      delayNodeId: 'delay-node',
      executionId: 'exec-1',
      nodeOutputCache: {},
      organizationId: 'org-1',
      remainingNodeIds: ['next-node'],
      triggerEvent: {
        data: {},
        organizationId: 'org-1',
        platform: 'manual',
        type: 'manual',
        userId: 'user-1',
      },
      userId: 'user-1',
      workflowId: 'workflow-1',
    });

    expect(result).toMatchObject({
      error:
        'Workflow workflow-1 is retired and cannot resume pinned version workflow-version-1',
      executionId: 'exec-1',
      startedAt,
      status: WorkflowExecutionStatus.FAILED,
    });
    expect(executionsService.completeExecution).toHaveBeenCalledWith(
      'exec-1',
      'org-1',
      'Workflow workflow-1 is retired and cannot resume pinned version workflow-version-1',
    );
    expect(engineAdapter.executeNode).not.toHaveBeenCalled();
  });

  it('rejects stale agent scope before loading or executing a workflow', async () => {
    const scopeService = {
      assertConsequentialBoundary: vi
        .fn()
        .mockRejectedValue(new Error('Agent context is stale.')),
      assertResourceBrand: vi.fn(),
    };
    const scopedService = new WorkflowExecutorService(
      prisma as never,
      logger as never,
      engineAdapter as never,
      executionsService as never,
      queueService as never,
      websocketService as never,
      undefined,
      scopeService as never,
    );

    await expect(
      scopedService.executeManualWorkflow(
        'workflow-1',
        'user-1',
        'org-1',
        {},
        undefined,
        undefined,
        {
          brandId: 'brand-1',
          contextVersion: 2,
          isLegacyFallback: false,
          isVersionExplicit: true,
          organizationId: 'org-1',
          source: 'explicit',
          threadId: 'thread-1',
          userId: 'user-1',
        },
      ),
    ).rejects.toThrow('Agent context is stale.');

    expect(prisma.workflow.findFirst).not.toHaveBeenCalled();
    expect(scopeService.assertConsequentialBoundary).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1' }),
      'workflow',
    );
    expect(engineAdapter.executeNode).not.toHaveBeenCalled();
  });

  it('revalidates durable agent scope before a delayed workflow resumes', async () => {
    const scopeService = {
      assertConsequentialBoundary: vi
        .fn()
        .mockRejectedValue(new Error('Agent context is stale.')),
      assertResourceBrand: vi.fn(),
    };
    const scopedService = new WorkflowExecutorService(
      prisma as never,
      logger as never,
      engineAdapter as never,
      executionsService as never,
      queueService as never,
      websocketService as never,
      undefined,
      scopeService as never,
    );
    executionsService.findOne.mockResolvedValue({
      id: 'exec-1',
      workflowId: 'workflow-1',
      workflowVersionId: WORKFLOW_VERSION_ID,
      userId: 'recorded-scope-actor',
    });
    prisma.workflowVersion.findFirst.mockResolvedValue(
      pinnedVersion({
        brandId: 'brand-1',
        id: 'workflow-1',
        label: 'Agent workflow',
      }),
    );
    executionsService.getRuntimeState.mockResolvedValue({
      metadata: {
        agentScope: {
          brandId: 'brand-1',
          contextVersion: 2,
          isLegacyFallback: false,
          organizationId: 'org-1',
          source: 'explicit',
          threadId: 'thread-1',
        },
      },
      progress: 40,
      startedAt: new Date(),
    });

    await expect(
      scopedService.resumeAfterDelay({
        delayNodeId: 'delay-node',
        executionId: 'exec-1',
        nodeOutputCache: {},
        organizationId: 'org-1',
        remainingNodeIds: ['next-node'],
        triggerEvent: {
          data: {},
          organizationId: 'org-1',
          platform: 'manual',
          type: 'manual',
          userId: 'user-1',
        },
        userId: 'user-1',
        workflowId: 'workflow-1',
      }),
    ).rejects.toThrow('Agent context is stale.');

    expect(scopeService.assertConsequentialBoundary).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'recorded-scope-actor' }),
      'workflow',
    );
    expect(engineAdapter.executeNode).not.toHaveBeenCalled();
  });

  describe('a run whose funding closed while it waited (#14410)', () => {
    function buildFunded() {
      const refuseRenewal = async (
        executionId: string,
        organizationId: string,
      ) => {
        expect([executionId, organizationId]).toEqual(['exec-1', 'org-1']);
        throw new WorkflowFundingAdmissionClosedException();
      };
      const executableWorkflow = {
        edges: [],
        id: 'workflow-1',
        lockedNodeIds: [],
        nodes: [
          createExecutableActionNode({
            actionId: 'publish',
            id: 'next-node',
            label: 'Next node',
          }),
        ],
        organizationId: 'org-1',
        userId: 'user-1',
      };
      executionsService.findOne.mockResolvedValue({
        id: 'exec-1',
        metadata: { pendingApproval: { nodeId: 'gate-1' } },
        nodeResults: [],
        organizationId: 'org-1',
        status: WorkflowExecutionStatus.RUNNING,
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowVersionId: WORKFLOW_VERSION_ID,
      });
      executionsService.getRuntimeState.mockResolvedValue({
        metadata: {},
        progress: 40,
        startedAt: new Date(),
      });
      executionsService.completeExecution.mockResolvedValue({
        id: 'exec-1',
        metadata: {},
      });
      prisma.workflowVersion.findFirst.mockResolvedValue(
        pinnedVersion({ id: 'workflow-1', label: 'Funded', nodes: [] }),
      );
      engineAdapter.convertToExecutableWorkflow.mockReturnValue(
        executableWorkflow,
      );
      engineAdapter.applyRuntimeInputValues.mockImplementation(
        (_doc, workflow) => workflow,
      );
      return new WorkflowExecutorService(
        prisma as never,
        logger as never,
        engineAdapter as never,
        {
          ...executionsService,
          claimPendingReviewGate: async () => true,
          releasePendingReviewGateClaim: async () => true,
        } as never,
        queueService as never,
        websocketService as never,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { renewAdmission: refuseRenewal } as never,
      );
    }

    it('fails a delayed run before it starts another step', async () => {
      const result = await buildFunded().resumeAfterDelay({
        delayNodeId: 'delay-node',
        executionId: 'exec-1',
        nodeOutputCache: {},
        organizationId: 'org-1',
        remainingNodeIds: ['next-node'],
        triggerEvent: {
          data: {},
          organizationId: 'org-1',
          platform: 'manual',
          type: 'manual',
          userId: 'user-1',
        },
        userId: 'user-1',
        workflowId: 'workflow-1',
      });

      expect(result).toMatchObject({
        error: expect.stringContaining('Workflow funding admission is closed'),
        status: WorkflowExecutionStatus.FAILED,
      });
      expect(engineAdapter.executeNode).not.toHaveBeenCalled();
    });

    it.each([
      ['resume', true],
      ['provider-callback', false],
    ])(
      'reopens a failed run for its unpaid steps only when a person asks (%s)',
      async (type, isReopened) => {
        const recorded: unknown[][] = [];
        buildFunded();
        executionsService.findOne.mockResolvedValue({
          id: 'exec-1',
          metadata: {},
          nodeResults: [],
          organizationId: 'org-1',
          status: WorkflowExecutionStatus.FAILED,
          trigger: WorkflowExecutionTrigger.MANUAL,
          userId: 'user-1',
          workflowId: 'workflow-1',
          workflowVersionId: WORKFLOW_VERSION_ID,
        });
        const funded = new WorkflowExecutorService(
          prisma as never,
          logger as never,
          engineAdapter as never,
          executionsService as never,
          queueService as never,
          websocketService as never,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          {
            recordResume: async (...args: unknown[]) => {
              recorded.push(args);
              throw new Error('stop here');
            },
          } as never,
        );

        await expect(
          funded.continueExistingExecution('exec-1', {
            data: {},
            organizationId: 'org-1',
            platform: 'manual',
            type,
            userId: 'user-1',
          }),
        ).rejects.toThrow('stop here');

        expect(recorded).toEqual([['exec-1', 'org-1', isReopened]]);
      },
    );

    it('refuses the approval and tells the reviewer what to do', async () => {
      const funded = buildFunded();
      const convert = engineAdapter.convertToExecutableWorkflow;
      convert.mockReturnValue({
        edges: [
          {
            id: 'edge-1',
            source: 'gate-1',
            sourceHandle: 'media',
            target: 'next-node',
            targetHandle: 'media',
          },
        ],
        id: 'workflow-1',
        lockedNodeIds: [],
        nodes: [
          { config: {}, id: 'gate-1', label: 'Review', type: 'reviewGate' },
          createExecutableActionNode({
            actionId: 'publish',
            id: 'next-node',
            label: 'Next node',
          }),
        ],
        organizationId: 'org-1',
        userId: 'user-1',
      });

      await expect(
        funded.submitReviewGateApproval(
          'workflow-1',
          'exec-1',
          'user-1',
          'org-1',
          'gate-1',
          true,
        ),
      ).rejects.toMatchObject({
        response: {
          detail: expect.stringContaining('start the workflow again'),
        },
      });
      expect(engineAdapter.executeNode).not.toHaveBeenCalled();
    });
  });

  describe('review gate decision feedback (#7340)', () => {
    function buildWithFeedback() {
      const reviewGateFeedback = { recordDecision: vi.fn() };
      const withFeedback = new WorkflowExecutorService(
        prisma as never,
        logger as never,
        engineAdapter as never,
        executionsService as never,
        queueService as never,
        websocketService as never,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        reviewGateFeedback as never,
      );
      const gate = (
        withFeedback as unknown as {
          reviewGateService: {
            submitReviewGateApproval: (...args: unknown[]) => unknown;
          };
        }
      ).reviewGateService;
      return { gate, reviewGateFeedback, withFeedback };
    }

    it('records a human decision once the gate is resolved', async () => {
      const { gate, reviewGateFeedback, withFeedback } = buildWithFeedback();
      vi.spyOn(gate, 'submitReviewGateApproval').mockResolvedValue({
        approvedAt: '2026-10-01T00:00:00.000Z',
        approvedBy: 'user-1',
        executionId: 'exec-1',
        nodeId: 'gate-1',
        rejectionReason: 'Off brand',
        status: 'rejected',
      });

      await withFeedback.submitReviewGateApproval(
        'wf-1',
        'exec-1',
        'user-1',
        'org-1',
        'gate-1',
        false,
        'Off brand',
      );

      expect(reviewGateFeedback.recordDecision).toHaveBeenCalledTimes(1);
      expect(reviewGateFeedback.recordDecision).toHaveBeenCalledWith({
        executionId: 'exec-1',
        isApproved: false,
        nodeId: 'gate-1',
        organizationId: 'org-1',
        rejectionReason: 'Off brand',
        userId: 'user-1',
      });
    });

    it('records nothing when the gate was not resolved', async () => {
      const { gate, reviewGateFeedback, withFeedback } = buildWithFeedback();
      vi.spyOn(gate, 'submitReviewGateApproval').mockRejectedValue(
        new Error('Review gate for node gate-1 was already resolved'),
      );

      await expect(
        withFeedback.submitReviewGateApproval(
          'wf-1',
          'exec-1',
          'user-1',
          'org-1',
          'gate-1',
          true,
        ),
      ).rejects.toThrow('already resolved');
      expect(reviewGateFeedback.recordDecision).not.toHaveBeenCalled();
    });

    it('never records a timeout resolution', async () => {
      const { gate, reviewGateFeedback, withFeedback } = buildWithFeedback();
      const resolveTimeout = vi
        .spyOn(
          gate as unknown as {
            resolveTimedOutReviewGate: (...args: unknown[]) => unknown;
          },
          'resolveTimedOutReviewGate',
        )
        .mockResolvedValue(null);

      await withFeedback.resolveTimedOutReviewGate(
        'wf-1',
        'exec-1',
        'org-1',
        'gate-1',
      );

      expect(resolveTimeout).toHaveBeenCalled();
      expect(reviewGateFeedback.recordDecision).not.toHaveBeenCalled();
    });
  });

  describe('keyed runs from a redelivered queue job (#14153)', () => {
    const triggerEvent = {
      data: { postId: 'post-1' },
      organizationId: 'org-1',
      platform: 'twitter',
      type: 'mentionTrigger',
      userId: 'user-1',
    };
    const idempotencyKeyPrefix = 'queued-trigger:workflow-execution:7:1800';
    const idempotencyKey = `${idempotencyKeyPrefix}:workflow-1`;
    const executableWorkflow: ExecutableWorkflow = {
      edges: [
        { id: 'draft-publish', source: 'draft-node', target: 'publish-node' },
      ],
      id: 'workflow-1',
      lockedNodeIds: [],
      nodes: [
        createExecutableActionNode({
          actionId: 'llm',
          id: 'draft-node',
          label: 'Draft',
        }),
        createExecutableActionNode({
          actionId: 'publish',
          id: 'publish-node',
          label: 'Publish',
        }),
      ],
      organizationId: 'org-1',
      userId: 'user-1',
      versionId: WORKFLOW_VERSION_ID,
    };
    const workflowDocument = {
      currentVersion: currentVersion({ nodes: [] }),
      currentVersionId: WORKFLOW_VERSION_ID,
      id: 'workflow-1',
      label: 'Triggered workflow',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const executedNodeIds: string[] = [];
    let rows: Array<Record<string, unknown>>;

    beforeEach(() => {
      rows = [];
      executedNodeIds.length = 0;
      vi.spyOn(
        service['documentService'],
        'findMatchingWorkflows',
      ).mockResolvedValue([workflowDocument as never]);
      prisma.workflowVersion.findFirst.mockResolvedValue(
        pinnedVersion({ id: 'workflow-1', label: 'Triggered workflow' }),
      );
      engineAdapter.convertToExecutableWorkflow.mockReturnValue(
        executableWorkflow,
      );
      engineAdapter.applyRuntimeInputValues.mockReturnValue(executableWorkflow);
      engineAdapter.executeNode.mockImplementation(
        async (node: { id: string }) => {
          executedNodeIds.push(node.id);
          return {
            completedAt: new Date(),
            creditsUsed: 0,
            nodeId: node.id,
            output: {},
            retryCount: 0,
            startedAt: new Date(),
            status: 'completed',
          };
        },
      );
      executionsService.findOne.mockImplementation(
        async (where: { id?: string; idempotencyKey?: string }) =>
          rows.find((row) =>
            where.id
              ? row.id === where.id
              : row.idempotencyKey === where.idempotencyKey,
          ) ?? null,
      );
      executionsService.createExecution.mockImplementation(
        async (
          userId: string,
          _organizationId: string,
          dto: { idempotencyKey?: string },
        ) => {
          const row = {
            id: `new-${rows.length + 1}`,
            idempotencyKey: dto.idempotencyKey,
            nodeResults: [],
            status: WorkflowExecutionStatus.PENDING,
            userId,
            workflowId: 'workflow-1',
            workflowVersionId: WORKFLOW_VERSION_ID,
          };
          rows.push(row);
          return row;
        },
      );
      executionsService.startExecution.mockResolvedValue({ id: 'started' });
      executionsService.updateExecutionMetadata.mockResolvedValue({});
      executionsService.updateNodeResult.mockResolvedValue({ progress: 50 });
      executionsService.completeExecution.mockResolvedValue({ metadata: {} });
    });

    function existingRow(
      status: WorkflowExecutionStatus,
      completedNodeIds: string[],
    ) {
      return {
        id: 'existing-run',
        idempotencyKey,
        nodeResults: completedNodeIds.map((nodeId) => ({
          creditsUsed: 0,
          nodeId,
          nodeType: 'llm',
          output: {},
          retryCount: 0,
          status: WorkflowExecutionStatus.COMPLETED,
        })),
        startedAt: new Date(),
        status,
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowVersionId: WORKFLOW_VERSION_ID,
      };
    }

    it('gives a fresh run one key per workflow', async () => {
      const results = await service.handleTriggerEvent(triggerEvent, {
        idempotencyKeyPrefix,
      });

      expect(rows.map((row) => row.idempotencyKey)).toEqual([idempotencyKey]);
      expect(results[0]?.executionId).toBe('new-1');
    });

    it('resumes the run a crashed worker left behind without repeating its nodes', async () => {
      rows.push(existingRow(WorkflowExecutionStatus.RUNNING, ['draft-node']));

      const results = await service.handleTriggerEvent(triggerEvent, {
        idempotencyKeyPrefix,
      });

      expect(results[0]?.executionId).toBe('existing-run');
      expect(executedNodeIds).toEqual(['publish-node']);
      expect(rows).toHaveLength(1);
    });

    it('reports a finished run without executing anything', async () => {
      rows.push(
        existingRow(WorkflowExecutionStatus.COMPLETED, [
          'draft-node',
          'publish-node',
        ]),
      );

      const results = await service.handleTriggerEvent(triggerEvent, {
        idempotencyKeyPrefix,
      });

      expect(results[0]).toMatchObject({
        executionId: 'existing-run',
        status: WorkflowExecutionStatus.COMPLETED,
      });
      expect(executedNodeIds).toEqual([]);
      expect(rows).toHaveLength(1);
    });

    it('continues the keyed run of a manual document instead of creating another', async () => {
      rows.push(existingRow(WorkflowExecutionStatus.RUNNING, ['draft-node']));

      const result = await service.executeManualWorkflowDocument(
        workflowDocument as never,
        'user-1',
        'org-1',
        {},
        undefined,
        WorkflowExecutionTrigger.API,
        idempotencyKey,
      );

      expect(result.executionId).toBe('existing-run');
      expect(executedNodeIds).toEqual(['publish-node']);
      expect(rows).toHaveLength(1);
    });
  });

  describe('retrying a failed run of an agent strategy', () => {
    const event = (type: string) => ({
      data: {},
      organizationId: 'org-1',
      platform: 'manual',
      type,
      userId: 'user-1',
    });
    const usedUp = new AgentCreditLimitError('strategy-1', {
      isHeldByActiveRuns: false,
      kind: 'weekly',
    });

    function failedRun(counted: {
      strategyId?: string;
      metadata?: Record<string, unknown>;
    }) {
      executionsService.findOne.mockResolvedValue({
        error: 'Provider failed',
        id: 'exec-1',
        nodeResults: [],
        ...counted,
        status: WorkflowExecutionStatus.FAILED,
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowVersionId: WORKFLOW_VERSION_ID,
      });
      prisma.workflowVersion.findFirst.mockResolvedValue(
        pinnedVersion({ id: 'workflow-1', label: 'Workflow' }),
      );
      const workflow = {
        edges: [],
        id: 'workflow-1',
        lockedNodeIds: [],
        nodes: [
          createExecutableActionNode({
            actionId: 'publish',
            id: 'publish-node',
            label: 'Publish',
          }),
        ],
        organizationId: 'org-1',
        userId: 'user-1',
        versionId: WORKFLOW_VERSION_ID,
      };
      engineAdapter.convertToExecutableWorkflow.mockReturnValue(workflow);
      engineAdapter.applyRuntimeInputValues.mockReturnValue(workflow);
      executionsService.updateNodeResult.mockResolvedValue({ progress: 100 });
      executionsService.completeExecution.mockResolvedValue({ metadata: {} });
      engineAdapter.executeNode.mockResolvedValue({
        completedAt: new Date(),
        creditsUsed: 0,
        nodeId: 'publish-node',
        output: {},
        retryCount: 0,
        startedAt: new Date(),
        status: 'completed',
      });
    }

    it('tells the person who asked that the limit is reached, and runs nothing', async () => {
      failedRun({ strategyId: 'strategy-1' });
      executionsService.reopenStrategyRun.mockRejectedValueOnce(usedUp);

      await expect(
        service.continueExistingExecution('exec-1', event('resume')),
      ).rejects.toBe(usedUp);

      expect(engineAdapter.executeNode).not.toHaveBeenCalled();
    });

    it.each([
      { strategyId: 'strategy-1' },
      { metadata: { spendStrategyId: 'strategy-1' } },
    ])(
      'leaves a run counting toward %o failed when a queue delivers it over the limit',
      async (counted) => {
        failedRun(counted);
        executionsService.reopenStrategyRun.mockRejectedValueOnce(usedUp);

        await expect(
          service.continueExistingExecution('exec-1', event('manual')),
        ).resolves.toMatchObject({
          executionId: 'exec-1',
          status: WorkflowExecutionStatus.FAILED,
        });

        expect(engineAdapter.executeNode).not.toHaveBeenCalled();
      },
    );

    it('runs the retry the limits admit, and not when another one reopened it first', async () => {
      failedRun({ strategyId: 'strategy-1' });
      executionsService.reopenStrategyRun.mockResolvedValueOnce(false);
      await expect(
        service.continueExistingExecution('exec-1', event('resume')),
      ).resolves.toMatchObject({ status: WorkflowExecutionStatus.RUNNING });
      expect(engineAdapter.executeNode).not.toHaveBeenCalled();

      executionsService.reopenStrategyRun.mockResolvedValueOnce(true);
      await expect(
        service.continueExistingExecution('exec-1', event('resume')),
      ).resolves.toMatchObject({ status: WorkflowExecutionStatus.COMPLETED });
      expect(engineAdapter.executeNode).toHaveBeenCalledOnce();
    });

    it('closes a reopened run that breaks before its first step', async () => {
      failedRun({ strategyId: 'strategy-1' });
      executionsService.reopenStrategyRun.mockResolvedValueOnce(true);
      engineAdapter.convertToExecutableWorkflow.mockImplementation(() => {
        throw new Error('unreadable graph');
      });

      await expect(
        service.continueExistingExecution('exec-1', event('resume')),
      ).rejects.toThrow('unreadable graph');

      expect(executionsService.completeExecution).toHaveBeenCalledWith(
        'exec-1',
        'org-1',
        'unreadable graph',
      );
    });

    it('asks no limit for a run of no strategy, or one still in progress', async () => {
      failedRun({});
      await service.continueExistingExecution('exec-1', event('resume'));

      failedRun({ strategyId: 'strategy-1' });
      const run = await executionsService.findOne();
      executionsService.findOne.mockResolvedValue({
        ...run,
        status: WorkflowExecutionStatus.RUNNING,
      });
      await service.continueExistingExecution('exec-1', event('manual'));

      expect(executionsService.reopenStrategyRun).not.toHaveBeenCalled();
      expect(engineAdapter.executeNode).toHaveBeenCalledTimes(2);
    });
  });

  describe('continueExistingExecution (#2359)', () => {
    const triggerEvent = {
      data: { source: 'retry' },
      organizationId: 'org-1',
      platform: 'twitter',
      type: 'mention',
      userId: 'user-1',
    };

    it.each([
      ['both outputs', 2, 1, WorkflowExecutionStatus.COMPLETED],
      ['missing second output', 1, 0, WorkflowExecutionStatus.FAILED],
      ['changed claim evidence', 2, 0, WorkflowExecutionStatus.FAILED],
    ] as const)(
      'settles a claim abort without replaying the graph: %s',
      async (_, count, won, status) => {
        const nodes = ['landscape', 'portrait'].map((id) => ({
          id,
          type: 'aiAvatarVideo',
          data: {},
        }));
        const error =
          'prisma.workflowNodeClaim.findFirst(): 25P02 current transaction is aborted';
        const nodeResults = nodes.slice(0, count).map((node) => ({
          nodeId: node.id,
          nodeType: node.type,
          status: WorkflowExecutionStatus.COMPLETED,
          output: { video: { id: node.id } },
        }));
        executionsService.findOne.mockResolvedValue({
          id: 'exec-abort',
          organizationId: 'org-1',
          status: WorkflowExecutionStatus.FAILED,
          error,
          userId: 'user-1',
          workflowId: 'workflow-1',
          workflowVersionId: WORKFLOW_VERSION_ID,
          totalNodes: 2,
          updatedAt: new Date(),
          nodeResults,
        });
        prisma.workflowVersion.findFirst.mockResolvedValue(
          pinnedVersion({ id: 'workflow-1', label: 'Avatar', nodes }),
        );
        prisma.workflowExecution.updateMany.mockResolvedValue({ count: won });
        const result = await service.continueProviderCallbackExecution({
          executionId: 'exec-abort',
          organizationId: 'org-1',
          workflowVersionId: WORKFLOW_VERSION_ID,
        });
        expect(result).toMatchObject({
          status,
          error: won ? undefined : error,
          nodeResults: expect.arrayContaining([
            expect.objectContaining({ output: nodeResults[0].output }),
          ]),
        });
        if (count === 1)
          expect(prisma.workflowExecution.updateMany).not.toHaveBeenCalled();
        expect(
          engineAdapter.convertToExecutableWorkflow,
        ).not.toHaveBeenCalled();
        expect(prisma.workflowNodeClaim.createMany).not.toHaveBeenCalled();
      },
    );

    it.each([
      [
        1,
        WorkflowExecutionStatus.COMPLETED,
        'Verified all saved workflow outputs.',
      ],
      [
        0,
        WorkflowExecutionStatus.FAILED,
        'Some outputs could not be verified. No steps were rerun.',
      ],
    ] as const)(
      'checks stored outputs on manual resume without a failed node ID (%s matching runs)',
      async (count, status, message) => {
        const workflow = {
          id: 'workflow-1',
          label: 'Avatar',
          nodes: [{ id: 'portrait', type: 'aiAvatarVideo', data: {} }],
        };
        const control = new WorkflowRunControlService(
          { findOne: async () => workflow } as never,
          service,
          executionsService as never,
        );
        executionsService.findOne.mockResolvedValue({
          id: 'exec-manual',
          organizationId: 'org-1',
          userId: 'user-1',
          workflowId: workflow.id,
          workflowVersionId: WORKFLOW_VERSION_ID,
          status: WorkflowExecutionStatus.FAILED,
          failedNodeId: null,
          error:
            'prisma.workflowNodeClaim.findFirst(): current transaction is aborted',
          nodeResults: [
            {
              nodeId: 'portrait',
              nodeType: 'aiAvatarVideo',
              status: WorkflowExecutionStatus.COMPLETED,
              output: { video: { id: 'saved' } },
            },
          ],
        });
        prisma.workflowVersion.findFirst.mockResolvedValue(
          pinnedVersion(workflow),
        );
        prisma.workflowExecution.updateMany.mockResolvedValue({ count });
        await expect(
          control.resumeFromFailed(
            workflow.id,
            'exec-manual',
            'user-1',
            'org-1',
          ),
        ).resolves.toEqual({
          runId: 'exec-manual',
          status,
          message,
        });
        expect(
          engineAdapter.convertToExecutableWorkflow,
        ).not.toHaveBeenCalled();
        expect(prisma.workflowNodeClaim.createMany).not.toHaveBeenCalled();
      },
    );

    it.each(['manual', 'provider'] as const)(
      'uses the recorded actor in actual node context on %s continuation',
      async (entrypoint) => {
        const actor = ' recorded-actor ';
        const version = pinnedVersion({
          id: 'workflow-1',
          label: 'Creator workflow',
        });
        executionsService.findOne.mockResolvedValue({
          id: 'exec-actor',
          organizationId: 'org-1',
          status: WorkflowExecutionStatus.FAILED,
          userId: actor,
          workflowId: 'workflow-1',
          workflowVersionId: WORKFLOW_VERSION_ID,
        });
        prisma.workflowVersion.findFirst.mockResolvedValue(version);
        engineAdapter.convertToExecutableWorkflow.mockImplementation((doc) => ({
          edges: [],
          id: 'workflow-1',
          lockedNodeIds: [],
          nodes: [
            createExecutableActionNode({
              actionId: 'publish',
              id: 'publish-node',
              label: 'Publish',
            }),
          ],
          organizationId: 'org-1',
          userId: doc.userId,
          versionId: WORKFLOW_VERSION_ID,
        }));
        engineAdapter.applyRuntimeInputValues.mockImplementation(
          (_doc, workflow) => workflow,
        );
        executionsService.updateNodeResult.mockResolvedValue({ progress: 100 });
        executionsService.completeExecution.mockResolvedValue({ metadata: {} });
        engineAdapter.executeNode.mockResolvedValue({
          nodeId: 'publish-node',
          output: {},
          creditsUsed: 0,
          retryCount: 0,
          startedAt: new Date(),
          completedAt: new Date(),
          status: 'completed',
        });
        const event = { ...triggerEvent, userId: 'resumer' };
        if (entrypoint === 'manual')
          await service.continueExistingExecution('exec-actor', event);
        else
          await service.continueProviderCallbackExecution({
            executionId: 'exec-actor',
            organizationId: 'org-1',
            workflowVersionId: WORKFLOW_VERSION_ID,
          });
        expect(engineAdapter.executeNode).toHaveBeenCalledWith(
          expect.anything(),
          expect.any(Map),
          expect.objectContaining({ userId: actor }),
          expect.objectContaining({ executionId: 'exec-actor' }),
        );
        expect(
          websocketService.publishBackgroundTaskUpdate,
        ).toHaveBeenCalledWith(expect.objectContaining({ userId: actor }));
        expect(event.userId).toBe('resumer');
        expect(version.userId).toBe('user-1');
        expect(version.workflow.userId).toBe('user-1');
      },
    );

    it('rejects a mismatched provider version before hydration or node execution', async () => {
      executionsService.findOne.mockResolvedValue({
        id: 'exec-provider',
        userId: 'recorded-provider-actor',
        workflowId: 'workflow-1',
        workflowVersionId: WORKFLOW_VERSION_ID,
      });
      await expect(
        service.continueProviderCallbackExecution({
          executionId: 'exec-provider',
          organizationId: 'org-1',
          workflowVersionId: 'wrong-version',
        }),
      ).rejects.toThrow('does not match its immutable workflow version');
      expect(prisma.workflowVersion.findFirst).not.toHaveBeenCalled();
      expect(engineAdapter.executeNode).not.toHaveBeenCalled();
      expect(executionsService.findOne).toHaveBeenCalledTimes(1);
    });

    it.each(['manual', 'provider'] as const)(
      'fails %s continuation without running nodes when the recorded actor was removed from the organization (#5892)',
      async (entrypoint) => {
        prisma.member.findFirst.mockResolvedValue(null);
        executionsService.findOne.mockResolvedValue({
          id: 'exec-removed',
          organizationId: 'org-1',
          startedAt: new Date('2026-01-01T00:00:00.000Z'),
          status: WorkflowExecutionStatus.FAILED,
          userId: 'removed-user',
          workflowId: 'workflow-1',
          workflowVersionId: WORKFLOW_VERSION_ID,
        });
        executionsService.completeExecution.mockResolvedValue({ metadata: {} });

        const result =
          entrypoint === 'manual'
            ? await service.continueExistingExecution(
                'exec-removed',
                triggerEvent,
              )
            : await service.continueProviderCallbackExecution({
                executionId: 'exec-removed',
                organizationId: 'org-1',
                workflowVersionId: WORKFLOW_VERSION_ID,
              });

        expect(prisma.member.findFirst).toHaveBeenCalledWith({
          select: { id: true },
          where: {
            isActive: true,
            isDeleted: false,
            organizationId: 'org-1',
            userId: 'removed-user',
          },
        });
        expect(result.status).toBe(WorkflowExecutionStatus.FAILED);
        expect(result.error).toContain('no longer an active member');
        expect(executionsService.completeExecution).toHaveBeenCalledWith(
          'exec-removed',
          'org-1',
          expect.stringContaining('no longer an active member'),
        );
        expect(prisma.workflowVersion.findFirst).not.toHaveBeenCalled();
        expect(engineAdapter.executeNode).not.toHaveBeenCalled();
      },
    );

    it('stops a retried run whose actor lost the brand it is held to (#14732)', async () => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      prisma.member.findFirst.mockResolvedValue({
        brands: [{ id: 'brand-kept' }],
        id: 'member-1',
        role: { key: 'creator' },
      });
      executionsService.findOne.mockResolvedValue({
        id: 'exec-lost-brand',
        metadata: { brandLimit: ['brand-lost'] },
        organizationId: 'org-1',
        status: WorkflowExecutionStatus.PENDING,
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowVersionId: WORKFLOW_VERSION_ID,
      });
      executionsService.completeExecution.mockResolvedValue({ metadata: {} });

      const result = await service.continueExistingExecution(
        'exec-lost-brand',
        triggerEvent,
      );
      vi.unstubAllEnvs();

      expect(result.status).toBe(WorkflowExecutionStatus.FAILED);
      expect(result.error).toContain('no longer has access to a brand');
      expect(engineAdapter.executeNode).not.toHaveBeenCalled();
    });

    it('fails a run whose stand-in no longer has the role, though still a member (#14652)', async () => {
      prisma.member.findFirst.mockImplementation(async ({ where }) =>
        where.role ? null : { id: 'member-1' },
      );
      executionsService.findOne.mockResolvedValue({
        id: 'exec-demoted',
        organizationId: 'org-1',
        result: { metadata: { actingForOwnerUserId: 'owner-1' } },
        startedAt: new Date('2026-01-01T00:00:00.000Z'),
        status: WorkflowExecutionStatus.PENDING,
        userId: 'demoted-user',
        workflowId: 'workflow-1',
        workflowVersionId: WORKFLOW_VERSION_ID,
      });
      executionsService.completeExecution.mockResolvedValue({ metadata: {} });

      const result = await service.continueExistingExecution(
        'exec-demoted',
        triggerEvent,
      );

      expect(result.status).toBe(WorkflowExecutionStatus.FAILED);
      expect(engineAdapter.executeNode).not.toHaveBeenCalled();
    });

    it.each([undefined, null, 42, {}, '', '  \t'])(
      'blocks continuation with invalid recorded actor %j before hydration',
      async (actor) => {
        executionsService.findOne.mockResolvedValue({
          id: 'exec-invalid',
          status: WorkflowExecutionStatus.FAILED,
          userId: actor,
          workflowId: 'workflow-1',
          workflowVersionId: WORKFLOW_VERSION_ID,
        });
        await expect(
          service.continueExistingExecution('exec-invalid', triggerEvent),
        ).rejects.toThrow('exec-invalid');
        expect(prisma.workflowVersion.findFirst).not.toHaveBeenCalled();
        expect(engineAdapter.executeNode).not.toHaveBeenCalled();
        expect(executionsService.completeExecution).not.toHaveBeenCalled();
        expect(
          websocketService.publishBackgroundTaskUpdate,
        ).not.toHaveBeenCalled();
      },
    );

    it('returns a failed shell when the execution row is missing', async () => {
      executionsService.findOne.mockResolvedValue(null);

      const result = await service.continueExistingExecution(
        'missing-exec',
        triggerEvent,
      );

      expect(result).toEqual(
        expect.objectContaining({
          executionId: 'missing-exec',
          status: WorkflowExecutionStatus.FAILED,
          workflowId: '',
        }),
      );
      expect(executionsService.findOne).toHaveBeenCalledWith({
        id: 'missing-exec',
        organizationId: 'org-1',
      });
      expect(prisma.workflowVersion.findFirst).not.toHaveBeenCalled();
    });

    it('terminalizes an existing execution when its pinned workflow was retired', async () => {
      const startedAt = new Date('2026-08-28T10:00:00.000Z');
      executionsService.findOne.mockResolvedValue({
        id: 'exec-1',
        startedAt,
        userId: 'user-1',
        status: WorkflowExecutionStatus.RUNNING,
        workflowId: 'workflow-1',
        workflowVersionId: WORKFLOW_VERSION_ID,
      });
      prisma.workflowVersion.findFirst.mockResolvedValue(
        pinnedVersion({
          id: 'workflow-1',
          isDeleted: true,
          label: 'Retired workflow',
        }),
      );
      executionsService.completeExecution.mockResolvedValue({
        id: 'exec-1',
        metadata: {},
      });

      const result = await service.continueExistingExecution(
        'exec-1',
        triggerEvent,
      );

      expect(result).toMatchObject({
        error:
          'Workflow workflow-1 is retired and cannot resume pinned version workflow-version-1',
        executionId: 'exec-1',
        startedAt,
        status: WorkflowExecutionStatus.FAILED,
      });
      expect(executionsService.completeExecution).toHaveBeenCalledWith(
        'exec-1',
        'org-1',
        'Workflow workflow-1 is retired and cannot resume pinned version workflow-version-1',
      );
      expect(engineAdapter.executeNode).not.toHaveBeenCalled();
    });

    it('no-ops when the prior execution already completed', async () => {
      executionsService.findOne.mockResolvedValue({
        completedAt: new Date('2026-08-12T10:00:00.000Z'),
        id: 'exec-1',
        nodeResults: [],
        startedAt: new Date('2026-08-12T09:00:00.000Z'),
        status: WorkflowExecutionStatus.COMPLETED,
        workflowId: 'workflow-1',
      });

      const result = await service.continueExistingExecution(
        'exec-1',
        triggerEvent,
      );

      expect(result).toEqual(
        expect.objectContaining({
          executionId: 'exec-1',
          status: WorkflowExecutionStatus.COMPLETED,
          workflowId: 'workflow-1',
        }),
      );
      expect(prisma.workflowVersion.findFirst).not.toHaveBeenCalled();
      expect(executionsService.createExecution).not.toHaveBeenCalled();
    });

    it('no-ops when the prior execution was cancelled', async () => {
      executionsService.findOne.mockResolvedValue({
        completedAt: new Date('2026-08-12T10:05:00.000Z'),
        id: 'exec-1',
        nodeResults: [],
        startedAt: new Date('2026-08-12T09:00:00.000Z'),
        status: WorkflowExecutionStatus.CANCELLED,
        workflowId: 'workflow-1',
      });

      const result = await service.continueExistingExecution(
        'exec-1',
        triggerEvent,
      );

      expect(result).toEqual(
        expect.objectContaining({
          executionId: 'exec-1',
          status: WorkflowExecutionStatus.CANCELLED,
          workflowId: 'workflow-1',
        }),
      );
      expect(prisma.workflowVersion.findFirst).not.toHaveBeenCalled();
      expect(executionsService.startExecution).not.toHaveBeenCalled();
      expect(executionsService.createExecution).not.toHaveBeenCalled();
    });

    it('runs no node when the execution is cancelled between the retry read and its start', async () => {
      const executableWorkflow: ExecutableWorkflow = {
        edges: [],
        id: 'workflow-1',
        lockedNodeIds: [],
        nodes: [
          createExecutableActionNode({
            actionId: 'publish',
            id: 'publish-node',
            label: 'Publish',
          }),
        ],
        organizationId: 'org-1',
        userId: 'user-1',
        versionId: WORKFLOW_VERSION_ID,
      };
      const failedRow = {
        id: 'exec-race',
        userId: 'user-1',
        status: WorkflowExecutionStatus.FAILED,
        workflowId: 'workflow-1',
        workflowVersionId: WORKFLOW_VERSION_ID,
      };
      executionsService.findOne
        .mockResolvedValueOnce(failedRow)
        .mockResolvedValue({
          ...failedRow,
          completedAt: new Date('2026-08-12T10:05:00.000Z'),
          status: WorkflowExecutionStatus.CANCELLED,
        });
      prisma.workflowVersion.findFirst.mockResolvedValue(
        pinnedVersion({ id: 'workflow-1', label: 'Cancelled retry' }),
      );
      engineAdapter.convertToExecutableWorkflow.mockReturnValue(
        executableWorkflow,
      );
      engineAdapter.applyRuntimeInputValues.mockReturnValue(executableWorkflow);
      // The compare-and-set start found the row already CANCELLED.
      executionsService.startExecution.mockResolvedValue(null);

      const result = await service.continueExistingExecution(
        'exec-race',
        triggerEvent,
      );

      expect(result).toEqual(
        expect.objectContaining({
          executionId: 'exec-race',
          nodeResults: [],
          status: WorkflowExecutionStatus.CANCELLED,
        }),
      );
      expect(engineAdapter.executeNode).not.toHaveBeenCalled();
      expect(executionsService.completeExecution).not.toHaveBeenCalled();
    });

    it('re-enters a PENDING prior execution under the same id', async () => {
      const executableWorkflow: ExecutableWorkflow = {
        edges: [],
        id: 'workflow-1',
        lockedNodeIds: [],
        nodes: [
          createExecutableActionNode({
            actionId: 'llm',
            id: 'action-node',
            label: 'Action',
          }),
        ],
        organizationId: 'org-1',
        userId: 'user-1',
        versionId: WORKFLOW_VERSION_ID,
      };

      executionsService.findOne.mockResolvedValue({
        id: 'exec-pending',
        userId: 'user-1',
        status: WorkflowExecutionStatus.PENDING,
        workflowId: 'workflow-1',
        workflowVersionId: WORKFLOW_VERSION_ID,
      });
      prisma.workflowVersion.findFirst.mockResolvedValue(
        pinnedVersion({
          id: 'workflow-1',
          label: 'Pending resume',
        }),
      );
      engineAdapter.convertToExecutableWorkflow.mockReturnValue(
        executableWorkflow,
      );
      engineAdapter.applyRuntimeInputValues.mockReturnValue(executableWorkflow);
      executionsService.startExecution.mockResolvedValue({
        id: 'exec-pending',
      });
      executionsService.updateExecutionMetadata.mockResolvedValue({
        id: 'exec-pending',
      });
      executionsService.updateNodeResult.mockResolvedValue({
        id: 'exec-pending',
        progress: 100,
      });
      engineAdapter.executeNode.mockResolvedValue({
        completedAt: new Date(),
        creditsUsed: 0,
        nodeId: 'pending-node',
        output: {},
        retryCount: 0,
        startedAt: new Date(),
        status: 'completed',
      });
      executionsService.completeExecution.mockResolvedValue({
        id: 'exec-pending',
        metadata: {},
      });

      const result = await service.continueExistingExecution(
        'exec-pending',
        triggerEvent,
      );

      expect(executionsService.createExecution).not.toHaveBeenCalled();
      expect(executionsService.startExecution).toHaveBeenCalledWith(
        'exec-pending',
        'org-1',
      );
      expect(result.executionId).toBe('exec-pending');
      expect(prisma.workflowVersion.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: WORKFLOW_VERSION_ID,
            workflowId: 'workflow-1',
          }),
        }),
      );
    });

    it('re-enters the same execution id without creating a new row when failed', async () => {
      const executableWorkflow: ExecutableWorkflow = {
        edges: [],
        id: 'workflow-1',
        lockedNodeIds: [],
        nodes: [
          createExecutableActionNode({
            actionId: 'publish',
            id: 'publish-node',
            label: 'Publish',
          }),
        ],
        organizationId: 'org-1',
        userId: 'user-1',
        versionId: WORKFLOW_VERSION_ID,
      };

      executionsService.findOne.mockResolvedValue({
        id: 'exec-1',
        userId: 'user-1',
        status: WorkflowExecutionStatus.FAILED,
        workflowId: 'workflow-1',
        workflowVersionId: WORKFLOW_VERSION_ID,
      });
      prisma.workflowVersion.findFirst.mockResolvedValue(
        pinnedVersion({
          id: 'workflow-1',
          label: 'Retry workflow',
        }),
      );
      engineAdapter.convertToExecutableWorkflow.mockReturnValue(
        executableWorkflow,
      );
      engineAdapter.applyRuntimeInputValues.mockReturnValue(executableWorkflow);
      executionsService.startExecution.mockResolvedValue({ id: 'exec-1' });
      executionsService.updateExecutionMetadata.mockResolvedValue({
        id: 'exec-1',
      });
      executionsService.updateNodeResult.mockResolvedValue({
        id: 'exec-1',
        progress: 100,
      });
      engineAdapter.executeNode.mockResolvedValue({
        completedAt: new Date(),
        creditsUsed: 0,
        nodeId: 'publish-node',
        output: { ok: true },
        retryCount: 0,
        startedAt: new Date(),
        status: 'completed',
      } satisfies NodeExecutionResult);
      executionsService.completeExecution.mockResolvedValue({
        id: 'exec-1',
        metadata: {},
      });

      const result = await service.continueExistingExecution(
        'exec-1',
        triggerEvent,
      );

      expect(executionsService.createExecution).not.toHaveBeenCalled();
      expect(executionsService.startExecution).toHaveBeenCalledWith(
        'exec-1',
        'org-1',
      );
      expect(result.executionId).toBe('exec-1');
      expect(result.workflowId).toBe('workflow-1');
    });
  });
});
