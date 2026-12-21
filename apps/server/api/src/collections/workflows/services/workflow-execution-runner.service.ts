import { captureWorkflowCostEstimate } from '@api/collections/workflow-executions/services/workflow-cost-estimate';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { sumPersistedNodeCredits } from '@api/collections/workflow-executions/services/workflow-node-credits';
import type { WorkflowDocument } from '@api/collections/workflows/schemas/workflow.schema';
import { WorkflowEngineAdapterService } from '@api/collections/workflows/services/workflow-engine-adapter.service';
import { prepareWorkflowRunGraph } from '@api/collections/workflows/services/workflow-engine-converter.service';
import { WorkflowExecutionFinalizerService } from '@api/collections/workflows/services/workflow-execution-finalizer.service';
import { WorkflowExecutionGraphService } from '@api/collections/workflows/services/workflow-execution-graph.service';
import { WorkflowExecutionProgressService } from '@api/collections/workflows/services/workflow-execution-progress.service';
import type {
  DelayResumeJobData,
  PreparedWorkflowExecution,
  TriggerEvent,
  WorkflowExecutionResult,
} from '@api/collections/workflows/services/workflow-executor.types';
import {
  RetiredWorkflowExecutionError,
  WorkflowExecutorDocumentService,
} from '@api/collections/workflows/services/workflow-executor-document.service';
import { WorkflowGenerationAdmissionPlanService } from '@api/collections/workflows/services/workflow-generation-admission-plan.service';
import { WorkflowNodeGraphRunnerService } from '@api/collections/workflows/services/workflow-node-graph-runner.service';
import {
  buildRevokedWorkflowActorMessage,
  requireRecordedWorkflowActor,
  WorkflowActorMembershipVerifier,
} from '@api/collections/workflows/services/workflow-resume-actor.util';
import { assertNoRetiredWorkflowModels } from '@api/collections/workflows/utils/assert-no-retired-workflow-models.util';
import { settleWorkflowStatus } from '@api/collections/workflows/utils/settle-workflow-status.util';
import type { WorkflowGenerationSelection } from '@api/collections/workflows/workflow-generation-admission.interface';
import { AgentScopeContextService, scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
  WorkflowStatus,
} from '@genfeedai/contracts';
import type { ValidatedAgentScope } from '@genfeedai/contracts/interfaces';
import type { ExecutionRunResult } from '@genfeedai/workflows/engine';
import {
  applyWorkflowEtaProgress,
  precomputeWorkflowEtaPlan,
} from '@helpers/generation-eta.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';

/**
 * The nodes a partial run was started for, as recorded on its execution.
 * `undefined` for a full run, or when the record holds no usable list.
 */
function readSelectedNodeIds(metadata: unknown): string[] | undefined {
  const recorded =
    typeof metadata === 'object' && metadata !== null
      ? (metadata as Record<string, unknown>).selectedNodeIds
      : undefined;
  if (
    !Array.isArray(recorded) ||
    recorded.length === 0 ||
    !recorded.every((id): id is string => typeof id === 'string')
  ) {
    return undefined;
  }

  return recorded;
}

/** The lock rule a run started with, so a run resumed after a delay keeps it. */
function readRespectLocks(metadata: unknown): boolean | undefined {
  const recorded =
    typeof metadata === 'object' && metadata !== null
      ? (metadata as Record<string, unknown>).respectLocks
      : undefined;
  return typeof recorded === 'boolean' ? recorded : undefined;
}

export class WorkflowExecutionRunnerService {
  private readonly logContext = 'WorkflowExecutorService';
  private readonly actorMembership: WorkflowActorMembershipVerifier;

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly engineAdapter: WorkflowEngineAdapterService,
    private readonly executionsService: WorkflowExecutionsService,
    private readonly documentService: WorkflowExecutorDocumentService,
    private readonly graphService: WorkflowExecutionGraphService,
    private readonly progressService: WorkflowExecutionProgressService,
    private readonly finalizer: WorkflowExecutionFinalizerService,
    private readonly graphRunner: WorkflowNodeGraphRunnerService,
    private readonly agentScopeContextService?: AgentScopeContextService,
    private readonly admissionPlan?: WorkflowGenerationAdmissionPlanService,
  ) {
    this.actorMembership = new WorkflowActorMembershipVerifier(this.prisma);
  }

  @Traced()
  async resumeAfterDelay(
    jobData: DelayResumeJobData,
  ): Promise<WorkflowExecutionResult> {
    const { executionId, workflowId } = jobData;
    this.logger.log(`${this.logContext} resuming after delay`, {
      delayNodeId: jobData.delayNodeId,
      executionId,
      remainingNodeIds: jobData.remainingNodeIds,
      workflowId,
    });

    const delayedExecution = await this.executionsService.findOne({
      id: executionId,
      organizationId: jobData.organizationId,
    });
    const actorUserId = requireRecordedWorkflowActor(
      executionId,
      delayedExecution?.userId,
    );
    if (
      !(await this.actorMembership.isActiveMember(
        jobData.organizationId,
        actorUserId,
      ))
    ) {
      return this.failUnavailablePinnedExecution({
        errorMessage: buildRevokedWorkflowActorMessage(executionId),
        executionId,
        organizationId: jobData.organizationId,
        startedAt: delayedExecution?.startedAt ?? new Date(),
        userId: actorUserId,
        workflowId,
      });
    }
    const triggerEvent: TriggerEvent = {
      ...jobData.triggerEvent,
      userId: actorUserId,
    };
    const { workflowDoc: pinnedWorkflowDoc, unavailableMessage } =
      await this.loadDelayedWorkflow(jobData, delayedExecution);
    if (!pinnedWorkflowDoc) {
      return this.failUnavailablePinnedExecution({
        errorMessage: unavailableMessage,
        executionId,
        organizationId: jobData.organizationId,
        startedAt: delayedExecution?.startedAt ?? new Date(),
        userId: triggerEvent.userId,
        workflowId,
      });
    }

    const workflowDoc: WorkflowDocument = {
      ...pinnedWorkflowDoc,
      userId: actorUserId,
    };
    const workflowLabel = this.documentService.getWorkflowLabel(workflowDoc);
    const existingExecution = await this.executionsService.getRuntimeState(
      executionId,
      jobData.organizationId,
    );
    // A delayed partial run resumes under the rule it started with: only the
    // selected nodes and the inputs upstream of them (#11075).
    const selectedNodeIds = readSelectedNodeIds(existingExecution?.metadata);
    const respectLocks = readRespectLocks(existingExecution?.metadata);
    const { workflow: executableWorkflow, skippedNodes } =
      prepareWorkflowRunGraph(
        this.engineAdapter,
        workflowDoc,
        triggerEvent.data,
        { selectedNodeIds },
      );
    await this.assertResumedAgentScope(
      existingExecution?.metadata,
      triggerEvent.userId,
      jobData.organizationId,
      workflowDoc.brandId,
    );

    const resumeStartedAt = existingExecution?.startedAt ?? new Date();
    try {
      const result = await this.graphRunner.executeNodeGraph(
        executableWorkflow,
        triggerEvent,
        executionId,
        {
          baselineEstimatedDurationMs:
            this.progressService.extractEstimatedDurationMs(
              existingExecution?.metadata,
            ),
          nodeOutputCache: jobData.nodeOutputCache,
          // The resumed run follows the lock rule the run it continues started
          // with (#11169).
          ...(skippedNodes.length
            ? { skippedVariationNodes: skippedNodes }
            : {}),
          respectLocks,
          // Without the selection the graph runner plans the whole workflow
          // and runs every node not yet completed, selected or not.
          selectedNodeIds,
          startedAt: resumeStartedAt,
          workflowLabel,
        },
      );
      const finalStatus = this.finalizer.mapRunResultToExecutionStatus(result);
      await this.finalizeResumedExecution({
        executionId,
        finalStatus,
        isSystemAction: existingExecution?.metadata?.isSystemAction === true,
        organizationId: jobData.organizationId,
        result,
        triggerEvent,
        workflowId,
        workflowLabel,
      });

      return {
        completedAt: result.completedAt,
        error: result.error,
        executionId,
        nodeResults: this.graphService.buildNodeSummaries(result, [
          ...executableWorkflow.nodes,
          ...skippedNodes,
        ]),
        startedAt: new Date(),
        status: finalStatus,
        totalCreditsUsed: result.totalCreditsUsed,
        workflowId,
      };
    } catch (error) {
      return this.failResumedExecution({
        emitSharedEvents: executableWorkflow.emitSharedEvents,
        error,
        executionId,
        organizationId: jobData.organizationId,
        startedAt: resumeStartedAt,
        userId: triggerEvent.userId,
        workflowId,
        workflowLabel,
      });
    }
  }

  @Traced()
  async executeWorkflowDocument(
    workflowDoc: WorkflowDocument,
    event: TriggerEvent,
    trigger: WorkflowExecutionTrigger,
    metadata?: Record<string, unknown>,
    existingExecutionId?: string,
    graphOptions?: { respectLocks?: boolean; selectedNodeIds?: string[] },
    idempotencyKey?: string,
  ): Promise<WorkflowExecutionResult> {
    const prepared = await this.prepareExecution({
      event,
      existingExecutionId,
      idempotencyKey,
      metadata,
      respectLocks: graphOptions?.respectLocks,
      selectedNodeIds: graphOptions?.selectedNodeIds,
      trigger,
      workflowDoc,
    });
    this.progressService.rememberEtaPlan(
      prepared.executionId,
      prepared.etaPlan,
    );

    try {
      const isStarted = await this.startExecution(prepared, event, trigger);
      if (!isStarted) {
        return this.buildSettledExecutionResult(prepared);
      }
      await assertNoRetiredWorkflowModels(
        this.prisma,
        prepared.organizationId,
        prepared.executableWorkflow.nodes.filter(
          (node) =>
            !graphOptions?.selectedNodeIds ||
            graphOptions.selectedNodeIds.includes(node.id),
        ),
      );
      const result = await this.graphRunner.executeNodeGraph(
        prepared.executableWorkflow,
        event,
        prepared.executionId,
        {
          ...(prepared.skippedNodes.length
            ? { skippedVariationNodes: prepared.skippedNodes }
            : {}),
          baselineEstimatedDurationMs: prepared.initialEta.estimatedDurationMs,
          respectLocks: graphOptions?.respectLocks,
          selectedNodeIds: graphOptions?.selectedNodeIds,
          startedAt: prepared.startedAt,
          workflowLabel: prepared.workflowLabel,
        },
      );
      const finalStatus = this.finalizer.mapRunResultToExecutionStatus(result);
      await this.finalizeRun(prepared, event, trigger, result, finalStatus);
      return this.buildExecutionResult(prepared, result, finalStatus);
    } catch (error) {
      await this.failRun(prepared, event, error);
      throw error;
    }
  }

  @Traced()
  private async prepareExecution(input: {
    event: TriggerEvent;
    existingExecutionId?: string;
    idempotencyKey?: string;
    metadata?: Record<string, unknown>;
    respectLocks?: boolean;
    selectedNodeIds?: string[];
    trigger: WorkflowExecutionTrigger;
    workflowDoc: WorkflowDocument;
  }): Promise<PreparedWorkflowExecution> {
    const workflowLabel = this.documentService.getWorkflowLabel(
      input.workflowDoc,
    );
    const workflowId = String(
      (input.workflowDoc as unknown as Record<string, unknown>).id ??
        (input.workflowDoc as unknown as { id: string }).id,
    );
    const startedAt = new Date();
    // A system action executes the hidden system-workflow mirror, a single
    // immutable row owned by the system principal and shared by every tenant.
    // The runtime document it is handed carries the *caller's* organizationId,
    // so tenant-scoped bookkeeping writes can never match that row — and they
    // should not: per-run state belongs on the execution record, not on a
    // definition other tenants are executing concurrently.
    const isSystemAction = input.metadata?.isSystemAction === true;
    const keepsWorkflowActive =
      input.trigger === WorkflowExecutionTrigger.SCHEDULED ||
      input.trigger === WorkflowExecutionTrigger.EVENT ||
      isSystemAction;
    const { workflow, skippedNodes } = prepareWorkflowRunGraph(
      this.engineAdapter,
      input.workflowDoc,
      input.event.data,
      { selectedNodeIds: input.selectedNodeIds },
    );
    let executableWorkflow = workflow;
    if (typeof input.metadata?.scheduledFireJobId === 'string') {
      executableWorkflow = {
        ...executableWorkflow,
        scheduledFireJobId: input.metadata.scheduledFireJobId,
      };
    }
    const etaPlan = precomputeWorkflowEtaPlan(
      executableWorkflow.nodes,
      executableWorkflow.edges,
    );
    const initialEta = applyWorkflowEtaProgress(etaPlan, {
      currentPhase: input.existingExecutionId ? 'Resuming' : 'Queued',
      startedAt,
    });
    const selection: WorkflowGenerationSelection = input.selectedNodeIds?.length
      ? {
          mode: 'partial',
          requestedNodeIds: input.selectedNodeIds,
          respectLocks: input.respectLocks === true,
        }
      : { mode: 'full', respectLocks: input.respectLocks === true };
    const executionId =
      input.existingExecutionId ??
      (
        await this.executionsService.createExecution(
          input.event.userId,
          input.event.organizationId,
          {
            admission: {
              selection,
              trigger: {
                data: input.event.data,
                platform: input.event.platform,
                type: input.event.type,
              },
            },
            costEstimate: await captureWorkflowCostEstimate(
              this.prisma,
              input.event.organizationId,
              executableWorkflow.nodes.filter(
                (node) =>
                  !input.selectedNodeIds ||
                  input.selectedNodeIds.includes(node.id),
              ),
              input.workflowDoc.brandId,
            ),
            estimatedDurationMs: initialEta.estimatedDurationMs,
            etaConfidence: initialEta.etaConfidence,
            etaCurrentPhase: initialEta.currentPhase,
            inputValues: input.event.data,
            idempotencyKey: input.idempotencyKey,
            metadata: {
              ...(input.metadata ??
                (input.trigger === WorkflowExecutionTrigger.EVENT
                  ? {
                      platform: input.event.platform,
                      triggerType: input.event.type,
                    }
                  : {})),
              ...(input.respectLocks === undefined
                ? {}
                : { respectLocks: input.respectLocks }),
            },
            remainingDurationMs: initialEta.remainingDurationMs,
            totalNodes: executableWorkflow.nodes.length + skippedNodes.length,
            trigger: input.trigger,
            workflowId,
            workflowVersionId: input.workflowDoc.versionId,
          },
        )
      ).id;
    if (input.existingExecutionId) {
      await this.executionsService.captureMissingCostEstimate(
        executionId,
        input.event.organizationId,
        executableWorkflow.nodes.filter(
          (node) =>
            !input.selectedNodeIds || input.selectedNodeIds.includes(node.id),
        ),
        input.workflowDoc.brandId,
      );
    }
    try {
      await this.admissionPlan?.fundExecution(
        executionId,
        input.event.organizationId,
      );
    } catch (error: unknown) {
      // The run row already exists: a refused admission must close it, or it
      // stays PENDING forever with no node results.
      await this.executionsService.completeExecution(
        executionId,
        input.event.organizationId,
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }
    return {
      skippedNodes,
      etaPlan,
      executableWorkflow,
      executionId,
      initialEta,
      isSystemAction,
      keepsWorkflowActive,
      organizationId: input.event.organizationId,
      startedAt,
      workflowId,
      workflowLabel,
    };
  }

  @Traced()
  private async startExecution(
    prepared: PreparedWorkflowExecution,
    event: TriggerEvent,
    trigger: WorkflowExecutionTrigger,
  ): Promise<boolean> {
    const started = await this.executionsService.startExecution(
      prepared.executionId,
      prepared.organizationId,
    );
    if (!started) {
      // Completed or cancelled between the caller's read and this start.
      this.logger.warn(
        `${this.logContext} execution is already settled; not starting it`,
        { executionId: prepared.executionId },
      );
      return false;
    }
    await this.progressService.publishWorkflowTaskUpdate({
      eta: prepared.initialEta,
      executionId: prepared.executionId,
      progress: 0,
      status: 'processing',
      userId: event.userId,
      workflowId: prepared.workflowId,
      workflowLabel: prepared.workflowLabel,
    });
    if (!prepared.isSystemAction) {
      await this.prisma.workflow.update({
        data: {
          ...(trigger !== WorkflowExecutionTrigger.SCHEDULED && {
            executionCount: { increment: 1 },
          }),
          lastExecutedAt: new Date(),
          status: prepared.keepsWorkflowActive
            ? WorkflowStatus.ACTIVE
            : WorkflowStatus.RUNNING,
        },
        where: scopedWhere(prepared.organizationId, {
          id: prepared.workflowId,
        }),
      });
    }
    if (prepared.executableWorkflow.emitSharedEvents !== false) {
      await this.progressService.emitEvent(
        prepared.workflowId,
        'started',
        {
          executionId: prepared.executionId,
          status: 'started',
        },
        prepared.organizationId,
      );
    }
    return true;
  }

  /**
   * The result for an execution that settled before it could start: no node
   * runs, no failure is recorded, and the caller sees the persisted outcome.
   */
  @Traced()
  private async buildSettledExecutionResult(
    prepared: PreparedWorkflowExecution,
  ): Promise<WorkflowExecutionResult> {
    const execution = await this.executionsService.findOne({
      id: prepared.executionId,
      organizationId: prepared.organizationId,
    });
    if (!execution) {
      throw new Error(`Execution ${prepared.executionId} not found`);
    }
    return {
      completedAt: execution.completedAt ?? new Date(),
      executionId: prepared.executionId,
      nodeResults: [],
      startedAt: execution.startedAt ?? prepared.startedAt,
      status:
        String(execution.status) === WorkflowExecutionStatus.COMPLETED
          ? WorkflowExecutionStatus.COMPLETED
          : WorkflowExecutionStatus.CANCELLED,
      totalCreditsUsed: execution.creditsUsed ?? 0,
      workflowId: prepared.workflowId,
    };
  }

  @Traced()
  private async finalizeRun(
    prepared: PreparedWorkflowExecution,
    event: TriggerEvent,
    trigger: WorkflowExecutionTrigger,
    result: ExecutionRunResult,
    finalStatus: WorkflowExecutionStatus,
  ): Promise<void> {
    if (finalStatus === WorkflowExecutionStatus.RUNNING) {
      if (prepared.executableWorkflow.emitSharedEvents !== false) {
        await this.progressService.emitEvent(
          prepared.workflowId,
          'delayed',
          {
            executionId: prepared.executionId,
            status: finalStatus,
          },
          prepared.organizationId,
        );
      }
      return;
    }
    const completedExecution = await this.finalizer.finalizeExecution({
      completedAt: new Date(),
      executionId: prepared.executionId,
      finalStatus,
      organizationId: prepared.organizationId,
      result,
      skipWorkflowStatusUpdate: prepared.isSystemAction,
      workflowId: prepared.workflowId,
      workflowStatus: prepared.keepsWorkflowActive
        ? WorkflowStatus.ACTIVE
        : finalStatus === WorkflowExecutionStatus.COMPLETED
          ? WorkflowStatus.COMPLETED
          : WorkflowStatus.FAILED,
    });
    this.progressService.clearEtaPlan(prepared.executionId);
    if (
      trigger === WorkflowExecutionTrigger.SCHEDULED &&
      finalStatus === WorkflowExecutionStatus.COMPLETED
    ) {
      await this.engineAdapter.applyScheduledDigestCharge(
        prepared.workflowId,
        this.graphService.buildNodeSummaries(result, [
          ...prepared.executableWorkflow.nodes,
          ...prepared.skippedNodes,
        ]),
      );
    }
    if (prepared.executableWorkflow.emitSharedEvents !== false) {
      await this.progressService.emitEvent(
        prepared.workflowId,
        finalStatus === WorkflowExecutionStatus.COMPLETED
          ? 'completed'
          : 'failed',
        { executionId: prepared.executionId, status: finalStatus },
        prepared.organizationId,
      );
    }
    await this.progressService.publishWorkflowTaskUpdate({
      error: result.error,
      eta: this.progressService.extractEtaFromMetadata(
        completedExecution?.metadata,
      ),
      executionId: prepared.executionId,
      progress: 100,
      resultId: prepared.executionId,
      status:
        finalStatus === WorkflowExecutionStatus.COMPLETED
          ? 'completed'
          : 'failed',
      userId: event.userId,
      workflowId: prepared.workflowId,
      workflowLabel: prepared.workflowLabel,
    });
  }

  private buildExecutionResult(
    prepared: PreparedWorkflowExecution,
    result: ExecutionRunResult,
    finalStatus: WorkflowExecutionStatus,
  ): WorkflowExecutionResult {
    const delayJobData = (result as unknown as Record<string, unknown>)
      ._delayJobData;
    return {
      completedAt: result.completedAt,
      error: result.error,
      executionId: prepared.executionId,
      nodeResults: this.graphService.buildNodeSummaries(result, [
        ...prepared.executableWorkflow.nodes,
        ...prepared.skippedNodes,
      ]),
      startedAt: prepared.startedAt,
      status: finalStatus,
      totalCreditsUsed: result.totalCreditsUsed,
      workflowId: prepared.workflowId,
      ...(delayJobData ? { _delayJobData: delayJobData } : {}),
    } as WorkflowExecutionResult;
  }

  @Traced()
  private async failRun(
    prepared: PreparedWorkflowExecution,
    event: TriggerEvent,
    error: unknown,
  ): Promise<void> {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const failedExecution = await this.executionsService.completeExecution(
      prepared.executionId,
      prepared.organizationId,
      errorMessage,
    );
    await this.settleClipChainHoldSafely({
      actorUserId: event.userId,
      executionId: prepared.executionId,
      organizationId: prepared.organizationId,
      workflowId: prepared.workflowId,
    });
    if (!prepared.isSystemAction) {
      // Bookkeeping must never replace the failure the caller is about to see:
      // a throw here would surface as the run's error and hide the real cause.
      try {
        await settleWorkflowStatus(this.prisma, {
          data: {
            status: prepared.keepsWorkflowActive
              ? WorkflowStatus.ACTIVE
              : WorkflowStatus.FAILED,
          },
          executionId: prepared.executionId,
          organizationId: prepared.organizationId,
          workflowId: prepared.workflowId,
        });
      } catch (bookkeepingError: unknown) {
        this.logger.error(
          `Failed to mark workflow ${prepared.workflowId} failed after execution ${prepared.executionId}`,
          bookkeepingError,
          this.logContext,
        );
      }
    }
    if (prepared.executableWorkflow.emitSharedEvents !== false) {
      await this.progressService.emitEvent(
        prepared.workflowId,
        'error',
        {
          error: errorMessage,
          executionId: prepared.executionId,
        },
        prepared.organizationId,
      );
    }
    await this.progressService.publishWorkflowTaskUpdate({
      error: errorMessage,
      eta: this.progressService.extractEtaFromMetadata(
        failedExecution?.metadata,
      ),
      executionId: prepared.executionId,
      progress: 100,
      resultId: prepared.executionId,
      status: 'failed',
      userId: event.userId,
      workflowId: prepared.workflowId,
      workflowLabel: prepared.workflowLabel,
    });
  }

  @Traced()
  private async loadDelayedWorkflow(
    jobData: DelayResumeJobData,
    delayedExecution: Awaited<ReturnType<WorkflowExecutionsService['findOne']>>,
  ): Promise<{
    workflowDoc: WorkflowDocument | null;
    unavailableMessage: string;
  }> {
    let unavailableMessage = `Workflow ${jobData.workflowId} not found for delay resume`;
    if (!delayedExecution) {
      return { unavailableMessage, workflowDoc: null };
    }
    try {
      const workflowDoc = await this.documentService.findPinnedWorkflow(
        jobData.workflowId,
        delayedExecution.workflowVersionId,
        jobData.organizationId,
        delayedExecution.userId,
      );
      return { unavailableMessage, workflowDoc };
    } catch (error) {
      if (!(error instanceof RetiredWorkflowExecutionError)) {
        throw error;
      }
      unavailableMessage = error.message;
      return { unavailableMessage, workflowDoc: null };
    }
  }

  @Traced()
  private async assertResumedAgentScope(
    metadata: Record<string, unknown> | undefined,
    userId: string,
    organizationId: string,
    workflowBrandId: string | null | undefined,
  ): Promise<void> {
    const scope = this.readPersistedAgentScope(
      metadata,
      userId,
      organizationId,
    );
    if (!scope) {
      return;
    }
    if (!this.agentScopeContextService) {
      throw new Error(
        'Agent scope validator is unavailable for delayed workflow execution.',
      );
    }
    await this.agentScopeContextService.assertConsequentialBoundary(
      scope,
      'workflow',
    );
    this.agentScopeContextService.assertResourceBrand(
      scope,
      workflowBrandId,
      'workflow',
    );
  }

  @Traced()
  private async finalizeResumedExecution(input: {
    executionId: string;
    finalStatus: WorkflowExecutionStatus;
    isSystemAction: boolean;
    organizationId: string;
    result: ExecutionRunResult;
    triggerEvent: TriggerEvent;
    workflowId: string;
    workflowLabel: string;
  }): Promise<void> {
    if (input.finalStatus === WorkflowExecutionStatus.RUNNING) {
      return;
    }
    const completedExecution = await this.finalizer.finalizeExecution({
      completedAt: new Date(),
      executionId: input.executionId,
      finalStatus: input.finalStatus,
      organizationId: input.organizationId,
      result: input.result,
      skipWorkflowStatusUpdate: input.isSystemAction,
      workflowId: input.workflowId,
      workflowStatus:
        input.finalStatus === WorkflowExecutionStatus.COMPLETED
          ? WorkflowStatus.COMPLETED
          : WorkflowStatus.FAILED,
    });
    this.progressService.clearEtaPlan(input.executionId);
    await this.progressService.publishWorkflowStatus(
      input.workflowId,
      input.finalStatus === WorkflowExecutionStatus.COMPLETED
        ? 'completed'
        : 'failed',
      input.triggerEvent.userId,
      {
        error:
          input.finalStatus === WorkflowExecutionStatus.FAILED
            ? input.result.error
            : undefined,
        workflowLabel: input.workflowLabel,
      },
    );
    await this.progressService.publishWorkflowTaskUpdate({
      error: input.result.error,
      eta: this.progressService.extractEtaFromMetadata(
        completedExecution?.metadata,
      ),
      executionId: input.executionId,
      progress: 100,
      resultId: input.executionId,
      status:
        input.finalStatus === WorkflowExecutionStatus.COMPLETED
          ? 'completed'
          : 'failed',
      userId: input.triggerEvent.userId,
      workflowId: input.workflowId,
      workflowLabel: input.workflowLabel,
    });
  }

  /**
   * A delay-resumed execution has no `PreparedWorkflowExecution` (it never
   * re-enters `prepareExecution`), so this mirrors `failRun`'s terminal-state
   * side effects directly from the job data instead. Unlike `executeWorkflowDocument`,
   * this never rethrows: the BullMQ delay-resume processor awaits a resolved
   * `WorkflowExecutionResult` (see `failUnavailablePinnedExecution`), and an
   * uncaught throw here is exactly what stranded the execution `running`
   * forever (#4307).
   */
  @Traced()
  private async failResumedExecution(input: {
    emitSharedEvents?: boolean;
    error: unknown;
    executionId: string;
    organizationId: string;
    startedAt: Date;
    userId: string;
    workflowId: string;
    workflowLabel: string;
  }): Promise<WorkflowExecutionResult> {
    const errorMessage =
      input.error instanceof Error ? input.error.message : String(input.error);
    this.logger.error(`${this.logContext} delay-resumed execution failed`, {
      error: errorMessage,
      executionId: input.executionId,
      workflowId: input.workflowId,
    });
    const failedExecution = await this.executionsService.completeExecution(
      input.executionId,
      input.organizationId,
      errorMessage,
    );
    const totalCreditsUsed = await this.settleClipChainHoldSafely({
      actorUserId: input.userId,
      executionId: input.executionId,
      organizationId: input.organizationId,
      workflowId: input.workflowId,
    });
    await settleWorkflowStatus(this.prisma, {
      data: { status: WorkflowStatus.FAILED },
      executionId: input.executionId,
      organizationId: input.organizationId,
      workflowId: input.workflowId,
    });
    if (input.emitSharedEvents !== false) {
      await this.progressService.emitEvent(
        input.workflowId,
        'error',
        {
          error: errorMessage,
          executionId: input.executionId,
        },
        input.organizationId,
      );
    }
    await this.progressService.publishWorkflowTaskUpdate({
      error: errorMessage,
      eta: this.progressService.extractEtaFromMetadata(
        failedExecution?.metadata,
      ),
      executionId: input.executionId,
      progress: 100,
      resultId: input.executionId,
      status: 'failed',
      userId: input.userId,
      workflowId: input.workflowId,
      workflowLabel: input.workflowLabel,
    });
    return {
      completedAt: new Date(),
      error: errorMessage,
      executionId: input.executionId,
      nodeResults: [],
      startedAt: input.startedAt,
      status: WorkflowExecutionStatus.FAILED,
      totalCreditsUsed,
      workflowId: input.workflowId,
    };
  }

  private readPersistedAgentScope(
    metadata: Record<string, unknown> | undefined,
    userId: string,
    organizationId: string,
  ): ValidatedAgentScope | undefined {
    const value = metadata?.agentScope;
    if (value === undefined) return undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Delayed workflow has invalid durable agent scope.');
    }
    const scope = value as Record<string, unknown>;
    const source = scope.source;
    const brandId = scope.brandId;
    if (
      typeof scope.threadId !== 'string' ||
      typeof scope.contextVersion !== 'number' ||
      !Number.isInteger(scope.contextVersion) ||
      scope.contextVersion < 1 ||
      scope.organizationId !== organizationId ||
      typeof scope.isLegacyFallback !== 'boolean' ||
      (brandId !== undefined && typeof brandId !== 'string') ||
      ![
        'explicit',
        'thread_created',
        'legacy_execution_policy',
        'legacy_message_history',
        'legacy_organization_only',
      ].includes(String(source))
    ) {
      throw new Error('Delayed workflow has invalid durable agent scope.');
    }
    return {
      brandId: typeof brandId === 'string' ? brandId : undefined,
      contextVersion: scope.contextVersion,
      isLegacyFallback: scope.isLegacyFallback,
      isVersionExplicit: true,
      organizationId,
      provenanceId:
        typeof scope.provenanceId === 'string' ? scope.provenanceId : undefined,
      source: source as ValidatedAgentScope['source'],
      threadId: scope.threadId,
      userId,
    };
  }

  @Traced()
  async failUnavailablePinnedExecution(input: {
    errorMessage: string;
    executionId: string;
    organizationId: string;
    startedAt: Date;
    userId: string;
    workflowId: string;
  }): Promise<WorkflowExecutionResult> {
    const failedExecution = await this.executionsService.completeExecution(
      input.executionId,
      input.organizationId,
      input.errorMessage,
    );
    const totalCreditsUsed = await this.settleClipChainHoldSafely({
      actorUserId: input.userId,
      executionId: input.executionId,
      organizationId: input.organizationId,
      workflowId: input.workflowId,
    });
    await this.progressService.publishWorkflowTaskUpdate({
      error: input.errorMessage,
      eta: this.progressService.extractEtaFromMetadata(
        failedExecution?.metadata,
      ),
      executionId: input.executionId,
      progress: 100,
      resultId: input.executionId,
      status: 'failed',
      userId: input.userId,
      workflowId: input.workflowId,
      workflowLabel: input.workflowId,
    });
    return {
      completedAt: new Date(),
      error: input.errorMessage,
      executionId: input.executionId,
      nodeResults: [],
      startedAt: input.startedAt,
      status: WorkflowExecutionStatus.FAILED,
      totalCreditsUsed,
      workflowId: input.workflowId,
    };
  }

  @Traced()
  private async settleClipChainHoldSafely(input: {
    actorUserId: string;
    executionId: string;
    organizationId: string;
    workflowId: string;
  }): Promise<number> {
    try {
      const totalCreditsUsed = await sumPersistedNodeCredits(
        this.prisma,
        input.executionId,
        input.organizationId,
      );
      await this.finalizer.settleClipChainReservationForWorkflow({
        actorUserId: input.actorUserId,
        organizationId: input.organizationId,
        totalCreditsUsed,
        workflowId: input.workflowId,
      });
      return totalCreditsUsed;
    } catch (error: unknown) {
      this.logger.error(
        `${this.logContext} clip-chain reservation settlement failed`,
        error,
      );
      return 0;
    }
  }
}
