import {
  GENFEED_ACTION_NODE_TYPE,
  getActionDefinition,
} from '@genfeedai/actions';
import { v4 as uuidv4 } from 'uuid';
import {
  createVideoGenerationLineage,
  isVideoGenerationNodeType,
  VideoGenerationGateService,
} from '../services/video-generation-gate.service';
import type {
  CreditCostConfig,
  ExecutableNode,
  ExecutableWorkflow,
  ExecutionContext,
  ExecutionProgressEvent,
  ExecutionRunResult,
  NodeExecutionResult,
  NodeStatusChangeEvent,
  RetryConfig,
} from '../types';
import { DEFAULT_RETRY_CONFIG } from '../types';
import {
  buildActionExecutionInput,
  wrapSingleListInputs,
} from '../utils/action-input';
import {
  getExecutableNodeOperationId,
  isEngineNativeNodeType,
  unwrapExecutableActionNode,
} from '../utils/action-node';
import {
  type ActionContractJsonSchema,
  compileActionContract,
} from '../validation/action-contract';
import {
  DEFAULT_VIDEO_GENERATION_GATE_CONFIG,
  type EngineExecutionOptions,
  type VideoGenerationGateConfig,
} from '../video-generation-lineage';
import { resolveConditionBranchOutput } from './branch-routing';
import { WorkflowExecutionError } from './execution-error';
import {
  isFailureControlledNode,
  isWorkflowEdgeActive,
} from './failure-routing';
import { planPartialExecution } from './partial-execution';
import {
  type ReadySetInput,
  runReadySetScheduler,
} from './ready-set-scheduler';
import { analyzeForResume, createCacheFromRun } from './resume-handler';
import { withRetry } from './retry-handler';
import { topologicalSort } from './topological-sort';
import {
  createSkippedNodeResult,
  planWorkflowVariations,
} from './workflow-variations';

export type NodeExecutor = (
  node: ExecutableNode,
  inputs: Map<string, unknown>,
  context: ExecutionContext,
) => Promise<unknown>;

export type { ExecutionContext } from '../types';

/** Reads what an admitted action returned. */
export type ActionOutputObserver = (output: unknown) => Promise<void>;

/** Throws to refuse an action before its executor runs. */
export type ActionAdmission = (request: {
  actionId: string;
  node: ExecutableNode;
  inputs: Map<string, unknown>;
  context: ExecutionContext;
}) => Promise<ActionOutputObserver | undefined>;

export interface EngineConfig {
  admitAction?: ActionAdmission;
  maxConcurrency: number;
  retryConfig: RetryConfig;
  creditCosts: CreditCostConfig;
  /** The reason a failed step records. A host names what its own errors hide. */
  describeError: (error: unknown) => string;
  videoGenerationGate?: VideoGenerationGateConfig;
}

const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  creditCosts: {},
  describeError: (error) =>
    error instanceof Error ? error.message : String(error),
  maxConcurrency: 3,
  retryConfig: DEFAULT_RETRY_CONFIG,
  videoGenerationGate: DEFAULT_VIDEO_GENERATION_GATE_CONFIG,
};

export class WorkflowEngine {
  private readonly actionExecutors = new Map<string, NodeExecutor>();
  private readonly nativeExecutors = new Map<string, NodeExecutor>();
  private config: EngineConfig;
  private readonly videoGenerationGate = new VideoGenerationGateService();

  constructor(config: Partial<EngineConfig> = {}) {
    this.config = {
      ...DEFAULT_ENGINE_CONFIG,
      ...config,
      videoGenerationGate: {
        ...DEFAULT_VIDEO_GENERATION_GATE_CONFIG,
        ...config.videoGenerationGate,
      },
    };
  }

  registerExecutor(nodeType: string, executor: NodeExecutor): void {
    const isNative = isEngineNativeNodeType(nodeType);
    const action = isNative ? undefined : getActionDefinition(nodeType);
    if (!isNative && !action) {
      throw new Error(`Cannot register unknown Genfeed action: ${nodeType}`);
    }
    const registry = isNative ? this.nativeExecutors : this.actionExecutors;
    if (registry.has(nodeType)) {
      throw new Error(`Duplicate workflow node executor: ${nodeType}`);
    }
    if (isNative) {
      registry.set(nodeType, executor);
      return;
    }

    if (!action) {
      throw new Error(`Cannot register unknown Genfeed action: ${nodeType}`);
    }
    const inputSchema = action.inputSchema as ActionContractJsonSchema;
    const contract = compileActionContract(nodeType, {
      inputSchema,
      outputSchema: action.outputSchema as ActionContractJsonSchema,
    });
    registry.set(nodeType, async (node, edgeInputs, context) => {
      const inputs = wrapSingleListInputs(edgeInputs, inputSchema);
      const provenance = {
        nodeId: node.id,
        runId: context.runId,
        workflowId: context.workflowId,
        workflowVersionId: context.workflowVersionId,
      };
      const observeOutput = await this.config.admitAction?.({
        actionId: nodeType,
        context,
        inputs,
        node,
      });
      contract.validateInput(
        buildActionExecutionInput(node.config, inputs),
        provenance,
      );
      const output = await executor(node, inputs, context);
      contract.validateOutput(output, provenance);
      await observeOutput?.(output);
      return output;
    });
  }

  getExecutor(nodeType: string): NodeExecutor | undefined {
    if (nodeType === GENFEED_ACTION_NODE_TYPE) {
      return (node, inputs, context) => {
        const resolved = this.resolveActionExecutor(node);
        return resolved.executor(resolved.node, inputs, context);
      };
    }
    if (!isEngineNativeNodeType(nodeType)) {
      return undefined;
    }
    return this.nativeExecutors.get(nodeType);
  }

  /**
   * Node types with an explicitly registered executor (excludes the
   * fallback default executor). Used by coverage specs to assert that every
   * canonical node type has a real executor registered.
   */
  getRegisteredNodeTypes(): string[] {
    return [
      ...this.nativeExecutors.keys(),
      ...(this.actionExecutors.size > 0 ? [GENFEED_ACTION_NODE_TYPE] : []),
    ];
  }

  getRegisteredActionIds(): string[] {
    return [...this.actionExecutors.keys()].sort((left, right) =>
      left.localeCompare(right),
    );
  }

  async execute(
    workflow: ExecutableWorkflow,
    options: EngineExecutionOptions = {},
  ): Promise<ExecutionRunResult> {
    const runId = uuidv4();
    const startedAt = new Date();
    const nodeResults = new Map<string, NodeExecutionResult>();
    const nodeCache = new Map<string, unknown>();
    const totalCreditsUsed = 0;

    const plan = planWorkflowVariations(workflow, options.variations);
    workflow = plan.workflow;
    for (const nodeId of plan.skippedNodeIds) {
      nodeResults.set(nodeId, createSkippedNodeResult(nodeId, startedAt));
    }

    // Pre-populate cache from nodes with cachedOutput (e.g. from resume)
    for (const node of workflow.nodes) {
      if (node.cachedOutput !== undefined) {
        nodeCache.set(node.id, node.cachedOutput);
      }
    }

    const context: ExecutionContext = {
      abortSignal: options.abortSignal,
      brandId: workflow.brandId,
      evaluateVideoPilot: options.evaluateVideoPilot,
      executionId: options.executionId,
      isCustomerWorkflow: workflow.isCustomerWorkflow,
      organizationId: workflow.organizationId,
      runId,
      scheduledFireJobId: workflow.scheduledFireJobId,
      userId: workflow.userId,
      videoGenerationLineage: options.videoGenerationLineage,
      videoPilotAcceptance: options.videoPilotAcceptance,
      workflowId: workflow.id,
      workflowVersionId: workflow.versionId,
    };

    let nodesToExecute: string[];
    let executionOrder: string[];

    if (options.nodeIds && options.nodeIds.length > 0) {
      const plan = planPartialExecution(
        options.nodeIds,
        workflow.nodes,
        workflow.edges,
        nodeCache,
      );

      if (!plan.isValid) {
        return {
          completedAt: new Date(),
          error: plan.errors.join('; '),
          nodeResults,
          runId,
          startedAt,
          status: 'failed',
          totalCreditsUsed: 0,
          workflowId: workflow.id,
        };
      }

      nodesToExecute = plan.nodesToExecute;
      executionOrder = plan.executionOrder;

      for (const node of workflow.nodes) {
        if (node.isLocked && node.cachedOutput !== undefined) {
          nodeCache.set(node.id, node.cachedOutput);
        }
      }
    } else {
      nodesToExecute = workflow.nodes.map((n) => n.id);
      executionOrder = topologicalSort(workflow.nodes, workflow.edges);

      if (options.respectLocks !== false) {
        for (const nodeId of workflow.lockedNodeIds) {
          const node = workflow.nodes.find((n) => n.id === nodeId);
          if (node?.cachedOutput !== undefined) {
            nodeCache.set(nodeId, node.cachedOutput);
            nodeResults.set(nodeId, {
              ...createSkippedNodeResult(nodeId, startedAt),
              output: node.cachedOutput,
            });
          }
        }
      }
    }

    if (options.respectLocks !== false) {
      nodesToExecute = nodesToExecute.filter(
        (id) => !workflow.lockedNodeIds.includes(id) || !nodeCache.has(id),
      );
      executionOrder = executionOrder.filter(
        (id) => !workflow.lockedNodeIds.includes(id) || !nodeCache.has(id),
      );
    }

    const missingExecutorError = this.validateExecutorCoverage(
      workflow,
      nodesToExecute,
    );
    if (missingExecutorError) {
      return {
        completedAt: new Date(),
        error: missingExecutorError,
        nodeResults,
        runId,
        startedAt,
        status: 'failed',
        totalCreditsUsed: 0,
        workflowId: workflow.id,
      };
    }

    if (options.availableCredits !== undefined) {
      const estimatedCredits = this.estimateCredits(
        nodesToExecute
          .map((id) => workflow.nodes.find((n) => n.id === id))
          .filter((n): n is NonNullable<typeof n> => n !== undefined),
        workflow.creditCosts,
      );
      if (estimatedCredits > options.availableCredits) {
        return {
          completedAt: new Date(),
          error: `Insufficient credits: need ${estimatedCredits}, have ${options.availableCredits}`,
          nodeResults,
          runId,
          startedAt,
          status: 'failed',
          totalCreditsUsed: 0,
          workflowId: workflow.id,
        };
      }
    }

    return this.executeReadySet({
      workflow,
      options,
      context,
      config: this.config,
      executionOrder,
      nodesToExecute,
      nodeCache,
      nodeResults,
      startedAt,
      runId,
      totalCreditsUsed,
    });
  }

  private executeReadySet(
    input: Omit<ReadySetInput, 'callbacks'>,
  ): Promise<ExecutionRunResult> {
    return runReadySetScheduler({
      ...input,
      callbacks: {
        gatherInputs: (node, edges, cache, results) =>
          this.gatherInputs(node, edges, cache, results),
        runNode: (node, inputs, executionContext, executionOptions) =>
          this.runNode(
            node,
            inputs,
            executionContext,
            executionOptions,
            input.workflow.creditCosts,
          ),
        emitNodeStatusChange: (executionOptions, event) =>
          this.emitNodeStatusChange(executionOptions, event),
        emitProgress: (executionOptions, event) =>
          this.emitProgress(executionOptions, event),
      },
    });
  }

  private hasCompletedCompensation(
    workflow: ExecutableWorkflow,
    results: ReadonlyMap<string, NodeExecutionResult>,
  ): boolean {
    if (
      workflow.nodes.some(
        (node) =>
          results.get(node.id)?.status === 'completed' &&
          isFailureControlledNode(node, workflow.edges),
      )
    )
      return true;
    const pending = workflow.edges
      .filter(
        (edge) =>
          edge.sourceHandle === 'failure' &&
          results.get(edge.source)?.status === 'failed',
      )
      .map((edge) => edge.target);
    const visited = new Set<string>();
    while (pending.length) {
      const id = pending.shift();
      if (!id || visited.has(id)) continue;
      visited.add(id);
      const status = results.get(id)?.status;
      if (status === 'completed') return true;
      if (status !== 'failed') continue;
      for (const edge of workflow.edges)
        if (edge.source === id && isWorkflowEdgeActive(edge, results))
          pending.push(edge.target);
    }
    return false;
  }

  resume(
    workflow: ExecutableWorkflow,
    previousRunResult: ExecutionRunResult,
    options: EngineExecutionOptions = {},
  ): Promise<ExecutionRunResult> {
    if (
      previousRunResult.status === 'failed' &&
      this.hasCompletedCompensation(workflow, previousRunResult.nodeResults)
    ) {
      return Promise.resolve({
        completedAt: new Date(),
        error:
          'RESUME_AFTER_COMPLETED_COMPENSATION: completed failure compensation requires a new execution',
        nodeResults: new Map(),
        runId: uuidv4(),
        startedAt: new Date(),
        status: 'failed',
        totalCreditsUsed: 0,
        workflowId: workflow.id,
      });
    }
    const previousRun = {
      completedAt: previousRunResult.completedAt,
      creditsUsed: previousRunResult.totalCreditsUsed,
      error: previousRunResult.error,
      executedNodeIds: Array.from(previousRunResult.nodeResults.keys()),
      failedNodeId: Array.from(previousRunResult.nodeResults.entries()).find(
        ([_, r]) => r.status === 'failed',
      )?.[0],
      nodeResults: Array.from(previousRunResult.nodeResults.values()),
      runId: previousRunResult.runId,
      startedAt: previousRunResult.startedAt,
      status: previousRunResult.status,
    };

    const analysis = analyzeForResume(
      previousRun,
      workflow.nodes,
      workflow.edges,
    );

    if (!analysis.canResume) {
      return Promise.resolve({
        completedAt: new Date(),
        error: analysis.reason ?? 'Cannot resume execution',
        nodeResults: new Map(),
        runId: uuidv4(),
        startedAt: new Date(),
        status: 'failed',
        totalCreditsUsed: 0,
        workflowId: workflow.id,
      });
    }

    const cache = createCacheFromRun(previousRun);

    for (const node of workflow.nodes) {
      if (cache.has(node.id)) {
        node.cachedOutput = cache.get(node.id);
      }
    }

    return this.execute(workflow, {
      ...options,
      nodeIds: analysis.nodesToReExecute,
      resumeFromNodeId: analysis.resumeFromNodeId ?? undefined,
    });
  }

  async executeNode(
    node: ExecutableNode,
    inputs: Map<string, unknown>,
    workflow: Pick<
      ExecutableWorkflow,
      | 'brandId'
      | 'creditCosts'
      | 'id'
      | 'isCustomerWorkflow'
      | 'organizationId'
      | 'scheduledFireJobId'
      | 'userId'
      | 'versionId'
    >,
    options: EngineExecutionOptions = {},
  ): Promise<NodeExecutionResult> {
    const context: ExecutionContext = {
      abortSignal: options.abortSignal,
      brandId: workflow.brandId,
      evaluateVideoPilot: options.evaluateVideoPilot,
      executionId: options.executionId,
      isCustomerWorkflow: workflow.isCustomerWorkflow,
      organizationId: workflow.organizationId,
      runId: options.executionId ?? uuidv4(),
      scheduledFireJobId: workflow.scheduledFireJobId,
      userId: workflow.userId,
      videoGenerationLineage: options.videoGenerationLineage,
      videoPilotAcceptance: options.videoPilotAcceptance,
      workflowId: workflow.id,
      workflowVersionId: workflow.versionId,
    };
    return this.runNode(node, inputs, context, options, workflow.creditCosts);
  }

  private async runNode(
    node: ExecutableNode,
    inputs: Map<string, unknown>,
    context: ExecutionContext,
    options: EngineExecutionOptions,
    creditCosts: ExecutableWorkflow['creditCosts'],
  ): Promise<NodeExecutionResult> {
    const startedAt = new Date();
    let retryCount = 0;
    const configuredMaxRetries =
      options.maxRetries ?? this.config.retryConfig.maxRetries;

    let resolved: ReturnType<WorkflowEngine['resolveNodeExecutor']>;
    try {
      resolved = this.resolveNodeExecutor(node);
    } catch (error) {
      return {
        completedAt: new Date(),
        creditsUsed: 0,
        error: this.config.describeError(error),
        nodeId: node.id,
        retryCount: 0,
        startedAt,
        status: 'failed',
      };
    }
    if (!resolved) {
      return {
        completedAt: new Date(),
        creditsUsed: 0,
        error:
          node.type === GENFEED_ACTION_NODE_TYPE
            ? `No executor registered for Genfeed action: ${String(node.config.actionId)}`
            : `No executor registered for node type: ${node.type}`,
        nodeId: node.id,
        retryCount: 0,
        startedAt,
        status: 'failed',
      };
    }
    const executor = resolved.executor;

    const executionNode = resolved.node;
    const executionType = executionNode.type;
    const creditCost =
      creditCosts?.[executionType] ??
      this.config.creditCosts[executionType] ??
      0;
    // A provider-callback action acquires durable submission ownership before
    // crossing the provider boundary. Retrying the executor cannot distinguish
    // "request never left" from "provider accepted, process crashed", so it
    // must never submit a second external job for the same execution node.
    const maxRetries =
      getActionDefinition(executionType)?.completionMode === 'provider-callback'
        ? 0
        : configuredMaxRetries;
    const runWithTransportRetry = (
      gatedNode: ExecutableNode,
      gatedInputs: Map<string, unknown>,
    ): Promise<unknown> =>
      withRetry(
        () => executor(gatedNode, gatedInputs, context),
        { ...this.config.retryConfig, maxRetries },
        (attempt) => {
          retryCount = attempt;
        },
      );

    if (
      isVideoGenerationNodeType(executionType) &&
      !(
        context.executionId &&
        getActionDefinition(executionType)?.completionMode ===
          'provider-callback'
      )
    ) {
      const gateConfig =
        this.config.videoGenerationGate ?? DEFAULT_VIDEO_GENERATION_GATE_CONFIG;
      const gated = await this.videoGenerationGate.execute({
        baseCreditCost: creditCost,
        evaluateVideoPilot: context.evaluateVideoPilot,
        executor: runWithTransportRetry,
        gateConfig,
        inputs,
        lineage:
          context.videoGenerationLineage ??
          createVideoGenerationLineage({
            lineageId: `${context.executionId ?? context.runId}:${node.id}`,
            nodeId: node.id,
            workflowId: context.workflowId,
          }),
        node: executionNode,
        nodeId: node.id,
        startedAt,
        videoPilotAcceptance: context.videoPilotAcceptance,
        workflowId: context.workflowId,
      });

      if (gated.kind === 'result') {
        return this.applyActionCompletionMode(
          executionType,
          context.executionId,
          {
            ...gated.result,
            retryCount,
          },
        );
      }
    }

    try {
      const output = await runWithTransportRetry(executionNode, inputs);

      const creditsUsed = creditCost;

      return this.applyActionCompletionMode(
        executionType,
        context.executionId,
        {
          completedAt: new Date(),
          creditsUsed,
          nodeId: node.id,
          output,
          retryCount,
          startedAt,
          status: 'completed',
        },
      );
    } catch (error) {
      return {
        completedAt: new Date(),
        creditsUsed: 0,
        error: this.config.describeError(error),
        nodeId: node.id,
        ...(error instanceof WorkflowExecutionError &&
        error.output !== undefined
          ? { output: error.output }
          : {}),
        retryCount,
        startedAt,
        status: 'failed',
      };
    }
  }

  private applyActionCompletionMode(
    actionId: string,
    executionId: string | undefined,
    result: NodeExecutionResult,
  ): NodeExecutionResult {
    const action = getActionDefinition(actionId);
    if (
      !executionId ||
      action?.completionMode !== 'provider-callback' ||
      result.status !== 'completed'
    ) {
      return result;
    }

    return {
      ...result,
      completedAt: undefined,
      status: 'running',
    };
  }

  private gatherInputs(
    node: ExecutableNode,
    edges: ExecutableWorkflow['edges'],
    cache: Map<string, unknown>,
    results: ReadonlyMap<string, Pick<NodeExecutionResult, 'status'>>,
  ): Map<string, unknown> {
    const inputs = new Map<string, unknown>();

    for (const edge of edges) {
      if (edge.target === node.id && isWorkflowEdgeActive(edge, results)) {
        const sourceOutput = cache.get(edge.source);
        if (sourceOutput !== undefined) {
          const handleKey = edge.targetHandle ?? edge.source;
          const branch = resolveConditionBranchOutput(
            edge.sourceHandle,
            sourceOutput,
          );
          if (branch.isBranch) {
            if (branch.isTaken) {
              this.addInput(inputs, handleKey, branch.value);
            }
            continue;
          }
          const sourceKey = edge.sourceHandle ?? edge.targetHandle;
          // A named source handle that an object output does not carry is a
          // mis-wired multi-output node, so the edge stays closed. A scalar
          // output has no keys to name at all — the editor still stamps a
          // handle id on it, so the whole value is delivered instead.
          if (
            edge.sourceHandle !== undefined &&
            sourceOutput &&
            typeof sourceOutput === 'object' &&
            !(edge.sourceHandle in (sourceOutput as Record<string, unknown>))
          ) {
            continue;
          }
          if (
            sourceKey &&
            sourceOutput &&
            typeof sourceOutput === 'object' &&
            sourceKey in (sourceOutput as Record<string, unknown>)
          ) {
            this.addInput(
              inputs,
              handleKey,
              (sourceOutput as Record<string, unknown>)[sourceKey],
            );
          } else {
            this.addInput(inputs, handleKey, sourceOutput);
          }
        }
      }
    }

    return inputs;
  }

  private addInput(
    inputs: Map<string, unknown>,
    handle: string,
    value: unknown,
  ): void {
    if (!inputs.has(handle)) {
      inputs.set(handle, value);
      return;
    }

    const existing = inputs.get(handle);
    inputs.set(
      handle,
      Array.isArray(existing) ? [...existing, value] : [existing, value],
    );
  }

  estimateCredits(
    nodes: ExecutableNode[],
    creditCosts?: ExecutableWorkflow['creditCosts'],
  ): number {
    return nodes.reduce((total, node) => {
      const operationId = getExecutableNodeOperationId(node);
      return (
        total +
        (creditCosts?.[operationId] ??
          this.config.creditCosts[operationId] ??
          0)
      );
    }, 0);
  }

  private validateExecutorCoverage(
    workflow: ExecutableWorkflow,
    nodeIds: string[],
  ): string | undefined {
    const missing = nodeIds.flatMap((nodeId) => {
      const node = workflow.nodes.find((candidate) => candidate.id === nodeId);
      if (!node) {
        return [`node ${nodeId} is missing from the workflow graph`];
      }

      try {
        return this.resolveNodeExecutor(node)
          ? []
          : [`node ${node.id} has no executor for ${node.type}`];
      } catch (error) {
        return [error instanceof Error ? error.message : String(error)];
      }
    });

    return missing.length > 0
      ? `Workflow executor coverage failed: ${missing.join('; ')}`
      : undefined;
  }

  private resolveNodeExecutor(
    node: ExecutableNode,
  ): { executor: NodeExecutor; node: ExecutableNode } | null {
    if (node.type === GENFEED_ACTION_NODE_TYPE) {
      return this.resolveActionExecutor(node);
    }
    if (!isEngineNativeNodeType(node.type)) {
      return null;
    }

    const executor = this.nativeExecutors.get(node.type);
    return executor ? { executor, node } : null;
  }

  private resolveActionExecutor(node: ExecutableNode): {
    executor: NodeExecutor;
    node: ExecutableNode;
  } {
    const resolved = unwrapExecutableActionNode(node);
    const executor = this.actionExecutors.get(resolved.type);
    if (!executor) {
      throw new Error(
        `No executor registered for Genfeed action: ${resolved.type}`,
      );
    }
    return { executor, node: resolved };
  }

  private emitProgress(
    options: EngineExecutionOptions,
    event: ExecutionProgressEvent,
  ): void {
    if (options.onProgress) {
      try {
        options.onProgress(event);
      } catch {
        /* Ignore callback errors */
      }
    }
  }

  private emitNodeStatusChange(
    options: EngineExecutionOptions,
    event: NodeStatusChangeEvent,
  ): void {
    if (options.onNodeStatusChange) {
      try {
        options.onNodeStatusChange(event);
      } catch {
        /* Ignore callback errors */
      }
    }
  }
}

export function createWorkflowEngine(
  config?: Partial<EngineConfig>,
): WorkflowEngine {
  return new WorkflowEngine(config);
}
