import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import type { WorkflowDelayResumeService } from '@api/collections/workflows/services/workflow-delay-resume.service';
import { WorkflowEngineAdapterService } from '@api/collections/workflows/services/workflow-engine-adapter.service';
import { WorkflowExecutionGraphService } from '@api/collections/workflows/services/workflow-execution-graph.service';
import { WorkflowExecutionProgressService } from '@api/collections/workflows/services/workflow-execution-progress.service';
import type { TriggerEvent } from '@api/collections/workflows/services/workflow-executor.types';
import {
  buildDelayPauseOutput,
  readDelayPause,
} from '@api/collections/workflows/utils/workflow-delay-pause.util';
import {
  buildDelayResumeJobData,
  type PendingDelay,
} from '@api/collections/workflows/utils/workflow-parked-run.util';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import type {
  ExecutableNode,
  ExecutableWorkflow,
  ExecutionRunResult,
  NodeExecutionResult,
} from '@genfeedai/workflows/engine';
import { Traced } from '@libs/tracing/traced';

export class WorkflowNodeGraphRuntimeService {
  constructor(
    private readonly engineAdapter: WorkflowEngineAdapterService,
    private readonly graphService: WorkflowExecutionGraphService,
    private readonly progressService: WorkflowExecutionProgressService,
    private readonly executionsService?: WorkflowExecutionsService,
    private readonly delayResumes?: WorkflowDelayResumeService,
  ) {}

  @Traced()
  async hydrateCompletedNodesFromExecution(
    executionId: string,
    nodeCache: Map<string, unknown>,
    nodeResults: Map<string, NodeExecutionResult>,
    completedNodes: Set<string>,
  ): Promise<number> {
    if (!this.executionsService) return 0;
    try {
      const execution = await this.executionsService.findOne({
        id: executionId,
      });
      if (!execution) return 0;
      const rawResult =
        execution.result &&
        typeof execution.result === 'object' &&
        !Array.isArray(execution.result)
          ? (execution.result as Record<string, unknown>)
          : {};
      const relationResults = Array.isArray(execution.nodeResults)
        ? execution.nodeResults
        : [];
      const prior =
        relationResults.length > 0
          ? relationResults
          : Array.isArray(rawResult.nodeResults)
            ? rawResult.nodeResults
            : [];
      let hydratedCredits = 0;

      for (const entry of prior) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          continue;
        }
        const row = entry as Record<string, unknown>;
        const nodeId = typeof row.nodeId === 'string' ? row.nodeId : null;
        const status = String(row.status ?? '');
        if (!nodeId) continue;
        const isCompleted =
          status === WorkflowExecutionStatus.COMPLETED ||
          status === 'completed';
        const isFailed =
          status === WorkflowExecutionStatus.FAILED || status === 'failed';
        if (!isCompleted && !isFailed) continue;
        const output = row.output;
        if (isCompleted) completedNodes.add(nodeId);
        if (isFailed) completedNodes.delete(nodeId);
        if (isCompleted && output !== undefined && !nodeCache.has(nodeId)) {
          nodeCache.set(nodeId, readDelayPause(output)?.output ?? output);
        }
        if (isFailed || !nodeResults.has(nodeId)) {
          const creditsUsed =
            isCompleted && typeof row.creditsUsed === 'number'
              ? row.creditsUsed
              : 0;
          hydratedCredits += creditsUsed;
          nodeResults.set(nodeId, {
            completedAt: new Date(),
            creditsUsed,
            nodeId,
            output,
            retryCount: 0,
            startedAt: new Date(),
            ...(typeof row.error === 'string' ? { error: row.error } : {}),
            status: isFailed ? 'failed' : 'completed',
          });
        }
      }
      return hydratedCredits;
    } catch {
      return 0;
    }
  }

  @Traced()
  async handleDelayNode(input: {
    workflow: ExecutableWorkflow;
    triggerEvent: TriggerEvent;
    executionId: string;
    executionOrder: string[];
    node: ExecutableNode;
    nodeId: string;
    nodeResult: NodeExecutionResult;
    nodeCache: Map<string, unknown>;
    nodeResults: Map<string, NodeExecutionResult>;
    completedNodes: Set<string>;
    skippedNodes: Set<string>;
    startedAt: Date;
    totalCreditsUsed: number;
    options: {
      baselineEstimatedDurationMs?: number;
      workflowLabel: string;
    };
  }): Promise<ExecutionRunResult | null> {
    const delayMeta = this.graphService.extractDelayMetadata(
      input.nodeResult.output,
    );
    if (!delayMeta.requiresDelayedJob || delayMeta.delayMs <= 0) return null;
    const pauseOutput = buildDelayPauseOutput({
      ...(input.nodeResult.output as Record<string, unknown>),
      delayMs: delayMeta.delayMs,
      resumeAt: delayMeta.resumeAt,
    });
    const delayedExecution = await this.progressService.trackNodeResult(
      input.executionId,
      input.nodeId,
      input.node.type,
      {
        completedAt: new Date(),
        output: pauseOutput,
        status: WorkflowExecutionStatus.COMPLETED,
      },
    );
    if (input.workflow.emitSharedEvents !== false) {
      await this.progressService.emitEvent(
        {
          organizationId: input.workflow.organizationId,
          workflowId: input.workflow.id,
        },
        'delayed',
        {
          delayMs: delayMeta.delayMs,
          delayNodeId: input.nodeId,
          executionId: input.executionId,
          resumeAt: delayMeta.resumeAt,
        },
      );
    }
    await this.progressService.updateExecutionEta(
      input.executionId,
      input.workflow,
      {
        baselineEstimatedDurationMs: input.options.baselineEstimatedDurationMs,
        completedNodeIds: input.completedNodes,
        currentPhase: 'Waiting to resume',
        progress: delayedExecution?.progress ?? 0,
        skippedNodeIds: input.skippedNodes,
        startedAt: input.startedAt,
        userId: input.triggerEvent.userId,
        workflowId: input.workflow.id,
        workflowLabel: input.options.workflowLabel,
      },
    );
    // Last: a short delay may resume before this pass has returned.
    const pause = readDelayPause(pauseOutput);
    if (!pause) throw new Error(`Delay ${input.nodeId} has no resume time`);
    await this.queueDelayResume(
      { data: buildDelayResumeJobData(input, input.nodeId), pause },
      delayedExecution !== null,
    );
    return {
      completedAt: undefined,
      error: undefined,
      nodeResults: input.nodeResults,
      runId: input.executionId,
      startedAt: input.startedAt,
      status: 'running',
      totalCreditsUsed: input.totalCreditsUsed,
      workflowId: input.workflow.id,
    };
  }

  /** One job per run and delay: a run left paused again keeps its first one. */
  @Traced()
  async queueDelayResume(
    { data, pause }: PendingDelay,
    isRecorded: boolean,
  ): Promise<void> {
    if (!this.delayResumes) {
      throw new Error(`Delay ${data.delayNodeId} has no resume service`);
    }
    await this.delayResumes.queueResume(data, pause, isRecorded);
  }

  @Traced()
  async executeSingleNode(
    node: ExecutableNode,
    inputs: Map<string, unknown>,
    workflow: ExecutableWorkflow,
    executionId: string,
    signal?: AbortSignal,
  ): Promise<NodeExecutionResult> {
    return this.engineAdapter.executeNode(node, inputs, workflow, {
      abortSignal: signal,
      executionId,
      maxRetries: 3,
    });
  }
}
