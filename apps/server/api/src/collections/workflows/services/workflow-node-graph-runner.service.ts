import { WorkflowGenerationBillingService } from '@api/collections/credits/services/workflow-generation-billing.service';
import { runWithWorkflowAccounting } from '@api/collections/workflow-executions/services/workflow-accounting.context';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { runWithWorkflowGenerationDispatch } from '@api/collections/workflow-executions/services/workflow-generation-dispatch.context';
import { WorkflowEngineAdapterService } from '@api/collections/workflows/services/workflow-engine-adapter.service';
import { WorkflowExecutionGraphService } from '@api/collections/workflows/services/workflow-execution-graph.service';
import { WorkflowExecutionProgressService } from '@api/collections/workflows/services/workflow-execution-progress.service';
import { MAX_EXECUTION_NODES } from '@api/collections/workflows/services/workflow-executor.constants';
import type {
  DelayResumeJobData,
  TriggerEvent,
} from '@api/collections/workflows/services/workflow-executor.types';
import {
  type WorkflowNodeClaimLease,
  WorkflowNodeClaimLeaseLostError,
  WorkflowNodeClaimService,
} from '@api/collections/workflows/services/workflow-node-claim.service';
import { WorkflowNodeContinuationService } from '@api/collections/workflows/services/workflow-node-continuation.service';
import { WorkflowNodeGraphRuntimeService } from '@api/collections/workflows/services/workflow-node-graph-runtime.service';
import { WorkflowNodeProgressTrackerService } from '@api/collections/workflows/services/workflow-node-progress-tracker.service';
import { WorkflowReviewGateService } from '@api/collections/workflows/services/workflow-review-gate.service';
import {
  buildRunningGraphResult,
  finalizeGraphRunResult,
  rehydrateSuspendedGraphNodes,
  resolveFailedGraphNode,
} from '@api/collections/workflows/utils/workflow-graph-run-result.util';
import { prepopulateInitialWorkflowLockedNodes } from '@api/collections/workflows/utils/workflow-initial-node-state.util';
import {
  type GraphSchedulerStep,
  scheduleGraphNodes,
} from '@api/collections/workflows/utils/workflow-node-graph-scheduler.util';
import {
  claimNodeOnce,
  completeNodeClaim,
  type NodeClaimRecord,
} from '@api/collections/workflows/utils/workflow-node-idempotency.util';
import {
  reopenRetryableFailedNodes,
  restorePersistedGraphBranches,
} from '@api/collections/workflows/utils/workflow-node-retry-eligibility.util';
import { WorkflowFundingAdmissionClosedException } from '@api/exceptions/business-logic.exception';
import { workflowGenerationOperationId } from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import { readHttpExceptionDetail } from '@api/helpers/utils/error-response/http-exception-detail.util';
import { getActionDefinition } from '@genfeedai/actions';
import {
  WORKFLOW_NODE_RESULT_SKIPPED,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import type {
  ExecutableNode,
  ExecutableWorkflow,
  ExecutionRunResult,
  NodeExecutionResult,
} from '@genfeedai/workflows/engine';
import {
  createSkippedNodeResult,
  getExecutableNodeOperationId,
  planPartialExecution,
} from '@genfeedai/workflows/engine';
import { Traced } from '@libs/tracing/traced';

type GraphRunOptions = {
  skippedVariationNodes?: ExecutableNode[];
  baselineEstimatedDurationMs?: number;
  nodeOutputCache?: Record<string, unknown>;
  respectLocks?: boolean;
  selectedNodeIds?: string[];
  startedAt: Date;
  workflowLabel: string;
};

type GraphExecutionState = {
  completedNodes: Set<string>;
  deferredNodes: Set<string>;
  executionError?: string;
  executionId: string;
  executionOrder: string[];
  executionStatus: 'completed' | 'failed';
  nodeCache: Map<string, unknown>;
  nodeResults: Map<string, NodeExecutionResult>;
  options: GraphRunOptions;
  ownedClaimKeys: Set<string>;
  roundProgress: number;
  skippedNodes: Set<string>;
  startedAt: Date;
  suspendedNodes: Set<string>;
  totalCreditsUsed: number;
  triggerEvent: TriggerEvent;
  workflow: ExecutableWorkflow;
};

type GraphNodeStep = GraphSchedulerStep<ExecutionRunResult>;

const MAX_PARALLEL_GRAPH_NODES = 4;

type ClaimedGraphNode = {
  claim: ReturnType<typeof claimNodeOnce>;
  durableLease?: WorkflowNodeClaimLease;
};

export class WorkflowNodeGraphRunnerService {
  private readonly runtimeService: WorkflowNodeGraphRuntimeService;
  /**
   * Process-local claim map for nodes currently executing in this process.
   * Claims are released when the graph pass settles; durable node claims and
   * persisted node results own retry/resume idempotency across graph passes.
   */
  private readonly nodeClaims = new Map<string, NodeClaimRecord>();

  constructor(
    private readonly engineAdapter: WorkflowEngineAdapterService,
    private readonly graphService: WorkflowExecutionGraphService,
    private readonly progressService: WorkflowExecutionProgressService,
    private readonly nodeProgressTracker: WorkflowNodeProgressTrackerService,
    private readonly reviewGateService: WorkflowReviewGateService,
    private readonly executionsService?: WorkflowExecutionsService,
    private readonly nodeClaimService?: WorkflowNodeClaimService,
    private readonly nodeContinuationService?: WorkflowNodeContinuationService,
    private readonly generationBilling?: WorkflowGenerationBillingService,
  ) {
    this.runtimeService = new WorkflowNodeGraphRuntimeService(
      this.engineAdapter,
      this.graphService,
      this.progressService,
      this.executionsService,
    );
  }

  @Traced()
  async executeNodeGraph(
    workflow: ExecutableWorkflow,
    triggerEvent: TriggerEvent,
    executionId: string,
    options: GraphRunOptions,
  ): Promise<ExecutionRunResult> {
    const ownedClaimKeys = new Set<string>();
    try {
      return await this.executeNodeGraphInternal(
        workflow,
        triggerEvent,
        executionId,
        options,
        ownedClaimKeys,
      );
    } finally {
      this.releaseOwnedClaims(ownedClaimKeys);
    }
  }

  @Traced()
  private async executeNodeGraphInternal(
    workflow: ExecutableWorkflow,
    triggerEvent: TriggerEvent,
    executionId: string,
    options: GraphRunOptions,
    ownedClaimKeys: Set<string>,
  ): Promise<ExecutionRunResult> {
    const initialized = await this.initializeGraphExecution({
      executionId,
      options,
      ownedClaimKeys,
      triggerEvent,
      workflow,
    });
    if (initialized.kind === 'return') {
      return initialized.result;
    }
    const state = initialized.state;
    const parked = await this.findParkedRunResult(state);
    if (parked) {
      return parked;
    }
    const pending = [...state.executionOrder];
    let earlyReturnResult: ExecutionRunResult | undefined;
    for (;;) {
      state.roundProgress = 0;
      const round = await scheduleGraphNodes<ExecutionRunResult>({
        areDependenciesReady: (nodeId) =>
          this.areNodeDependenciesReady(state, nodeId),
        execute: (nodeId) => this.executeGraphNode(state, nodeId),
        isBarrier: (nodeId) => {
          const type = state.workflow.nodes.find(
            (candidate) => candidate.id === nodeId,
          )?.type;
          return type === 'reviewGate' || type === 'delay';
        },
        isSettled: (nodeId) =>
          state.completedNodes.has(nodeId) ||
          state.skippedNodes.has(nodeId) ||
          state.suspendedNodes.has(nodeId),
        maxParallel: MAX_PARALLEL_GRAPH_NODES,
        pending,
      });
      earlyReturnResult = round.earlyReturnResult;
      if (
        earlyReturnResult ||
        state.executionStatus === 'failed' ||
        state.suspendedNodes.size === 0 ||
        state.roundProgress === 0
      ) {
        break;
      }
      const { creditsDelta, madeProgress } = await rehydrateSuspendedGraphNodes(
        {
          completedNodes: state.completedNodes,
          deferredNodes: state.deferredNodes,
          hydrate: () =>
            this.runtimeService.hydrateCompletedNodesFromExecution(
              executionId,
              state.nodeCache,
              state.nodeResults,
              state.completedNodes,
            ),
          nodeResults: state.nodeResults,
          pending,
          restoreBranches: () =>
            restorePersistedGraphBranches(this.graphService, state),
          suspendedNodes: state.suspendedNodes,
        },
      );
      state.totalCreditsUsed += creditsDelta;
      if (!madeProgress) {
        break;
      }
    }

    if (earlyReturnResult) {
      return earlyReturnResult;
    }
    if (state.executionStatus === 'failed') {
      return finalizeGraphRunResult(state);
    }
    if (state.suspendedNodes.size > 0) {
      return buildRunningGraphResult(state);
    }
    const blockedNodeId = pending.find(
      (nodeId) =>
        !state.completedNodes.has(nodeId) && !state.skippedNodes.has(nodeId),
    );
    if (blockedNodeId) {
      this.failGraphPass(
        state,
        `Dependencies not satisfied for node ${blockedNodeId}`,
      );
    }
    return finalizeGraphRunResult(state);
  }

  @Traced()
  private async initializeGraphExecution(input: {
    executionId: string;
    options: GraphRunOptions;
    ownedClaimKeys: Set<string>;
    triggerEvent: TriggerEvent;
    workflow: ExecutableWorkflow;
  }): Promise<
    | { kind: 'ready'; state: GraphExecutionState }
    | { kind: 'return'; result: ExecutionRunResult }
  > {
    const { executionId, options, ownedClaimKeys, triggerEvent, workflow } =
      input;
    const skippedNodes = options.skippedVariationNodes ?? [];
    const state: GraphExecutionState = {
      completedNodes: new Set<string>(),
      deferredNodes: new Set<string>(),
      executionId,
      executionOrder: this.graphService.topologicalSort(
        workflow.nodes,
        workflow.edges,
      ),
      executionStatus: 'completed',
      nodeCache: new Map<string, unknown>(),
      nodeResults: new Map<string, NodeExecutionResult>(),
      options,
      ownedClaimKeys,
      roundProgress: 0,
      skippedNodes: new Set(skippedNodes.map((node) => node.id)),
      startedAt: options.startedAt,
      suspendedNodes: new Set<string>(),
      totalCreditsUsed: 0,
      triggerEvent,
      workflow,
    };
    for (const [nodeId, output] of Object.entries(
      options.nodeOutputCache ?? {},
    )) {
      state.completedNodes.add(nodeId);
      state.nodeCache.set(nodeId, output);
      state.nodeResults.set(nodeId, {
        completedAt: state.startedAt,
        creditsUsed: 0,
        nodeId,
        output,
        retryCount: 0,
        startedAt: state.startedAt,
        status: 'completed',
      });
    }
    state.totalCreditsUsed +=
      await this.runtimeService.hydrateCompletedNodesFromExecution(
        executionId,
        state.nodeCache,
        state.nodeResults,
        state.completedNodes,
      );
    await this.recordSkippedVariations(skippedNodes, state);
    await reopenRetryableFailedNodes({
      completedNodes: state.completedNodes,
      edges: state.workflow.edges,
      executionId,
      nodeContinuationService: this.nodeContinuationService,
      nodeResults: state.nodeResults,
      nodes: state.workflow.nodes,
      organizationId: state.workflow.organizationId,
    });
    restorePersistedGraphBranches(this.graphService, state);
    await this.nodeProgressTracker.injectTriggerNode({
      completedNodes: state.completedNodes,
      executionId,
      nodeCache: state.nodeCache,
      nodeResults: state.nodeResults,
      options,
      skippedNodes: state.skippedNodes,
      startedAt: state.startedAt,
      triggerEvent,
      workflow,
    });
    prepopulateInitialWorkflowLockedNodes(
      workflow,
      state.nodeCache,
      state.completedNodes,
      {
        respectLocks: options.respectLocks,
        selectedNodeIds: options.selectedNodeIds,
      },
    );
    if (options.selectedNodeIds && options.selectedNodeIds.length > 0) {
      const partialPlan = planPartialExecution(
        options.selectedNodeIds,
        workflow.nodes,
        workflow.edges,
        state.nodeCache,
      );
      if (!partialPlan.isValid) {
        return {
          kind: 'return',
          result: {
            completedAt: new Date(),
            error: partialPlan.errors.join('; '),
            nodeResults: state.nodeResults,
            runId: executionId,
            startedAt: state.startedAt,
            status: 'failed',
            totalCreditsUsed: state.totalCreditsUsed,
            workflowId: workflow.id,
          },
        };
      }
      state.executionOrder = partialPlan.executionOrder;
    }
    return { kind: 'ready', state };
  }

  /**
   * Re-entering a run that is still parked on a delay or a review gate (queue
   * redelivery, provider callback) must leave it parked: hydration reads a
   * paused delay as completed, and pausing a gate again would notify its
   * reviewers a second time.
   */
  @Traced()
  private async findParkedRunResult(
    state: GraphExecutionState,
  ): Promise<
    (ExecutionRunResult & { _delayJobData?: DelayResumeJobData }) | null
  > {
    for (const node of state.workflow.nodes) {
      if (node.type === 'delay') {
        const delayJobData = this.buildPendingDelayJobData(state, node.id);
        if (delayJobData) {
          return {
            ...buildRunningGraphResult(state),
            _delayJobData: delayJobData,
          };
        }
      }
      if (
        node.type === 'reviewGate' &&
        !state.nodeResults.has(node.id) &&
        !state.skippedNodes.has(node.id) &&
        (await this.isAwaitingApproval(state, node.id))
      ) {
        return buildRunningGraphResult(state);
      }
    }
    return null;
  }

  private buildPendingDelayJobData(
    state: GraphExecutionState,
    nodeId: string,
  ): DelayResumeJobData | null {
    // The resume job passes the delay's own output back in; that run is the one
    // meant to go past it.
    if (state.options.nodeOutputCache?.[nodeId] !== undefined) return null;
    const output = state.nodeResults.get(nodeId)?.output as
      | { paused?: unknown; resumeAt?: unknown }
      | undefined;
    if (output?.paused !== true || typeof output.resumeAt !== 'string') {
      return null;
    }
    const remainingMs = Date.parse(output.resumeAt) - Date.now();
    if (!(remainingMs > 0)) return null;
    return {
      delayNodeId: nodeId,
      executionId: state.executionId,
      nodeOutputCache: {
        ...Object.fromEntries(
          [...state.nodeCache].filter(
            ([id]) => state.nodeResults.get(id)?.status !== 'failed',
          ),
        ),
        [nodeId]: { ...output, delayMs: remainingMs },
      },
      organizationId: state.workflow.organizationId,
      remainingNodeIds: state.executionOrder
        .slice(state.executionOrder.indexOf(nodeId) + 1)
        .filter(
          (id) => !state.completedNodes.has(id) && !state.skippedNodes.has(id),
        ),
      triggerEvent: state.triggerEvent,
      userId: state.workflow.userId,
      workflowId: state.workflow.id,
    };
  }

  private async isAwaitingApproval(
    state: GraphExecutionState,
    nodeId: string,
  ): Promise<boolean> {
    const execution = await this.executionsService?.findOne({
      id: state.executionId,
      isDeleted: false,
      organizationId: state.workflow.organizationId,
    });
    const metadata = execution?.metadata as
      | {
          lastApproval?: { approvedAt?: string; nodeId?: string };
          pendingApproval?: { nodeId?: string; requestedAt?: string };
        }
      | null
      | undefined;
    const pending = metadata?.pendingApproval;
    if (pending?.nodeId !== nodeId) return false;
    // A decision newer than the request means this gate was already resolved.
    const decision = metadata?.lastApproval;
    return !(
      decision?.nodeId === nodeId &&
      String(decision.approvedAt) >= String(pending.requestedAt)
    );
  }

  @Traced()
  private async recordSkippedVariations(
    skippedNodes: ExecutableNode[],
    state: GraphExecutionState,
  ): Promise<void> {
    for (const node of skippedNodes) {
      const result = createSkippedNodeResult(node.id, state.startedAt);
      state.nodeResults.set(node.id, result);
      await this.progressService.trackNodeResult(
        state.executionId,
        node.id,
        getExecutableNodeOperationId(node),
        {
          completedAt: result.completedAt,
          creditsUsed: result.creditsUsed,
          startedAt: result.startedAt,
          status: WORKFLOW_NODE_RESULT_SKIPPED,
        },
      );
    }
  }

  @Traced()
  private async executeGraphNode(
    state: GraphExecutionState,
    nodeId: string,
  ): Promise<GraphNodeStep> {
    if (state.completedNodes.has(nodeId) || state.skippedNodes.has(nodeId)) {
      return { kind: 'continue' };
    }
    const node = state.workflow.nodes.find(
      (candidate) => candidate.id === nodeId,
    );
    if (!node) {
      return this.failGraphPass(state, `Node ${nodeId} not found in workflow`);
    }
    if (
      !this.graphService.isNodeReachable(
        nodeId,
        state.workflow.edges,
        state.completedNodes,
        state.skippedNodes,
        state.nodeResults,
        node,
      )
    ) {
      state.skippedNodes.add(nodeId);
      return { kind: 'continue' };
    }
    if (!this.areNodeDependenciesReady(state, nodeId)) {
      return this.failGraphPass(
        state,
        `Dependencies not satisfied for node ${nodeId}`,
      );
    }
    if (
      state.completedNodes.size + state.skippedNodes.size >
      MAX_EXECUTION_NODES
    ) {
      return this.failGraphPass(state, 'Maximum execution node limit reached');
    }
    const inputs = this.graphService.gatherInputs(
      node,
      state.workflow.edges,
      state.nodeCache,
      state.nodeResults,
    );
    if (node.type === 'reviewGate') {
      const pausedResult = await this.reviewGateService.pauseForReviewGate({
        completedNodes: state.completedNodes,
        executionId: state.executionId,
        inputs,
        node,
        nodeResults: state.nodeResults,
        options: state.options,
        skippedNodes: state.skippedNodes,
        startedAt: state.startedAt,
        totalCreditsUsed: state.totalCreditsUsed,
        userId: state.triggerEvent.userId,
        workflow: state.workflow,
      });
      if (pausedResult) return { kind: 'return', result: pausedResult };
    }
    const claimed = await this.claimGraphNode(state, node);
    if ('kind' in claimed) return claimed;
    await this.nodeProgressTracker.trackNodeStarted({
      completedNodes: state.completedNodes,
      executionId: state.executionId,
      node,
      options: state.options,
      skippedNodes: state.skippedNodes,
      startedAt: state.startedAt,
      triggerEvent: state.triggerEvent,
      workflow: state.workflow,
    });
    return this.runClaimedNode(state, node, inputs, claimed);
  }

  private areNodeDependenciesReady(
    state: GraphExecutionState,
    nodeId: string,
  ): boolean {
    if (
      this.graphService.areDependenciesSatisfied(
        nodeId,
        state.workflow.edges,
        state.completedNodes,
        state.nodeCache,
        state.skippedNodes,
      )
    ) {
      return true;
    }
    return this.graphService
      .getNodeDependencies(nodeId, state.workflow.edges)
      .every(
        (dependencyId) =>
          state.completedNodes.has(dependencyId) ||
          state.skippedNodes.has(dependencyId),
      );
  }

  @Traced()
  private async claimGraphNode(
    state: GraphExecutionState,
    node: ExecutableNode,
  ): Promise<ClaimedGraphNode | GraphNodeStep> {
    const durable = await this.claimDurableNode(state, node).catch(
      (error: unknown) => {
        // Closed funding stays closed: throwing would make callback recovery
        // replay this pass forever. Other claim failures still need that retry.
        if (error instanceof WorkflowFundingAdmissionClosedException) {
          return this.failGraphPass(state, error.message);
        }
        throw error;
      },
    );
    if ('kind' in durable) return durable;
    const claim = claimNodeOnce(this.nodeClaims, state.executionId, node.id);
    if (claim.action === 'skip' && claim.record) {
      this.applyClaimedNodeResult(state, node.id, {
        error: claim.record.error,
        output: claim.record.output,
        status: claim.record.status,
      });
      return { kind: 'continue' };
    }
    if (claim.action === 'busy') {
      state.suspendedNodes.add(node.id);
      state.deferredNodes.add(node.id);
      return { kind: 'suspended' };
    }
    state.ownedClaimKeys.add(claim.key);
    return { claim, durableLease: durable.lease };
  }

  @Traced()
  private async claimDurableNode(
    state: GraphExecutionState,
    node: ExecutableNode,
  ): Promise<{ lease?: WorkflowNodeClaimLease } | GraphNodeStep> {
    if (!this.nodeClaimService || !state.workflow.organizationId) {
      return {};
    }
    const actionId = getExecutableNodeOperationId(node);
    const action = getActionDefinition(actionId);
    const billing = this.generationBilling;
    const durable = await this.nodeClaimService.tryClaim(
      {
        executionId: state.executionId,
        nodeId: node.id,
        organizationId: state.workflow.organizationId,
        isStaleRunningReclaimEnabled:
          action?.completionMode !== 'provider-callback',
      },
      billing
        ? (tx, lease) =>
            billing.admitClaimedNode(
              tx,
              state.executionId,
              state.workflow.organizationId,
              node.id,
              lease.leaseOwnerId,
            )
        : undefined,
    );
    if (durable.action !== 'skip') {
      return { lease: durable.lease };
    }
    if (durable.status === 'running') {
      const isProviderCallback = action?.completionMode === 'provider-callback';
      const shouldDefer =
        !isProviderCallback ||
        Boolean(
          this.nodeContinuationService &&
            (await this.nodeContinuationService.ownsSuspendedNode({
              actionId,
              executionId: state.executionId,
              nodeId: node.id,
              organizationId: state.workflow.organizationId,
              workflowVersionId: state.workflow.versionId,
            })),
        );
      if (shouldDefer) {
        state.suspendedNodes.add(node.id);
        if (!isProviderCallback) state.deferredNodes.add(node.id);
        return { kind: 'suspended' };
      }
      return this.failGraphPass(
        state,
        `Node ${node.id} is already running (durable claim busy)`,
      );
    }
    this.applyClaimedNodeResult(state, node.id, durable);
    return { kind: 'continue' };
  }

  private applyClaimedNodeResult(
    state: GraphExecutionState,
    nodeId: string,
    claimed: { error?: string; output?: unknown; status: string },
  ): void {
    const result: NodeExecutionResult = {
      completedAt: new Date(),
      creditsUsed: 0,
      error: claimed.error,
      nodeId,
      output: claimed.output,
      retryCount: 0,
      startedAt: new Date(),
      status: claimed.status === 'failed' ? 'failed' : 'completed',
    };
    state.nodeResults.set(nodeId, result);
    state.roundProgress += 1;
    if (result.status === 'completed') {
      state.completedNodes.add(nodeId);
      if (result.output !== undefined) {
        state.nodeCache.set(nodeId, result.output);
      }
      this.graphService.pruneFailurePathAfterSuccess(
        nodeId,
        state.workflow.edges,
        state.skippedNodes,
        state.completedNodes,
      );
      return;
    }
    resolveFailedGraphNode(this.graphService, {
      completedNodes: state.completedNodes,
      edges: state.workflow.edges,
      error: result.error ?? `Node ${nodeId} failed`,
      nodeCache: state.nodeCache,
      nodeId,
      skippedNodes: state.skippedNodes,
    });
  }

  @Traced()
  private async runClaimedNode(
    state: GraphExecutionState,
    node: ExecutableNode,
    inputs: Map<string, unknown>,
    claimed: ClaimedGraphNode,
  ): Promise<GraphNodeStep> {
    try {
      const operationId = workflowGenerationOperationId(
        state.executionId,
        node.id,
        getExecutableNodeOperationId(node),
      );
      const executeNode = (signal?: AbortSignal) =>
        runWithWorkflowAccounting(
          {
            organizationId: state.workflow.organizationId,
            workflowExecutionId: state.executionId,
            workflowNodeId: node.id,
            workflowOperationId: operationId,
          },
          () =>
            runWithWorkflowGenerationDispatch(
              {
                claimId: claimed.durableLease?.leaseOwnerId ?? operationId,
                executionId: state.executionId,
                inputs,
                operationId,
                organizationId: state.workflow.organizationId,
              },
              () =>
                this.runtimeService.executeSingleNode(
                  node,
                  inputs,
                  state.workflow,
                  state.executionId,
                  signal,
                ),
            ),
        );
      const initialResult =
        this.nodeClaimService && claimed.durableLease
          ? await this.nodeClaimService.runWithLeaseHeartbeat(
              claimed.durableLease,
              (signal) => executeNode(signal),
            )
          : await executeNode();
      const settled = await this.settleNodeContinuation(
        state,
        node,
        initialResult,
      );
      if (settled.kind === 'return' || settled.kind === 'suspended') {
        return settled;
      }
      await this.completeGraphNodeClaims(
        state,
        node.id,
        claimed,
        settled.nodeResult,
        settled.inlineContinuationId,
      );
      state.nodeResults.set(node.id, settled.nodeResult);
      if (settled.nodeResult.status === 'completed') {
        state.totalCreditsUsed += settled.nodeResult.creditsUsed;
      }
      return settled.nodeResult.status === 'completed'
        ? this.applyCompletedNode(state, node, settled.nodeResult)
        : this.applyFailedNode(state, node, settled.nodeResult);
    } catch (error) {
      await this.failClaimedNode(state, node, claimed, error);
      return { kind: 'continue' };
    }
  }

  @Traced()
  private async settleNodeContinuation(
    state: GraphExecutionState,
    node: ExecutableNode,
    initialResult: NodeExecutionResult,
  ): Promise<
    | { kind: 'return'; result: ExecutionRunResult }
    | { kind: 'suspended' }
    | {
        kind: 'settled';
        inlineContinuationId?: string;
        nodeResult: NodeExecutionResult;
      }
  > {
    const actionId = getExecutableNodeOperationId(node);
    const action = getActionDefinition(actionId);
    if (action?.completionMode !== 'provider-callback') {
      if (initialResult.status === 'running') {
        throw new Error(
          `Synchronous action ${actionId} returned a suspended node result`,
        );
      }
      return { kind: 'settled', nodeResult: initialResult };
    }
    if (initialResult.status === 'failed') {
      // A provider-callback node that fails before it can suspend (admission,
      // dispatch) carries the real reason in its result. Settle it as that
      // failure instead of hiding it behind a generic message.
      return { kind: 'settled', nodeResult: initialResult };
    }
    if (initialResult.status !== 'running') {
      throw new Error(
        `Provider-callback action ${actionId} returned without suspending`,
      );
    }
    if (!this.nodeContinuationService) {
      throw new Error(
        `Provider-callback action ${actionId} has no continuation service`,
      );
    }
    const attached = await this.nodeContinuationService.attachInitialOutput({
      actionId,
      creditsUsed: initialResult.creditsUsed,
      executionId: state.executionId,
      initialOutput: initialResult.output,
      nodeId: node.id,
      organizationId: state.workflow.organizationId,
      workflowVersionId: state.workflow.versionId,
    });
    if (attached.kind === 'settled-elsewhere') {
      state.suspendedNodes.add(node.id);
      return { kind: 'suspended' };
    }
    if (attached.kind === 'waiting') {
      state.nodeResults.set(node.id, initialResult);
      state.totalCreditsUsed += initialResult.creditsUsed;
      state.suspendedNodes.add(node.id);
      await this.progressService.trackNodeResult(
        state.executionId,
        node.id,
        actionId,
        {
          output: initialResult.output as Record<string, unknown>,
          startedAt: initialResult.startedAt,
          status: WorkflowExecutionStatus.RUNNING,
        },
      );
      return { kind: 'suspended' };
    }
    return {
      inlineContinuationId: attached.continuationId,
      kind: 'settled',
      nodeResult: attached.succeeded
        ? {
            ...initialResult,
            completedAt: new Date(),
            output: attached.finalOutput,
            status: 'completed',
          }
        : {
            ...initialResult,
            completedAt: new Date(),
            error: attached.error ?? 'Provider generation failed',
            output: attached.finalOutput,
            status: 'failed',
          },
    };
  }

  @Traced()
  private async completeGraphNodeClaims(
    state: GraphExecutionState,
    nodeId: string,
    claimed: ClaimedGraphNode,
    nodeResult: NodeExecutionResult,
    inlineContinuationId?: string,
  ): Promise<void> {
    completeNodeClaim(this.nodeClaims, claimed.claim.key, {
      error: nodeResult.error,
      output: nodeResult.output,
      status: nodeResult.status === 'failed' ? 'failed' : 'completed',
    });
    if (this.nodeClaimService && state.workflow.organizationId) {
      await this.nodeClaimService.complete({
        error: nodeResult.error,
        executionId: state.executionId,
        leaseOwnerId: claimed.durableLease?.leaseOwnerId,
        nodeId,
        organizationId: state.workflow.organizationId,
        output: nodeResult.output,
        status: nodeResult.status === 'failed' ? 'failed' : 'completed',
      });
    }
    if (inlineContinuationId && this.nodeContinuationService) {
      await this.nodeContinuationService.markSettlementFinished({
        continuationId: inlineContinuationId,
        organizationId: state.workflow.organizationId,
        succeeded: nodeResult.status === 'completed',
      });
    }
  }

  @Traced()
  private async applyCompletedNode(
    state: GraphExecutionState,
    node: ExecutableNode,
    nodeResult: NodeExecutionResult,
  ): Promise<GraphNodeStep> {
    state.completedNodes.add(node.id);
    state.roundProgress += 1;
    if (nodeResult.output !== undefined) {
      state.nodeCache.set(node.id, nodeResult.output);
    }
    this.graphService.pruneFailurePathAfterSuccess(
      node.id,
      state.workflow.edges,
      state.skippedNodes,
      state.completedNodes,
    );
    if (node.type === 'condition') {
      this.graphService.pruneUnreachablePaths(
        node.id,
        this.graphService.extractBranch(nodeResult.output),
        state.workflow.edges,
        state.skippedNodes,
        state.completedNodes,
      );
    }
    if (node.type === 'delay') {
      const paused = await this.runtimeService.handleDelayNode({
        completedNodes: state.completedNodes,
        executionId: state.executionId,
        executionOrder: state.executionOrder,
        node,
        nodeCache: state.nodeCache,
        nodeId: node.id,
        nodeResult,
        nodeResults: state.nodeResults,
        options: state.options,
        skippedNodes: state.skippedNodes,
        startedAt: state.startedAt,
        totalCreditsUsed: state.totalCreditsUsed,
        triggerEvent: state.triggerEvent,
        workflow: state.workflow,
      });
      if (paused) return { kind: 'return', result: paused };
    }
    await this.nodeProgressTracker.trackNodeCompleted({
      completedNodes: state.completedNodes,
      executionId: state.executionId,
      node,
      nodeId: node.id,
      nodeResult,
      options: state.options,
      skippedNodes: state.skippedNodes,
      startedAt: state.startedAt,
      triggerEvent: state.triggerEvent,
      workflow: state.workflow,
    });
    return { kind: 'continue' };
  }

  @Traced()
  private async applyFailedNode(
    state: GraphExecutionState,
    node: ExecutableNode,
    nodeResult: NodeExecutionResult,
  ): Promise<GraphNodeStep> {
    state.roundProgress += 1;
    resolveFailedGraphNode(this.graphService, {
      completedNodes: state.completedNodes,
      edges: state.workflow.edges,
      error: nodeResult.error ?? `Node ${node.id} failed`,
      nodeCache: state.nodeCache,
      nodeId: node.id,
      skippedNodes: state.skippedNodes,
    });
    await this.nodeProgressTracker.trackNodeFailed({
      completedNodes: state.completedNodes,
      errorMessage: nodeResult.error,
      executionId: state.executionId,
      node,
      nodeId: node.id,
      options: state.options,
      skippedNodes: state.skippedNodes,
      startedAt: state.startedAt,
      triggerEvent: state.triggerEvent,
      workflow: state.workflow,
    });
    return { kind: 'continue' };
  }

  @Traced()
  private async failClaimedNode(
    state: GraphExecutionState,
    node: ExecutableNode,
    claimed: ClaimedGraphNode,
    error: unknown,
  ): Promise<void> {
    // An HttpException with an object body reports only its class name
    // ("Http Exception"), which would reach Sentry and the agent turn as the
    // node's whole failure. Its response body names the cause.
    const errorMessage =
      readHttpExceptionDetail(error) ??
      (error instanceof Error ? error.message : String(error));
    // When the incoming error already IS a lease-lost signal (raised by
    // `runWithLeaseHeartbeat` or by an earlier `complete()` call in this same
    // pass), this worker no longer owns the claim row: another worker's
    // `tryClaim` already reclaimed it. Writing to it again with our stale
    // `leaseOwnerId` would match 0 rows and throw a second time, escaping
    // before the node is ever recorded as failed (#4307) — skip it and let
    // the new owner settle that row's terminal state instead.
    const isLeaseLost = error instanceof WorkflowNodeClaimLeaseLostError;
    state.suspendedNodes.delete(node.id);
    state.deferredNodes.delete(node.id);
    state.roundProgress += 1;
    completeNodeClaim(this.nodeClaims, claimed.claim.key, {
      error: errorMessage,
      status: 'failed',
    });
    if (
      !isLeaseLost &&
      this.nodeClaimService &&
      state.workflow.organizationId
    ) {
      await this.nodeClaimService.complete({
        error: errorMessage,
        executionId: state.executionId,
        leaseOwnerId: claimed.durableLease?.leaseOwnerId,
        nodeId: node.id,
        organizationId: state.workflow.organizationId,
        status: 'failed',
      });
    }
    state.nodeResults.set(node.id, {
      completedAt: new Date(),
      creditsUsed: 0,
      error: errorMessage,
      nodeId: node.id,
      retryCount: 0,
      startedAt: new Date(),
      status: 'failed',
    });
    resolveFailedGraphNode(this.graphService, {
      completedNodes: state.completedNodes,
      edges: state.workflow.edges,
      error: errorMessage,
      nodeCache: state.nodeCache,
      nodeId: node.id,
      skippedNodes: state.skippedNodes,
    });
    await this.nodeProgressTracker.trackNodeFailed({
      completedNodes: state.completedNodes,
      errorMessage,
      executionId: state.executionId,
      node,
      nodeId: node.id,
      options: state.options,
      skippedNodes: state.skippedNodes,
      startedAt: state.startedAt,
      triggerEvent: state.triggerEvent,
      workflow: state.workflow,
    });
  }

  private failGraphPass(
    state: GraphExecutionState,
    message: string,
  ): GraphNodeStep {
    state.executionError = message;
    state.executionStatus = 'failed';
    return { kind: 'break' };
  }

  private releaseOwnedClaims(ownedClaimKeys: Set<string>): void {
    for (const key of ownedClaimKeys) {
      this.nodeClaims.delete(key);
    }
  }
}
