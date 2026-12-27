import { WorkflowExecutionGraphService } from '@api/collections/workflows/services/workflow-execution-graph.service';
import type { TriggerEvent } from '@api/collections/workflows/services/workflow-executor.types';
import { WorkflowNodeContinuationService } from '@api/collections/workflows/services/workflow-node-continuation.service';
import { WorkflowNodeGraphRunnerService } from '@api/collections/workflows/services/workflow-node-graph-runner.service';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import {
  createExecutableActionNode,
  type ExecutableNode,
  type ExecutableWorkflow,
  type NodeExecutionResult,
} from '@genfeedai/workflows/engine';
import { describe, expect, it } from 'vitest';

const triggerEvent: TriggerEvent = {
  data: {},
  organizationId: 'org-1',
  platform: 'system-workflow',
  type: 'manual',
  userId: 'user-1',
};

interface PersistedNodeRow {
  creditsUsed?: number;
  error?: string;
  nodeId: string;
  output?: unknown;
  status: WorkflowExecutionStatus;
}

function buildRunner(args: {
  hasContinuation?: boolean;
  includeContinuationService?: boolean;
  nodeHandlers?: Record<
    string,
    (inputs: Map<string, unknown>) => Promise<NodeExecutionResult>
  >;
  priorNodeResults: PersistedNodeRow[];
}) {
  const executedNodeIds: string[] = [];
  const chargedByNode = new Map<string, number>();

  for (const row of args.priorNodeResults) {
    if (
      row.status === WorkflowExecutionStatus.COMPLETED &&
      typeof row.creditsUsed === 'number' &&
      row.creditsUsed > 0
    ) {
      chargedByNode.set(row.nodeId, row.creditsUsed);
    }
  }

  const engineAdapter = {
    executeNode: async (
      node: ExecutableNode,
      inputs: Map<string, unknown>,
    ): Promise<NodeExecutionResult> => {
      executedNodeIds.push(node.id);
      const handler = args.nodeHandlers?.[node.id];
      const result = handler
        ? await handler(inputs)
        : {
            completedAt: new Date(),
            creditsUsed: 0,
            nodeId: node.id,
            output: { ok: true },
            retryCount: 0,
            startedAt: new Date(),
            status: 'completed' as const,
          };
      if (result.status === 'completed' && result.creditsUsed > 0) {
        chargedByNode.set(
          node.id,
          (chargedByNode.get(node.id) ?? 0) + result.creditsUsed,
        );
      }
      return result;
    },
  };

  const executionsService = {
    findOne: async () => ({
      id: 'exec-1',
      nodeResults: args.priorNodeResults,
      result: {},
      status: WorkflowExecutionStatus.FAILED,
    }),
  };

  const progressService = {
    emitEvent: async () => undefined,
    trackNodeResult: async () => undefined,
  };

  const nodeProgressTracker = {
    injectTriggerNode: async () => undefined,
    trackNodeCompleted: async () => undefined,
    trackNodeFailed: async () => undefined,
    trackNodeStarted: async () => undefined,
  };

  const reviewGateService = {
    pauseForReviewGate: async () => null,
  };

  const continuationService =
    args.includeContinuationService === false
      ? undefined
      : Object.assign(
          new WorkflowNodeContinuationService(
            {
              workflowNodeContinuation: {
                findFirst: async () =>
                  args.hasContinuation === true ? { id: 'cont-1' } : null,
              },
            } as never,
            {} as never,
          ),
          {
            attachInitialOutput: async () => ({ kind: 'waiting' as const }),
          },
        );

  const runner = new WorkflowNodeGraphRunnerService(
    engineAdapter as never,
    new WorkflowExecutionGraphService(),
    progressService as never,
    nodeProgressTracker as never,
    reviewGateService as never,
    executionsService as never,
    undefined,
    continuationService as never,
  );

  return { chargedByNode, executedNodeIds, runner };
}

describe('WorkflowNodeGraphRunnerService — retryable failed-node continuation (#13404)', () => {
  const linearWorkflow: ExecutableWorkflow = {
    edges: [
      { id: 'e1', source: 'step-1', target: 'step-2', targetHandle: 'input' },
      { id: 'e2', source: 'step-2', target: 'step-3', targetHandle: 'input' },
    ],
    emitSharedEvents: false,
    id: 'workflow-1',
    lockedNodeIds: [],
    nodes: [
      createExecutableActionNode({
        actionId: 'article.generation.review-draft',
        id: 'step-1',
        label: 'Step 1',
      }),
      createExecutableActionNode({
        actionId: 'article.generation.revise-draft',
        id: 'step-2',
        label: 'Step 2',
      }),
      createExecutableActionNode({
        actionId: 'article.generation.persist-draft',
        id: 'step-3',
        label: 'Step 3',
      }),
    ],
    organizationId: 'org-1',
    userId: 'user-1',
    versionId: 'version-1',
  };

  it('re-runs a retryable timed-out node, keeps completed upstream nodes settled, and charges credits once', async () => {
    const receivedByStep2: unknown[] = [];
    const { chargedByNode, executedNodeIds, runner } = buildRunner({
      nodeHandlers: {
        'step-2': async (inputs) => {
          receivedByStep2.push(inputs.get('input'));
          return {
            completedAt: new Date(),
            creditsUsed: 2,
            nodeId: 'step-2',
            output: { revised: true },
            retryCount: 0,
            startedAt: new Date(),
            status: 'completed',
          };
        },
        'step-3': async (inputs) => ({
          completedAt: new Date(),
          creditsUsed: 1,
          nodeId: 'step-3',
          output: { persistedFrom: inputs.get('input') },
          retryCount: 0,
          startedAt: new Date(),
          status: 'completed',
        }),
      },
      priorNodeResults: [
        {
          creditsUsed: 3,
          nodeId: 'step-1',
          output: { draft: 'v1' },
          status: WorkflowExecutionStatus.COMPLETED,
        },
        {
          creditsUsed: 0,
          error: 'Nodes failed: step-2: request timed out',
          nodeId: 'step-2',
          status: WorkflowExecutionStatus.FAILED,
        },
      ],
    });

    const result = await runner.executeNodeGraph(
      linearWorkflow,
      triggerEvent,
      'exec-1',
      { startedAt: new Date(), workflowLabel: 'Linear Retry' },
    );

    expect(result.status).toBe('completed');
    expect(executedNodeIds).toEqual(['step-2', 'step-3']);
    expect(receivedByStep2).toEqual([{ draft: 'v1' }]);
    expect(result.totalCreditsUsed).toBe(6);
    expect(Object.fromEntries(chargedByNode)).toEqual({
      'step-1': 3,
      'step-2': 2,
      'step-3': 1,
    });
    expect(result.nodeResults.get('step-3')?.output).toEqual({
      persistedFrom: { revised: true },
    });
  });

  it('keeps non-retryable failures terminal without re-running any node', async () => {
    const { chargedByNode, executedNodeIds, runner } = buildRunner({
      priorNodeResults: [
        {
          creditsUsed: 3,
          nodeId: 'step-1',
          output: { draft: 'v1' },
          status: WorkflowExecutionStatus.COMPLETED,
        },
        {
          creditsUsed: 0,
          error: 'Forbidden',
          nodeId: 'step-2',
          status: WorkflowExecutionStatus.FAILED,
        },
      ],
    });

    const result = await runner.executeNodeGraph(
      linearWorkflow,
      triggerEvent,
      'exec-1',
      { startedAt: new Date(), workflowLabel: 'Terminal Failure' },
    );

    expect(result.status).toBe('failed');
    expect(result.error).toContain('Forbidden');
    expect(executedNodeIds).toEqual([]);
    expect(result.totalCreditsUsed).toBe(3);
    expect(Object.fromEntries(chargedByNode)).toEqual({ 'step-1': 3 });
  });

  it('keeps a provider-callback node terminal when a timeout happened after a continuation row was already created', async () => {
    const mediaWorkflow: ExecutableWorkflow = {
      ...linearWorkflow,
      edges: [
        {
          id: 'e1',
          source: 'step-1',
          target: 'image-1',
          targetHandle: 'prompt',
        },
      ],
      nodes: [
        linearWorkflow.nodes[0],
        createExecutableActionNode({
          actionId: 'imageGen',
          id: 'image-1',
          label: 'Generate Image',
        }),
      ],
    };

    const { chargedByNode, executedNodeIds, runner } = buildRunner({
      hasContinuation: true,
      priorNodeResults: [
        {
          creditsUsed: 3,
          nodeId: 'step-1',
          output: { prompt: 'sunset' },
          status: WorkflowExecutionStatus.COMPLETED,
        },
        {
          creditsUsed: 0,
          error: 'timeout of 30000ms exceeded',
          nodeId: 'image-1',
          status: WorkflowExecutionStatus.FAILED,
        },
      ],
    });

    const result = await runner.executeNodeGraph(
      mediaWorkflow,
      triggerEvent,
      'exec-1',
      { startedAt: new Date(), workflowLabel: 'Accepted Provider Timeout' },
    );

    expect(result.status).toBe('failed');
    expect(result.error).toContain('timeout of 30000ms exceeded');
    expect(executedNodeIds).toEqual([]);
    expect(result.totalCreditsUsed).toBe(3);
    expect(Object.fromEntries(chargedByNode)).toEqual({ 'step-1': 3 });
  });

  it('retries a provider-callback node that timed out before any continuation row was created', async () => {
    const mediaWorkflow: ExecutableWorkflow = {
      ...linearWorkflow,
      edges: [],
      nodes: [
        createExecutableActionNode({
          actionId: 'imageGen',
          id: 'image-1',
          label: 'Generate Image',
        }),
      ],
    };

    const { executedNodeIds, runner } = buildRunner({
      hasContinuation: false,
      nodeHandlers: {
        'image-1': async () => ({
          creditsUsed: 5,
          nodeId: 'image-1',
          output: {
            id: 'ing-1',
            model: 'flux',
            provider: 'replicate',
            status: 'PROCESSING',
          },
          retryCount: 0,
          startedAt: new Date(),
          status: 'running',
        }),
      },
      priorNodeResults: [
        {
          creditsUsed: 0,
          error: 'request timed out',
          nodeId: 'image-1',
          status: WorkflowExecutionStatus.FAILED,
        },
      ],
    });

    const result = await runner.executeNodeGraph(
      mediaWorkflow,
      triggerEvent,
      'exec-1',
      { startedAt: new Date(), workflowLabel: 'Pre-Submission Timeout' },
    );

    expect(result.status).toBe('running');
    expect(executedNodeIds).toEqual(['image-1']);
    expect(result.totalCreditsUsed).toBe(5);
  });

  describe('a step refused for lack of credits', () => {
    const shortfall =
      'Insufficient organization credits. Available: 29.8, Required: 30, Max overdraft: 0';

    async function continueRun(input: {
      actionId: 'lipSync' | 'textToSpeech' | 'publish';
      eventType: string;
      hasContinuation?: boolean;
    }) {
      const { executedNodeIds, runner } = buildRunner({
        hasContinuation: input.hasContinuation ?? false,
        nodeHandlers: {
          'last-step': async () => ({
            creditsUsed: 30,
            nodeId: 'last-step',
            output: { id: 'ing-1', status: 'PROCESSING' },
            retryCount: 0,
            startedAt: new Date(),
            status: 'running',
          }),
        },
        priorNodeResults: [
          {
            creditsUsed: 3,
            nodeId: 'step-1',
            output: { draft: 'v1' },
            status: WorkflowExecutionStatus.COMPLETED,
          },
          {
            creditsUsed: 0,
            error: shortfall,
            nodeId: 'last-step',
            status: WorkflowExecutionStatus.FAILED,
          },
        ],
      });
      const result = await runner.executeNodeGraph(
        {
          ...linearWorkflow,
          edges: [
            {
              id: 'e1',
              source: 'step-1',
              target: 'last-step',
              targetHandle: 'input',
            },
          ],
          nodes: [
            linearWorkflow.nodes[0],
            createExecutableActionNode({
              actionId: input.actionId,
              id: 'last-step',
              label: 'Last step',
            }),
          ],
        },
        { ...triggerEvent, type: input.eventType },
        'exec-1',
        { startedAt: new Date(), workflowLabel: 'Top-up' },
      );
      return { executedNodeIds, status: result.status };
    }

    it('runs again, and nothing before it, when a person resumes the run', async () => {
      expect(
        await continueRun({ actionId: 'lipSync', eventType: 'resume' }),
      ).toEqual({ executedNodeIds: ['last-step'], status: 'running' });
    });

    it.each([
      ['an automatic retry', { actionId: 'lipSync', eventType: 'manual' }],
      [
        'a step the provider may already have',
        { actionId: 'lipSync', eventType: 'resume', hasContinuation: true },
      ],
      [
        'a step that may act before it charges',
        { actionId: 'publish', eventType: 'resume' },
      ],
      [
        'a synchronous paid step',
        { actionId: 'textToSpeech', eventType: 'resume' },
      ],
    ] as const)('stays failed for %s', async (_case, input) => {
      expect(await continueRun(input)).toEqual({
        executedNodeIds: [],
        status: 'failed',
      });
    });
  });

  it('fails closed for a provider-callback node when continuation lookup is unavailable', async () => {
    const mediaWorkflow: ExecutableWorkflow = {
      ...linearWorkflow,
      edges: [],
      nodes: [
        createExecutableActionNode({
          actionId: 'imageGen',
          id: 'image-1',
          label: 'Generate Image',
        }),
      ],
    };

    const { executedNodeIds, runner } = buildRunner({
      includeContinuationService: false,
      priorNodeResults: [
        {
          creditsUsed: 0,
          error: 'request timed out',
          nodeId: 'image-1',
          status: WorkflowExecutionStatus.FAILED,
        },
      ],
    });

    const result = await runner.executeNodeGraph(
      mediaWorkflow,
      triggerEvent,
      'exec-1',
      { startedAt: new Date(), workflowLabel: 'No Continuation Service' },
    );

    expect(result.status).toBe('failed');
    expect(executedNodeIds).toEqual([]);
  });

  it.each([
    [
      'publish',
      createExecutableActionNode({
        actionId: 'publish',
        id: 'guarded-node',
        label: 'Publish',
      }),
      'request timed out',
    ],
    [
      'textToSpeech',
      createExecutableActionNode({
        actionId: 'textToSpeech',
        id: 'guarded-node',
        label: 'TTS',
      }),
      'timeout of 30000ms exceeded',
    ],
    [
      'DB insert (persist-draft)',
      createExecutableActionNode({
        actionId: 'article.generation.persist-draft',
        id: 'guarded-node',
        label: 'Persist Draft',
      }),
      'upstream 503',
    ],
    [
      'unclassified synchronous action',
      {
        config: { actionId: 'custom.unclassified.action', parameters: {} },
        id: 'guarded-node',
        inputs: [],
        label: 'Unclassified Action',
        type: 'genfeedAction',
      } satisfies ExecutableNode,
      'HTTP 429 Too Many Requests',
    ],
  ])(
    'fails closed and keeps %s terminal even on retryable errors',
    async (_label, guardedNode, errorMessage) => {
      const guardedWorkflow: ExecutableWorkflow = {
        ...linearWorkflow,
        edges: [
          {
            id: 'e1',
            source: 'step-1',
            target: 'guarded-node',
            targetHandle: 'input',
          },
        ],
        nodes: [linearWorkflow.nodes[0], guardedNode],
      };

      const { chargedByNode, executedNodeIds, runner } = buildRunner({
        priorNodeResults: [
          {
            creditsUsed: 3,
            nodeId: 'step-1',
            output: { draft: 'v1' },
            status: WorkflowExecutionStatus.COMPLETED,
          },
          {
            creditsUsed: 0,
            error: errorMessage,
            nodeId: 'guarded-node',
            status: WorkflowExecutionStatus.FAILED,
          },
        ],
      });

      const result = await runner.executeNodeGraph(
        guardedWorkflow,
        triggerEvent,
        'exec-1',
        { startedAt: new Date(), workflowLabel: 'Fail Closed Sync' },
      );

      expect(result.status).toBe('failed');
      expect(result.error).toContain(errorMessage);
      expect(executedNodeIds).toEqual([]);
      expect(result.totalCreditsUsed).toBe(3);
      expect(Object.fromEntries(chargedByNode)).toEqual({ 'step-1': 3 });
    },
  );
});
