import { WorkflowDelayResumeService } from '@api/collections/workflows/services/workflow-delay-resume.service';
import { WorkflowExecutionGraphService } from '@api/collections/workflows/services/workflow-execution-graph.service';
import type {
  DelayResumeJobData,
  TriggerEvent,
} from '@api/collections/workflows/services/workflow-executor.types';
import { WorkflowNodeClaimLeaseLostError } from '@api/collections/workflows/services/workflow-node-claim.service';
import { WorkflowNodeGraphRunnerService } from '@api/collections/workflows/services/workflow-node-graph-runner.service';
import { WorkflowFundingAdmissionClosedException } from '@api/exceptions/business-logic.exception';
import {
  createExecutableActionNode,
  type ExecutableNode,
  type ExecutableWorkflow,
  type NodeExecutionResult,
} from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';
import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('WorkflowNodeGraphRunnerService — lost-lease catch path (#4307)', () => {
  const engineAdapter = { executeNode: vi.fn(), executeWorkflow: vi.fn() };
  const progressService = { emitEvent: vi.fn(), trackNodeResult: vi.fn() };
  const nodeProgressTracker = {
    injectTriggerNode: vi.fn(),
    trackNodeFailed: vi.fn(),
    trackNodeCompleted: vi.fn(),
    trackNodeStarted: vi.fn(),
  };
  const reviewGateService = { pauseForReviewGate: vi.fn() };
  const nodeClaimService = {
    complete: vi.fn(),
    runWithLeaseHeartbeat: vi.fn(),
    tryClaim: vi.fn(),
  };

  let runner: WorkflowNodeGraphRunnerService;

  const node = createExecutableActionNode({
    actionId: 'publish',
    id: 'publish',
    label: 'Publish',
  });

  const workflow: ExecutableWorkflow = {
    edges: [],
    emitSharedEvents: false,
    id: 'workflow-1',
    lockedNodeIds: [],
    nodes: [node],
    organizationId: 'org-1',
    userId: 'user-1',
    versionId: 'version-1',
  };

  const triggerEvent: TriggerEvent = {
    data: {},
    organizationId: 'org-1',
    platform: 'internal',
    type: 'manual',
    userId: 'user-1',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    nodeProgressTracker.injectTriggerNode.mockResolvedValue(undefined);
    nodeProgressTracker.trackNodeStarted.mockResolvedValue(undefined);
    nodeProgressTracker.trackNodeFailed.mockResolvedValue(undefined);
    nodeClaimService.tryClaim.mockResolvedValue({
      action: 'claimed',
      lease: {
        executionId: 'execution-1',
        leaseOwnerId: 'owner-1',
        nodeId: 'publish',
        organizationId: 'org-1',
      },
    });
    runner = new WorkflowNodeGraphRunnerService(
      engineAdapter as never,
      new WorkflowExecutionGraphService(),
      progressService as never,
      nodeProgressTracker as never,
      reviewGateService as never,
      undefined,
      nodeClaimService as never,
      undefined,
    );
  });

  it('runs the nodes under the brands stored on the execution', async () => {
    const limits: unknown[] = [];
    engineAdapter.executeNode.mockImplementation(async () => {
      limits.push(getBrandLimit());
      return {
        creditsUsed: 0,
        nodeId: node.id,
        output: 'published',
        retryCount: 0,
        startedAt: new Date(),
        status: 'completed',
      } satisfies NodeExecutionResult;
    });
    const limited = new WorkflowNodeGraphRunnerService(
      engineAdapter as never,
      new WorkflowExecutionGraphService(),
      progressService as never,
      nodeProgressTracker as never,
      reviewGateService as never,
      {
        findOne: vi
          .fn()
          .mockResolvedValue({ metadata: { brandLimit: ['brand-a'] } }),
      } as never,
    );

    await limited.executeNodeGraph(workflow, triggerEvent, 'execution-1', {
      startedAt: new Date(),
      workflowLabel: 'Publish',
    });

    expect(limits).toEqual([['brand-a']]);
  });

  it('reruns a selected locked node while preserving workflow inputs and upstream cached media', async () => {
    const received: unknown[] = [];
    engineAdapter.executeNode.mockImplementation(
      async (
        current: ExecutableNode,
        inputs: Map<string, unknown>,
      ): Promise<NodeExecutionResult> => {
        received.push(inputs.get('language'), inputs.get('video'));
        return {
          nodeId: current.id,
          status: 'completed',
          output: 'new-speech',
          startedAt: new Date(),
          retryCount: 0,
          creditsUsed: 0,
        };
      },
    );
    const graph: ExecutableWorkflow = {
      ...workflow,
      lockedNodeIds: ['language', 'source', 'publish'],
      nodes: [
        {
          id: 'language',
          type: 'workflowInput',
          inputs: [],
          label: 'Language',
          config: {},
          isLocked: true,
          cachedOutput: 'es',
        },
        {
          ...node,
          id: 'source',
          isLocked: true,
          cachedOutput: { id: 'original-video' },
        },
        { ...node, isLocked: true, cachedOutput: 'old-speech' },
      ],
      edges: [
        {
          id: 'language-speech',
          source: 'language',
          target: 'publish',
          targetHandle: 'language',
        },
        {
          id: 'source-speech',
          source: 'source',
          target: 'publish',
          targetHandle: 'video',
        },
      ],
    };
    const graphRunner = new WorkflowNodeGraphRunnerService(
      engineAdapter as never,
      new WorkflowExecutionGraphService(),
      progressService as never,
      nodeProgressTracker as never,
      reviewGateService as never,
    );
    const result = await graphRunner.executeNodeGraph(
      graph,
      triggerEvent,
      'partial-execution',
      {
        startedAt: new Date(),
        workflowLabel: 'Localize',
        selectedNodeIds: ['publish'],
        respectLocks: false,
      },
    );
    expect(result.status).toBe('completed');
    expect(received).toEqual(['es', { id: 'original-video' }]);
    expect(engineAdapter.executeNode).toHaveBeenCalledTimes(1);
    expect(result.nodeResults.get('publish')?.output).toBe('new-speech');
  });

  it.each([null, 'prepare', 'infer', 'finalize'])(
    'runs the shared failure handler only for an actual failure (%s)',
    async (failedNode) => {
      const sources = ['prepare', 'infer', 'finalize'];
      const called: string[] = [];
      const failures: unknown[] = [];
      engineAdapter.executeNode.mockImplementation(
        async (
          current: ExecutableNode,
          inputs: Map<string, unknown>,
        ): Promise<NodeExecutionResult> => {
          called.push(current.id);
          if (current.id === 'fail-turn') failures.push(inputs.get('failure'));
          return {
            nodeId: current.id,
            status: current.id === failedNode ? 'failed' : 'completed',
            error: current.id === failedNode ? 'boom' : undefined,
            output: { failure: null, result: 'ok' },
            startedAt: new Date(),
            retryCount: 0,
            creditsUsed: 0,
          };
        },
      );
      const graph: ExecutableWorkflow = {
        ...workflow,
        nodes: [...sources, 'fail-turn'].map((id) =>
          createExecutableActionNode({ actionId: 'publish', id, label: id }),
        ),
        edges: [
          { id: 'prepare-infer', source: 'prepare', target: 'infer' },
          { id: 'infer-finalize', source: 'infer', target: 'finalize' },
          ...sources.map((source) => ({
            id: `${source}-failure`,
            source,
            sourceHandle: 'failure',
            target: 'fail-turn',
            targetHandle: 'failure',
          })),
        ],
      };
      const graphRunner = new WorkflowNodeGraphRunnerService(
        engineAdapter as never,
        new WorkflowExecutionGraphService(),
        progressService as never,
        nodeProgressTracker as never,
        reviewGateService as never,
      );
      await graphRunner.executeNodeGraph(graph, triggerEvent, 'execution-1', {
        startedAt: new Date(),
        workflowLabel: 'Agent turn',
      });
      expect(called).toEqual(
        failedNode
          ? [...sources.slice(0, sources.indexOf(failedNode) + 1), 'fail-turn']
          : sources,
      );
      expect(failures).toEqual(
        failedNode
          ? [
              expect.objectContaining({
                failedNodeId: failedNode,
                error: 'boom',
              }),
            ]
          : [],
      );
    },
  );

  it.each([false, true])(
    'routes mixed begin data and dispatch failure through actual compensation classification (%s)',
    async (failed) => {
      const called: string[] = [];
      const beginState = { acquired: true, organizationId: 'org-1' };
      engineAdapter.executeNode.mockImplementation(
        async (
          current: ExecutableNode,
          inputs: Map<string, unknown>,
        ): Promise<NodeExecutionResult> => {
          called.push(current.id);
          if (current.id === 'release') {
            expect(inputs.get('state')).toEqual(beginState);
            expect(inputs.get('failure')).toMatchObject({
              failedNodeId: 'dispatch',
              error: 'boom',
            });
          }
          return {
            nodeId: current.id,
            status:
              current.id === 'dispatch' && failed ? 'failed' : 'completed',
            error: current.id === 'dispatch' && failed ? 'boom' : undefined,
            output: current.id === 'begin' ? beginState : {},
            creditsUsed: 0,
            retryCount: 0,
            startedAt: new Date(),
          };
        },
      );
      const graph: ExecutableWorkflow = {
        ...workflow,
        nodes: [
          createExecutableActionNode({
            id: 'begin',
            actionId: 'agent.autopilot.begin',
          }),
          createExecutableActionNode({ id: 'dispatch', actionId: 'publish' }),
          createExecutableActionNode({
            id: 'release',
            actionId: 'agent.autopilot.fail',
          }),
        ],
        edges: [
          { id: 'work', source: 'begin', target: 'dispatch' },
          {
            id: 'state',
            source: 'begin',
            target: 'release',
            targetHandle: 'state',
          },
          {
            id: 'failure',
            source: 'dispatch',
            target: 'release',
            sourceHandle: 'failure',
            targetHandle: 'failure',
          },
        ],
      };
      const graphRunner = new WorkflowNodeGraphRunnerService(
        engineAdapter as never,
        new WorkflowExecutionGraphService(),
        progressService as never,
        nodeProgressTracker as never,
        reviewGateService as never,
      );
      const result = await graphRunner.executeNodeGraph(
        graph,
        triggerEvent,
        'execution-1',
        { startedAt: new Date(), workflowLabel: 'Mixed sweep' },
      );
      expect(called).toEqual(
        failed ? ['begin', 'dispatch', 'release'] : ['begin', 'dispatch'],
      );
      expect(result.status).toBe(failed ? 'failed' : 'completed');
    },
  );

  it.each([false, true])(
    'restores failed status after delay resume (cached failure: %s)',
    async (cachedFailure) => {
      const failure = { error: 'boom', failedNodeId: 'work', nodeOutputs: {} };
      const called: string[] = [];
      const receivedFailures: unknown[] = [];
      engineAdapter.executeNode.mockImplementation(
        async (
          current: ExecutableNode,
          inputs: Map<string, unknown>,
        ): Promise<NodeExecutionResult> => {
          called.push(current.id);
          receivedFailures.push(inputs.get('failure'));
          return {
            nodeId: current.id,
            status: 'completed',
            output: {},
            startedAt: new Date(),
            retryCount: 0,
            creditsUsed: 0,
          };
        },
      );
      const resumedRunner = new WorkflowNodeGraphRunnerService(
        engineAdapter as never,
        new WorkflowExecutionGraphService(),
        progressService as never,
        nodeProgressTracker as never,
        reviewGateService as never,
        {
          findOne: vi.fn().mockResolvedValue({
            nodeResults: [
              {
                nodeId: 'work',
                status: 'failed',
                error: 'boom',
                creditsUsed: 0,
              },
              {
                nodeId: 'delay',
                status: 'completed',
                output: {},
                creditsUsed: 0,
              },
            ],
          }),
        } as never,
      );
      const graph: ExecutableWorkflow = {
        ...workflow,
        nodes: ['work', 'delay', 'handler'].map((id) =>
          createExecutableActionNode({ actionId: 'publish', id, label: id }),
        ),
        edges: [
          {
            id: 'failure-handler',
            source: 'work',
            sourceHandle: 'failure',
            target: 'handler',
            targetHandle: 'failure',
          },
          { id: 'delay-handler', source: 'delay', target: 'handler' },
        ],
      };
      await resumedRunner.executeNodeGraph(graph, triggerEvent, 'execution-1', {
        startedAt: new Date(),
        workflowLabel: 'Resumed workflow',
        nodeOutputCache: cachedFailure
          ? { work: { failure }, delay: {} }
          : { delay: {} },
      });
      expect(called).toEqual(['handler']);
      expect(receivedFailures).toEqual([
        expect.objectContaining({ error: 'boom', failedNodeId: 'work' }),
      ]);
    },
  );

  it('records the node as failed and never throws when the lease was lost, without a redundant stale-owner complete() write', async () => {
    nodeClaimService.runWithLeaseHeartbeat.mockRejectedValue(
      new WorkflowNodeClaimLeaseLostError({
        executionId: 'execution-1',
        nodeId: 'publish',
      }),
    );

    const result = await runner.executeNodeGraph(
      workflow,
      triggerEvent,
      'execution-1',
      {
        startedAt: new Date(),
        workflowLabel: 'Test workflow',
      },
    );

    expect(result.status).toBe('failed');
    expect(result.nodeResults.get('publish')?.status).toBe('failed');
    expect(result.nodeResults.get('publish')?.error).toContain(
      'Workflow node claim lease lost for execution-1/publish',
    );
    expect(nodeClaimService.complete).not.toHaveBeenCalled();
    expect(nodeProgressTracker.trackNodeFailed).toHaveBeenCalledWith(
      expect.objectContaining({ nodeId: 'publish' }),
    );
  });

  it('still calls complete() with the stale owner for a non-lease-lost failure', async () => {
    nodeClaimService.runWithLeaseHeartbeat.mockRejectedValue(
      new Error('provider timeout'),
    );
    nodeClaimService.complete.mockResolvedValue(undefined);

    const result = await runner.executeNodeGraph(
      workflow,
      triggerEvent,
      'execution-1',
      {
        startedAt: new Date(),
        workflowLabel: 'Test workflow',
      },
    );

    expect(result.status).toBe('failed');
    expect(nodeClaimService.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        executionId: 'execution-1',
        leaseOwnerId: 'owner-1',
        nodeId: 'publish',
        status: 'failed',
      }),
    );
  });
  it('records the cause of an HttpException with an object body, not its class name', async () => {
    nodeClaimService.runWithLeaseHeartbeat.mockRejectedValue(
      new ConflictException({
        detail:
          'This post is held because the brand Policy check is unavailable.',
        title: 'Post held for review',
      }),
    );
    nodeClaimService.complete.mockResolvedValue(undefined);

    const result = await runner.executeNodeGraph(
      workflow,
      triggerEvent,
      'execution-1',
      {
        startedAt: new Date(),
        workflowLabel: 'Test workflow',
      },
    );

    expect(result.nodeResults.get('publish')?.error).toBe(
      'Post held for review: This post is held because the brand Policy check is unavailable.',
    );
    expect(result.error).toContain('Post held for review');
    expect(result.error).not.toContain('Conflict Exception');
  });

  it('ends the pass as failed, without running the node, when the run no longer admits funded work', async () => {
    nodeClaimService.tryClaim.mockRejectedValue(
      new WorkflowFundingAdmissionClosedException(),
    );
    const executed: string[] = [];
    engineAdapter.executeNode.mockImplementation(
      async (current: ExecutableNode) => {
        executed.push(current.id);
      },
    );

    const result = await runner.executeNodeGraph(
      workflow,
      triggerEvent,
      'execution-1',
      { startedAt: new Date(), workflowLabel: 'Publish' },
    );

    expect(result.status).toBe('failed');
    expect(result.error).toBe('Workflow funding admission is closed');
    expect(executed).toEqual([]);
  });

  it('still rejects when claiming a node fails for a reason a retry can clear', async () => {
    nodeClaimService.tryClaim.mockRejectedValue(new Error('connection lost'));

    await expect(
      runner.executeNodeGraph(workflow, triggerEvent, 'execution-1', {
        startedAt: new Date(),
        workflowLabel: 'Publish',
      }),
    ).rejects.toThrow('connection lost');
  });

  it('executes independent ready DAG branches concurrently up to maxConcurrency before running their join node', async () => {
    const parallelRunner = new WorkflowNodeGraphRunnerService(
      engineAdapter as never,
      new WorkflowExecutionGraphService(),
      progressService as never,
      nodeProgressTracker as never,
      reviewGateService as never,
      undefined,
      undefined,
      undefined,
    );

    const branchNodes = [
      'branch-1',
      'branch-2',
      'branch-3',
      'branch-4',
      'branch-5',
    ].map((id) =>
      createExecutableActionNode({
        actionId: 'publish',
        id,
        label: id,
      }),
    );
    const joinNode = createExecutableActionNode({
      actionId: 'publish',
      id: 'join',
      label: 'Join',
    });

    const dag: ExecutableWorkflow = {
      ...workflow,
      edges: branchNodes.map((b, index) => ({
        id: `e-${index}`,
        source: b.id,
        sourceHandle: 'out',
        target: joinNode.id,
        targetHandle: `in-${index}`,
      })),
      nodes: [...branchNodes, joinNode],
    };

    let inFlight = 0;
    let maxConcurrent = 0;
    const completedBeforeJoin = new Set<string>();
    let releaseBatch!: () => void;
    let fourStarted!: () => void;
    let startedCount = 0;
    const batchGate = new Promise<void>((resolve) => {
      releaseBatch = resolve;
    });
    const fourStartedPromise = new Promise<void>((resolve) => {
      fourStarted = resolve;
    });

    engineAdapter.executeNode.mockImplementation(
      async (current: ExecutableNode): Promise<NodeExecutionResult> => {
        if (current.id === 'join') {
          expect(completedBeforeJoin.size).toBe(5);
          return {
            creditsUsed: 0,
            nodeId: current.id,
            output: 'joined',
            retryCount: 0,
            startedAt: new Date(),
            status: 'completed',
          };
        }
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        startedCount += 1;
        if (startedCount === 4) {
          fourStarted();
        }
        if (startedCount <= 4) {
          await batchGate;
        }
        inFlight -= 1;
        completedBeforeJoin.add(current.id);
        return {
          creditsUsed: 0,
          nodeId: current.id,
          output: `out:${current.id}`,
          retryCount: 0,
          startedAt: new Date(),
          status: 'completed',
        };
      },
    );

    const runPromise = parallelRunner.executeNodeGraph(
      dag,
      triggerEvent,
      'execution-parallel',
      {
        startedAt: new Date(),
        workflowLabel: 'Parallel DAG',
      },
    );

    await fourStartedPromise;
    expect(maxConcurrent).toBe(4);
    releaseBatch();

    const result = await runPromise;
    expect(result.status).toBe('completed');
    expect(result.nodeResults.get('join')?.output).toBe('joined');
  });

  it('continues dispatching independent sibling branches when a provider-callback node suspends', async () => {
    const continuationService = {
      attachInitialOutput: vi.fn().mockResolvedValue({ kind: 'waiting' }),
    };
    const parallelRunner = new WorkflowNodeGraphRunnerService(
      engineAdapter as never,
      new WorkflowExecutionGraphService(),
      progressService as never,
      nodeProgressTracker as never,
      reviewGateService as never,
      undefined,
      undefined,
      continuationService as never,
    );

    const asyncBranch = createExecutableActionNode({
      actionId: 'imageGen',
      id: 'async-branch',
      label: 'Async Branch',
    });
    const dependentChild = createExecutableActionNode({
      actionId: 'publish',
      id: 'dependent-child',
      label: 'Dependent Child',
    });
    const siblingBranch = createExecutableActionNode({
      actionId: 'publish',
      id: 'sibling-branch',
      label: 'Sibling Branch',
    });

    const dag: ExecutableWorkflow = {
      ...workflow,
      edges: [
        {
          id: 'e-dep',
          source: asyncBranch.id,
          sourceHandle: 'out',
          target: dependentChild.id,
          targetHandle: 'in',
        },
      ],
      nodes: [asyncBranch, dependentChild, siblingBranch],
    };

    const executed: string[] = [];
    engineAdapter.executeNode.mockImplementation(
      async (current: ExecutableNode): Promise<NodeExecutionResult> => {
        executed.push(current.id);
        if (current.id === 'async-branch') {
          return {
            creditsUsed: 0,
            nodeId: current.id,
            output: {
              id: 'ing-async-1',
              model: 'flux',
              provider: 'replicate',
              status: 'PROCESSING',
            },
            retryCount: 0,
            startedAt: new Date(),
            status: 'running',
          };
        }
        return {
          creditsUsed: 0,
          nodeId: current.id,
          output: `done:${current.id}`,
          retryCount: 0,
          startedAt: new Date(),
          status: 'completed',
        };
      },
    );

    const result = await parallelRunner.executeNodeGraph(
      dag,
      triggerEvent,
      'execution-suspend',
      {
        startedAt: new Date(),
        workflowLabel: 'Suspend + Sibling DAG',
      },
    );

    expect(result.status).toBe('running');
    expect(executed).toContain('async-branch');
    expect(executed).toContain('sibling-branch');
    expect(executed).not.toContain('dependent-child');
    expect(result.nodeResults.get('sibling-branch')?.status).toBe('completed');
    expect(result.nodeResults.get('dependent-child')).toBeUndefined();
  });

  it('keeps the real error when a provider-callback node fails before it can suspend', async () => {
    const continuationService = {
      attachInitialOutput: vi.fn(),
    };
    const failingRunner = new WorkflowNodeGraphRunnerService(
      engineAdapter as never,
      new WorkflowExecutionGraphService(),
      progressService as never,
      nodeProgressTracker as never,
      reviewGateService as never,
      undefined,
      undefined,
      continuationService as never,
    );
    const asyncNode = createExecutableActionNode({
      actionId: 'imageGen',
      id: 'failing-async',
      label: 'Failing Async',
    });
    engineAdapter.executeNode.mockResolvedValue({
      completedAt: new Date(),
      creditsUsed: 0,
      error: 'Reference image not found',
      nodeId: asyncNode.id,
      retryCount: 0,
      startedAt: new Date(),
      status: 'failed',
    });

    const result = await failingRunner.executeNodeGraph(
      { ...workflow, edges: [], nodes: [asyncNode] },
      triggerEvent,
      'execution-fail-before-suspend',
      { startedAt: new Date(), workflowLabel: 'Fail Before Suspend' },
    );

    expect(result.status).toBe('failed');
    expect(result.nodeResults.get('failing-async')?.error).toBe(
      'Reference image not found',
    );
    expect(result.error ?? '').not.toContain('without suspending');
    expect(continuationService.attachInitialOutput).not.toHaveBeenCalled();
  });

  it('clears suspendedNodes and returns failed when persisting a suspended node result rejects', async () => {
    const continuationService = {
      attachInitialOutput: vi.fn().mockResolvedValue({ kind: 'waiting' }),
    };
    progressService.trackNodeResult.mockRejectedValueOnce(
      new Error('trackNodeResult write failed'),
    );
    const singleRunner = new WorkflowNodeGraphRunnerService(
      engineAdapter as never,
      new WorkflowExecutionGraphService(),
      progressService as never,
      nodeProgressTracker as never,
      reviewGateService as never,
      undefined,
      undefined,
      continuationService as never,
    );

    const asyncNode = createExecutableActionNode({
      actionId: 'imageGen',
      id: 'async-only',
      label: 'Async Only',
    });
    const dag: ExecutableWorkflow = {
      ...workflow,
      edges: [],
      nodes: [asyncNode],
    };

    engineAdapter.executeNode.mockResolvedValueOnce({
      creditsUsed: 5,
      nodeId: 'async-only',
      output: {
        id: 'ing-async-err',
        model: 'flux',
        provider: 'replicate',
        status: 'PROCESSING',
      },
      retryCount: 0,
      startedAt: new Date(),
      status: 'running',
    });

    const result = await singleRunner.executeNodeGraph(
      dag,
      triggerEvent,
      'execution-suspend-write-fail',
      {
        startedAt: new Date(),
        workflowLabel: 'Suspend Write Fail',
      },
    );

    expect(result.status).toBe('failed');
    expect(result.nodeResults.get('async-only')?.status).toBe('failed');
    expect(result.nodeResults.get('async-only')?.error).toContain(
      'trackNodeResult write failed',
    );
  });

  it('defers a live concurrent sibling durable claim as running during callback resume instead of failing the graph', async () => {
    const continuationService = {
      ownsSuspendedNode: vi.fn().mockResolvedValue(false),
    };
    const executionsService = {
      findOne: vi.fn().mockResolvedValue({
        nodeResults: [
          {
            creditsUsed: 0,
            nodeId: 'async-branch',
            output: { url: 'https://cdn.test/img.png' },
            status: 'completed',
          },
        ],
      }),
    };
    const resumeClaimService = {
      complete: vi.fn().mockResolvedValue(undefined),
      runWithLeaseHeartbeat: vi.fn(async (_lease, op) =>
        op(new AbortController().signal),
      ),
      tryClaim: vi.fn().mockImplementation(async ({ nodeId }) => {
        if (nodeId === 'sync-sibling') {
          return { action: 'skip', status: 'running' };
        }
        return {
          action: 'claimed',
          lease: {
            executionId: 'exec-resume-busy',
            leaseOwnerId: `owner-${nodeId}`,
            nodeId,
            organizationId: 'org-1',
          },
        };
      }),
    };

    const resumeRunner = new WorkflowNodeGraphRunnerService(
      engineAdapter as never,
      new WorkflowExecutionGraphService(),
      progressService as never,
      nodeProgressTracker as never,
      reviewGateService as never,
      executionsService as never,
      resumeClaimService as never,
      continuationService as never,
    );

    const asyncBranch = createExecutableActionNode({
      actionId: 'imageGen',
      id: 'async-branch',
      label: 'Async Branch',
    });
    const afterAsync = createExecutableActionNode({
      actionId: 'publish',
      id: 'after-async',
      label: 'After Async',
    });
    const syncSibling = createExecutableActionNode({
      actionId: 'publish',
      id: 'sync-sibling',
      label: 'Sync Sibling',
    });
    const join = createExecutableActionNode({
      actionId: 'publish',
      id: 'join',
      label: 'Join',
    });

    const dag: ExecutableWorkflow = {
      ...workflow,
      edges: [
        { id: 'e1', source: 'async-branch', target: 'after-async' },
        { id: 'e2', source: 'after-async', target: 'join' },
        { id: 'e3', source: 'sync-sibling', target: 'join' },
      ],
      nodes: [asyncBranch, afterAsync, syncSibling, join],
    };

    const executed: string[] = [];
    engineAdapter.executeNode.mockImplementation(
      async (current: ExecutableNode): Promise<NodeExecutionResult> => {
        executed.push(current.id);
        return {
          creditsUsed: 0,
          nodeId: current.id,
          output: `done:${current.id}`,
          retryCount: 0,
          startedAt: new Date(),
          status: 'completed',
        };
      },
    );

    const result = await resumeRunner.executeNodeGraph(
      dag,
      triggerEvent,
      'exec-resume-busy',
      {
        startedAt: new Date(),
        workflowLabel: 'Resume With Live Sibling',
      },
    );

    expect(result.status).toBe('running');
    expect(result.error).toBeUndefined();
    expect(executed).toEqual(['after-async']);
    expect(result.nodeResults.get('after-async')?.status).toBe('completed');
    expect(result.nodeResults.get('join')).toBeUndefined();
  });

  it('still fails when a provider-callback node has a running durable claim without an active continuation', async () => {
    const continuationService = {
      ownsSuspendedNode: vi.fn().mockResolvedValue(false),
    };
    const orphanClaimService = {
      complete: vi.fn(),
      runWithLeaseHeartbeat: vi.fn(),
      tryClaim: vi
        .fn()
        .mockResolvedValue({ action: 'skip', status: 'running' }),
    };
    const orphanRunner = new WorkflowNodeGraphRunnerService(
      engineAdapter as never,
      new WorkflowExecutionGraphService(),
      progressService as never,
      nodeProgressTracker as never,
      reviewGateService as never,
      undefined,
      orphanClaimService as never,
      continuationService as never,
    );

    const orphanAsync = createExecutableActionNode({
      actionId: 'imageGen',
      id: 'orphan-async',
      label: 'Orphan Async',
    });
    const dag: ExecutableWorkflow = {
      ...workflow,
      edges: [],
      nodes: [orphanAsync],
    };

    const result = await orphanRunner.executeNodeGraph(
      dag,
      triggerEvent,
      'exec-orphan-async',
      {
        startedAt: new Date(),
        workflowLabel: 'Orphan Async',
      },
    );

    expect(result.status).toBe('failed');
    expect(result.error).toContain('durable claim busy');
  });

  it.each(['sync-finishes-first', 'callback-branch-finishes-first'] as const)(
    'never strands a fork-join when a deferred non-provider-callback sibling finishes concurrently (%s)',
    async (order) => {
      const durableClaims = new Map<
        string,
        {
          error?: string;
          output?: unknown;
          status: 'completed' | 'failed' | 'running';
        }
      >();
      const persistedResults = new Map<
        string,
        {
          creditsUsed: number;
          nodeId: string;
          output?: unknown;
          status: string;
        }
      >();

      const sharedClaimService = {
        complete: vi
          .fn()
          .mockImplementation(async ({ nodeId, output, status, error }) => {
            durableClaims.set(nodeId, { error, output, status });
          }),
        runWithLeaseHeartbeat: vi.fn(async (_lease, op) =>
          op(new AbortController().signal),
        ),
        tryClaim: vi.fn().mockImplementation(async ({ nodeId }) => {
          const existing = durableClaims.get(nodeId);
          if (existing) {
            return { action: 'skip', ...existing };
          }
          durableClaims.set(nodeId, { status: 'running' });
          return {
            action: 'claimed',
            lease: {
              executionId: `exec-fork-join-${order}`,
              leaseOwnerId: `owner-${nodeId}`,
              nodeId,
              organizationId: 'org-1',
            },
          };
        }),
      };

      const sharedExecutionsService = {
        findOne: vi.fn().mockImplementation(async () => ({
          nodeResults: [...persistedResults.values()],
        })),
      };

      const sharedProgressTracker = {
        injectTriggerNode: vi.fn().mockResolvedValue(undefined),
        trackNodeCompleted: vi
          .fn()
          .mockImplementation(async ({ nodeId, nodeResult }) => {
            persistedResults.set(nodeId, {
              creditsUsed: nodeResult.creditsUsed ?? 0,
              nodeId,
              output: nodeResult.output,
              status: 'completed',
            });
          }),
        trackNodeFailed: vi.fn().mockResolvedValue(undefined),
        trackNodeStarted: vi.fn().mockResolvedValue(undefined),
      };

      const continuationService = {
        attachInitialOutput: vi.fn().mockResolvedValue({ kind: 'waiting' }),
        ownsSuspendedNode: vi.fn().mockResolvedValue(true),
      };

      const forkJoinRunner = new WorkflowNodeGraphRunnerService(
        engineAdapter as never,
        new WorkflowExecutionGraphService(),
        progressService as never,
        sharedProgressTracker as never,
        reviewGateService as never,
        sharedExecutionsService as never,
        sharedClaimService as never,
        continuationService as never,
      );

      const asyncBranch = createExecutableActionNode({
        actionId: 'imageGen',
        id: 'async-branch',
        label: 'Async Branch',
      });
      const afterAsync = createExecutableActionNode({
        actionId: 'publish',
        id: 'after-async',
        label: 'After Async',
      });
      const syncSibling = createExecutableActionNode({
        actionId: 'publish',
        id: 'sync-sibling',
        label: 'Sync Sibling',
      });
      const join = createExecutableActionNode({
        actionId: 'publish',
        id: 'join',
        label: 'Join',
      });

      const dag: ExecutableWorkflow = {
        ...workflow,
        edges: [
          { id: 'e1', source: 'async-branch', target: 'after-async' },
          {
            id: 'e2',
            source: 'after-async',
            target: 'join',
            targetHandle: 'left',
          },
          {
            id: 'e3',
            source: 'sync-sibling',
            target: 'join',
            targetHandle: 'right',
          },
        ],
        nodes: [asyncBranch, afterAsync, syncSibling, join],
      };

      let releaseSyncSibling!: () => void;
      let syncSiblingStarted!: () => void;
      let releaseAfterAsync!: () => void;
      let afterAsyncStarted!: () => void;
      const syncSiblingGate = new Promise<void>((r) => {
        releaseSyncSibling = r;
      });
      const syncSiblingStartedPromise = new Promise<void>((r) => {
        syncSiblingStarted = r;
      });
      const afterAsyncGate = new Promise<void>((r) => {
        releaseAfterAsync = r;
      });
      const afterAsyncStartedPromise = new Promise<void>((r) => {
        afterAsyncStarted = r;
      });

      const joinInputs: Array<{ left: unknown; right: unknown }> = [];
      engineAdapter.executeNode.mockImplementation(
        async (
          current: ExecutableNode,
          inputs: Map<string, unknown>,
        ): Promise<NodeExecutionResult> => {
          if (current.id === 'async-branch') {
            return {
              creditsUsed: 0,
              nodeId: current.id,
              output: {
                id: 'ing-async-fj',
                model: 'flux',
                provider: 'replicate',
                status: 'PROCESSING',
              },
              retryCount: 0,
              startedAt: new Date(),
              status: 'running',
            };
          }
          if (current.id === 'sync-sibling') {
            syncSiblingStarted();
            await syncSiblingGate;
            return {
              creditsUsed: 0,
              nodeId: current.id,
              output: 'sync-done',
              retryCount: 0,
              startedAt: new Date(),
              status: 'completed',
            };
          }
          if (current.id === 'after-async') {
            afterAsyncStarted();
            await afterAsyncGate;
            return {
              creditsUsed: 0,
              nodeId: current.id,
              output: 'after-async-done',
              retryCount: 0,
              startedAt: new Date(),
              status: 'completed',
            };
          }
          joinInputs.push({
            left: inputs.get('left'),
            right: inputs.get('right'),
          });
          return {
            creditsUsed: 0,
            nodeId: current.id,
            output: 'joined',
            retryCount: 0,
            startedAt: new Date(),
            status: 'completed',
          };
        },
      );

      const executionId = `exec-fork-join-${order}`;
      const pass1Promise = forkJoinRunner.executeNodeGraph(
        dag,
        triggerEvent,
        executionId,
        { startedAt: new Date(), workflowLabel: 'Fork-Join Pass 1' },
      );

      await syncSiblingStartedPromise;
      // Wait for async-branch suspension to settle while sync-sibling is still running.
      for (let i = 0; i < 10; i += 1) {
        await Promise.resolve();
      }

      // Provider callback settles async-branch and launches Pass 2 concurrently.
      durableClaims.set('async-branch', {
        output: { url: 'https://cdn.test/img.png' },
        status: 'completed',
      });
      persistedResults.set('async-branch', {
        creditsUsed: 0,
        nodeId: 'async-branch',
        output: { url: 'https://cdn.test/img.png' },
        status: 'completed',
      });

      const pass2Promise = forkJoinRunner.executeNodeGraph(
        dag,
        triggerEvent,
        executionId,
        { startedAt: new Date(), workflowLabel: 'Fork-Join Pass 2' },
      );

      await afterAsyncStartedPromise;
      if (order === 'sync-finishes-first') {
        releaseSyncSibling();
        for (let i = 0; i < 20; i += 1) {
          await Promise.resolve();
        }
        releaseAfterAsync();
      } else {
        releaseAfterAsync();
        for (let i = 0; i < 20; i += 1) {
          await Promise.resolve();
        }
        releaseSyncSibling();
      }

      const [pass1, pass2] = await Promise.all([pass1Promise, pass2Promise]);

      expect([pass1.status, pass2.status]).toContain('completed');
      expect(joinInputs).toEqual([
        { left: 'after-async-done', right: 'sync-done' },
      ]);
    },
  );
});

describe('WorkflowNodeGraphRunnerService — re-entering a parked run (#14153)', () => {
  const engineAdapter = { executeNode: vi.fn(), executeWorkflow: vi.fn() };
  const progressService = {
    emitEvent: vi.fn(),
    trackNodeResult: vi.fn(),
    updateExecutionEta: vi.fn(),
  };
  const nodeProgressTracker = {
    injectTriggerNode: vi.fn(),
    trackNodeCompleted: vi.fn(),
    trackNodeFailed: vi.fn(),
    trackNodeStarted: vi.fn(),
  };
  const reviewGateService = { pauseForReviewGate: vi.fn() };
  const executionsService = { findOne: vi.fn() };
  const triggerEvent: TriggerEvent = {
    data: {},
    organizationId: 'org-1',
    platform: 'internal',
    type: 'manual',
    userId: 'user-1',
  };
  const publish = createExecutableActionNode({
    actionId: 'publish',
    id: 'publish',
    label: 'Publish',
  });
  const barrier = (type: 'delay' | 'reviewGate'): ExecutableWorkflow => ({
    edges: [{ id: 'barrier-publish', source: 'barrier', target: 'publish' }],
    emitSharedEvents: false,
    id: 'workflow-1',
    lockedNodeIds: [],
    nodes: [
      { config: {}, id: 'barrier', inputs: [], label: 'Barrier', type },
      publish,
    ],
    organizationId: 'org-1',
    userId: 'user-1',
    versionId: 'version-1',
  });
  const pausedDelay = (resumeAt: string) => ({
    metadata: {},
    nodeResults: [
      {
        nodeId: 'barrier',
        output: { delayMs: 3_600_000, paused: true, resumeAt },
        status: 'completed',
      },
    ],
  });
  const resumes: Array<{
    data: DelayResumeJobData;
    delayMs: number;
    queueName?: string;
  }> = [];
  const queue = {
    queueDelayedResume: async (
      data: DelayResumeJobData,
      delayMs: number,
      queueName?: string,
    ) => {
      resumes.push({ data, delayMs, queueName });
      return 'resume-job';
    },
  };
  const run = (
    graph: ExecutableWorkflow,
    nodeOutputCache?: Record<string, unknown>,
    nodeClaimService?: unknown,
  ) =>
    new WorkflowNodeGraphRunnerService(
      engineAdapter as never,
      new WorkflowExecutionGraphService(),
      progressService as never,
      nodeProgressTracker as never,
      reviewGateService as never,
      executionsService as never,
      nodeClaimService as never,
      undefined,
      undefined,
      new WorkflowDelayResumeService(queue, createMockLogger()),
    ).executeNodeGraph(graph, triggerEvent, 'execution-1', {
      nodeOutputCache,
      startedAt: new Date(),
      workflowLabel: 'Parked run',
    });

  beforeEach(() => {
    resumes.length = 0;
    vi.clearAllMocks();
    engineAdapter.executeNode.mockImplementation(
      async (current: ExecutableNode): Promise<NodeExecutionResult> => ({
        creditsUsed: 0,
        nodeId: current.id,
        output: 'published',
        retryCount: 0,
        startedAt: new Date(),
        status: 'completed',
      }),
    );
    reviewGateService.pauseForReviewGate.mockResolvedValue(null);
  });

  it('stays parked on an unexpired delay and queues what is left of it', async () => {
    const resumeAt = new Date(Date.now() + 600_000).toISOString();
    executionsService.findOne.mockResolvedValue(pausedDelay(resumeAt));

    const result = await run(barrier('delay'));

    expect(engineAdapter.executeNode).not.toHaveBeenCalled();
    expect(result.status).toBe('running');
    expect(resumes).toHaveLength(1);
    expect(resumes[0]?.data).toMatchObject({
      delayNodeId: 'barrier',
      executionId: 'execution-1',
      nodeOutputCache: { barrier: { delayMs: 3_600_000, resumeAt } },
      organizationId: 'org-1',
      remainingNodeIds: ['publish'],
      workflowId: 'workflow-1',
    });
    expect(resumes[0]?.delayMs).toBeGreaterThan(590_000);
    expect(resumes[0]?.delayMs).toBeLessThanOrEqual(600_000);
  });

  it('waits after all when an earlier pass settled the delay but recorded no pause (#14345)', async () => {
    const resumeAt = new Date(Date.now() + 600_000).toISOString();
    executionsService.findOne.mockResolvedValue({
      metadata: {},
      nodeResults: [],
    });
    progressService.trackNodeResult.mockResolvedValue({ progress: 50 });

    const result = await run(barrier('delay'), undefined, {
      tryClaim: async () => ({
        action: 'skip',
        output: { delayMs: 3_600_000, resumeAt },
        status: 'completed',
      }),
    });

    expect(engineAdapter.executeNode).not.toHaveBeenCalled();
    expect(result.status).toBe('running');
    expect(resumes).toHaveLength(1);
    expect(resumes[0]?.delayMs).toBeLessThanOrEqual(600_000);
  });

  it('continues past a delay that has elapsed', async () => {
    executionsService.findOne.mockResolvedValue(
      pausedDelay(new Date(Date.now() - 1_000).toISOString()),
    );

    const result = await run(barrier('delay'));

    expect(result.status).toBe('completed');
    expect(result.nodeResults.get('publish')?.output).toBe('published');
  });

  it('continues past the delay when the resume job itself runs the graph', async () => {
    const resumeAt = new Date(Date.now() + 600_000).toISOString();
    executionsService.findOne.mockResolvedValue(pausedDelay(resumeAt));

    const result = await run(barrier('delay'), {
      barrier: { delayMs: 3_600_000, paused: true, resumeAt },
    });

    expect(result.nodeResults.get('publish')?.output).toBe('published');
  });

  it('leaves a pending review gate parked without pausing it again', async () => {
    executionsService.findOne.mockResolvedValue({
      metadata: {
        pendingApproval: {
          nodeId: 'barrier',
          requestedAt: '2026-01-02T00:00:00.000Z',
        },
      },
      nodeResults: [],
    });

    const result = await run(barrier('reviewGate'));

    expect(reviewGateService.pauseForReviewGate).not.toHaveBeenCalled();
    expect(engineAdapter.executeNode).not.toHaveBeenCalled();
    expect(result.status).toBe('running');
  });

  it('pauses again for a gate that was resolved and reopened', async () => {
    executionsService.findOne.mockResolvedValue({
      metadata: {
        lastApproval: {
          approvedAt: '2026-01-03T00:00:00.000Z',
          nodeId: 'barrier',
        },
        pendingApproval: {
          nodeId: 'barrier',
          requestedAt: '2026-01-02T00:00:00.000Z',
        },
      },
      nodeResults: [],
    });
    reviewGateService.pauseForReviewGate.mockResolvedValue({
      nodeResults: new Map(),
      runId: 'execution-1',
      startedAt: new Date(),
      status: 'running',
      totalCreditsUsed: 0,
      workflowId: 'workflow-1',
    });

    await run(barrier('reviewGate'));

    expect(reviewGateService.pauseForReviewGate).toHaveBeenCalledTimes(1);
  });

  describe('a step that stops to wait (#14337)', () => {
    const agentRun = createExecutableActionNode({
      actionId: 'agentEventRun',
      id: 'agent-run',
      label: 'Run agent',
    });
    const waitingOutput = {
      message: 'Waiting for credits',
      reason: 'waiting_for_credits',
      started: false,
    };
    const answer = (output: unknown) => async (current: ExecutableNode) => ({
      creditsUsed: 0,
      nodeId: current.id,
      output: current.id === agentRun.id ? output : 'published',
      retryCount: 0,
      startedAt: new Date(),
      status: 'completed' as const,
    });

    it('leaves the step and the run open, and runs nothing after it', async () => {
      engineAdapter.executeNode.mockImplementation(answer(waitingOutput));
      executionsService.findOne.mockResolvedValue({
        metadata: {},
        nodeResults: [],
      });
      const graph = barrier('delay');

      const result = await run({
        ...graph,
        edges: [{ id: 'run-publish', source: agentRun.id, target: publish.id }],
        nodes: [agentRun, publish],
      });

      expect(result.status).toBe('running');
      expect(result.nodeResults.get(publish.id)).toBeUndefined();
      expect(progressService.trackNodeResult).toHaveBeenCalledWith(
        'execution-1',
        agentRun.id,
        'agentEventRun',
        expect.objectContaining({ output: waitingOutput, status: 'RUNNING' }),
        { currentPhase: 'Waiting for agent credits' },
      );
    });

    it('runs the woken step even while a delay elsewhere parks the run', async () => {
      engineAdapter.executeNode.mockImplementation(
        answer({ reason: null, started: true }),
      );
      executionsService.findOne.mockResolvedValue(
        pausedDelay(new Date(Date.now() + 600_000).toISOString()),
      );
      const graph = barrier('delay');

      const result = await new WorkflowNodeGraphRunnerService(
        engineAdapter as never,
        new WorkflowExecutionGraphService(),
        progressService as never,
        nodeProgressTracker as never,
        reviewGateService as never,
        executionsService as never,
        undefined,
        undefined,
        undefined,
        new WorkflowDelayResumeService(queue, createMockLogger()),
      ).executeNodeGraph(
        { ...graph, nodes: [...graph.nodes, agentRun] },
        triggerEvent,
        'execution-1',
        {
          startedAt: new Date(),
          wokenNodeId: agentRun.id,
          workflowLabel: 'Parked run',
        },
      );

      expect(
        engineAdapter.executeNode.mock.calls.map(([node]) => node.id),
      ).toEqual([agentRun.id]);
      expect(result.status).toBe('running');
    });
  });
});
