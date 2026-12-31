import { AgentCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import { WorkflowGenerationBillingService } from '@api/collections/credits/services/workflow-generation-billing.service';
import { VideoGenerationCreditsService } from '@api/collections/videos/services/video-generation-credits.service';
import type { WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import { countsTowardStrategy } from '@api/collections/workflow-executions/services/strategy-run-retry.util';
import {
  type PendingReviewGateExecution,
  WorkflowExecutionsService,
} from '@api/collections/workflow-executions/services/workflow-executions.service';
import type { WorkflowDocument } from '@api/collections/workflows/schemas/workflow.schema';
import { ReviewGateNotificationService } from '@api/collections/workflows/services/review-gate-notification.service';
import { WorkflowArtifactLifecycleService } from '@api/collections/workflows/services/workflow-artifact-lifecycle.service';
import { WorkflowDelayResumeService } from '@api/collections/workflows/services/workflow-delay-resume.service';
import { WorkflowEngineAdapterService } from '@api/collections/workflows/services/workflow-engine-adapter.service';
import { WorkflowExecutionFinalizerService } from '@api/collections/workflows/services/workflow-execution-finalizer.service';
import { WorkflowExecutionGraphService } from '@api/collections/workflows/services/workflow-execution-graph.service';
import { WorkflowExecutionProgressService } from '@api/collections/workflows/services/workflow-execution-progress.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { WorkflowExecutionRunnerService } from '@api/collections/workflows/services/workflow-execution-runner.service';
import {
  EXECUTABLE_WORKFLOW_SELECT,
  type ExecutableWorkflowRow,
} from '@api/collections/workflows/services/workflow-executor.constants';
import type {
  DelayResumeJobData,
  ReviewGateApprovalResult,
  ReviewGateTimeoutResolution,
  TriggerEvent,
  WorkflowExecutionResult,
} from '@api/collections/workflows/services/workflow-executor.types';
import {
  RetiredWorkflowExecutionError,
  WorkflowExecutorDocumentService,
} from '@api/collections/workflows/services/workflow-executor-document.service';
import { WorkflowGenerationAdmissionPlanService } from '@api/collections/workflows/services/workflow-generation-admission-plan.service';
import { WorkflowNodeClaimService } from '@api/collections/workflows/services/workflow-node-claim.service';
import { WorkflowNodeContinuationService } from '@api/collections/workflows/services/workflow-node-continuation.service';
import { WorkflowNodeGraphRunnerService } from '@api/collections/workflows/services/workflow-node-graph-runner.service';
import { WorkflowNodeProgressTrackerService } from '@api/collections/workflows/services/workflow-node-progress-tracker.service';
import {
  requireRecordedWorkflowActor,
  WorkflowActorMembershipVerifier,
} from '@api/collections/workflows/services/workflow-resume-actor.util';
import { WorkflowReviewGateService } from '@api/collections/workflows/services/workflow-review-gate.service';
import { WorkflowReviewGateFeedbackService } from '@api/collections/workflows/services/workflow-review-gate-feedback.service';
import { withInnerStepIds } from '@api/collections/workflows/utils/inner-workflow-steps.util';
import { readStoredTriggerEvent } from '@api/collections/workflows/utils/workflow-persisted-run-options.util';
import {
  AgentScopeContextService,
  resolveNestedActionOrigin,
  runWithActionOrigin,
  scopedWhere,
} from '@api/index';
import { FilesPresignedRefreshService } from '@api/services/files-microservice/client/files-presigned-refresh.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { findOrThrow } from '@api/shared/utils/find-or-throw/find-or-throw.util';
import {
  ActionOrigin,
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import type { ValidatedAgentScope } from '@genfeedai/contracts/interfaces';
import { toAgentScopeMetadata } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import {
  isAvatarClaimAbort,
  reconcileAvatarClaimAbort,
} from './workflow-claim-reconciliation.util';

export {
  EXECUTABLE_WORKFLOW_SELECT,
  type ExecutableWorkflowRow,
} from '@api/collections/workflows/services/workflow-executor.constants';
export type {
  DelayResumeJobData,
  ReviewGateApprovalResult,
  TriggerEvent,
  WorkflowExecutionResult,
} from '@api/collections/workflows/services/workflow-executor.types';

/**
 * Public workflow execution façade.
 *
 * The execution internals are split into API-local runtime services so the
 * public API remains stable while graph traversal, review gates, progress/ETA,
 * and finalization stay testable in isolation.
 */
@Traced()
@Injectable()
export class WorkflowExecutorService {
  private readonly logContext = 'WorkflowExecutorService';
  private readonly documentService: WorkflowExecutorDocumentService;
  private readonly graphService: WorkflowExecutionGraphService;
  private readonly progressService: WorkflowExecutionProgressService;
  private readonly finalizer: WorkflowExecutionFinalizerService;
  private readonly reviewGateService: WorkflowReviewGateService;
  private readonly actorMembership: WorkflowActorMembershipVerifier;
  private readonly nodeProgressTracker: WorkflowNodeProgressTrackerService;
  private readonly graphRunner: WorkflowNodeGraphRunnerService;
  private readonly durableClaims: WorkflowNodeClaimService;
  private readonly executionRunner: WorkflowExecutionRunnerService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly engineAdapter: WorkflowEngineAdapterService,
    private readonly executionsService: WorkflowExecutionsService,
    queueService: WorkflowExecutionQueueService,
    @Optional()
    private readonly websocketService?: NotificationsPublisherService,
    @Optional()
    private readonly reviewGateNotifier?: ReviewGateNotificationService,
    @Optional()
    private readonly agentScopeContextService?: AgentScopeContextService,
    @Optional()
    private readonly artifactLifecycleService?: WorkflowArtifactLifecycleService,
    @Optional()
    private readonly nodeContinuationService?: WorkflowNodeContinuationService,
    @Optional()
    private readonly videoGenerationCreditsService?: VideoGenerationCreditsService,
    @Optional()
    private readonly generationBilling?: WorkflowGenerationBillingService,
    @Optional()
    private readonly admissionPlan?: WorkflowGenerationAdmissionPlanService,
    @Optional()
    private readonly reviewGateFeedback?: WorkflowReviewGateFeedbackService,
    @Optional()
    presignedRefresh?: FilesPresignedRefreshService,
  ) {
    this.documentService = new WorkflowExecutorDocumentService(this.prisma);
    this.graphService = new WorkflowExecutionGraphService();
    this.progressService = new WorkflowExecutionProgressService(
      this.executionsService,
      this.logger,
      this.websocketService,
    );
    this.finalizer = new WorkflowExecutionFinalizerService(
      this.prisma,
      this.executionsService,
      this.graphService,
      this.websocketService,
      this.logger,
      this.artifactLifecycleService,
      this.videoGenerationCreditsService,
    );
    this.actorMembership = new WorkflowActorMembershipVerifier(this.prisma);
    this.reviewGateService = new WorkflowReviewGateService(
      this.engineAdapter,
      this.executionsService,
      this.documentService,
      this.graphService,
      this.progressService,
      this.finalizer,
      this.actorMembership,
      this.reviewGateNotifier,
      (input) =>
        this.graphRunner.executeNodeGraph(
          input.workflow,
          input.triggerEvent,
          input.executionId,
          {
            nodeOutputCache: input.nodeOutputCache,
            startedAt: input.startedAt,
            workflowLabel: input.workflowLabel,
          },
        ),
      presignedRefresh ? (urls) => presignedRefresh.refresh(urls) : undefined,
      (executionId, organizationId) =>
        this.renewFunding(executionId, organizationId),
    );
    this.nodeProgressTracker = new WorkflowNodeProgressTrackerService(
      this.progressService,
    );
    this.durableClaims = new WorkflowNodeClaimService(this.prisma, this.logger);
    this.graphRunner = new WorkflowNodeGraphRunnerService(
      this.engineAdapter,
      this.graphService,
      this.progressService,
      this.nodeProgressTracker,
      this.reviewGateService,
      this.executionsService,
      this.durableClaims,
      this.nodeContinuationService,
      this.generationBilling,
      new WorkflowDelayResumeService(queueService, this.logger),
    );
    this.executionRunner = new WorkflowExecutionRunnerService(
      this.prisma,
      this.logger,
      this.engineAdapter,
      this.executionsService,
      this.documentService,
      this.graphService,
      this.progressService,
      this.finalizer,
      this.graphRunner,
      this.agentScopeContextService,
      this.admissionPlan,
      (executionId, organizationId) =>
        this.renewFunding(executionId, organizationId),
    );
  }

  private async renewFunding(
    executionId: string,
    organizationId: string,
  ): Promise<void> {
    await this.generationBilling?.renewAdmission(executionId, organizationId);
  }

  /**
   * @param options.idempotencyKeyPrefix identifies the queued delivery: a
   * redelivery finds the run it already created for each workflow and continues
   * it instead of starting another.
   */
  async handleTriggerEvent(
    event: TriggerEvent,
    options: { idempotencyKeyPrefix?: string } = {},
  ): Promise<WorkflowExecutionResult[]> {
    this.logger.log(`${this.logContext} handling trigger event`, {
      organizationId: event.organizationId,
      platform: event.platform,
      type: event.type,
    });

    const matchingWorkflows =
      await this.documentService.findMatchingWorkflows(event);

    if (matchingWorkflows.length === 0) {
      this.logger.debug(
        `${this.logContext} no matching workflows for trigger`,
        {
          organizationId: event.organizationId,
          type: event.type,
        },
      );
      return [];
    }

    this.logger.log(
      `${this.logContext} found ${matchingWorkflows.length} matching workflow(s)`,
      {
        workflowIds: matchingWorkflows.map((workflow) =>
          String(
            (workflow as unknown as Record<string, unknown>).id ??
              (workflow as unknown as { id: string }).id,
          ),
        ),
      },
    );

    const results: WorkflowExecutionResult[] = [];

    for (const workflow of matchingWorkflows) {
      const workflowId = String(
        (workflow as unknown as Record<string, unknown>).id ??
          (workflow as unknown as { id: string }).id,
      );
      try {
        results.push(
          await this.executeTriggeredWorkflow(
            workflow,
            event,
            options.idempotencyKeyPrefix
              ? `${options.idempotencyKeyPrefix}:${workflowId}`
              : undefined,
          ),
        );
      } catch (error) {
        this.logger.error(
          `${this.logContext} workflow execution failed`,
          error,
          { workflowId },
        );

        results.push({
          completedAt: new Date(),
          error: error instanceof Error ? error.message : String(error),
          executionId: '',
          nodeResults: [],
          startedAt: new Date(),
          status: WorkflowExecutionStatus.FAILED,
          totalCreditsUsed: 0,
          workflowId,
        });
      }
    }

    return results;
  }

  /**
   * Continue (or no-op) an existing execution on BullMQ job retry (#2359).
   *
   * - COMPLETED → return terminal result without re-running nodes
   * - FAILED / RUNNING / PENDING → re-enter the graph on the **same**
   *   executionId so durable claims + hydrated nodeResults skip completed
   *   side-effect nodes instead of spawning a new execution
   */
  async continueExistingExecution(
    executionId: string,
    event: TriggerEvent,
  ): Promise<WorkflowExecutionResult> {
    const execution = await this.executionsService.findOne({
      id: executionId,
      organizationId: event.organizationId,
    });

    if (!execution) {
      this.logger.warn(
        `${this.logContext} continueExistingExecution: execution missing`,
        { executionId, organizationId: event.organizationId },
      );
      return {
        completedAt: new Date(),
        error: `Execution ${executionId} not found`,
        executionId,
        nodeResults: [],
        startedAt: new Date(),
        status: WorkflowExecutionStatus.FAILED,
        totalCreditsUsed: 0,
        workflowId: '',
      };
    }

    const workflowId = String(execution.workflowId ?? '');
    const status = String(execution.status);

    // Terminal executions must not re-enter the graph — durable claims already
    // settled side effects; re-running would either busy-skip forever or
    // re-fire publish/DM/credit nodes when claims are missing.
    if (
      status === WorkflowExecutionStatus.COMPLETED ||
      status === WorkflowExecutionStatus.CANCELLED
    ) {
      return this.storedExecutionResult(execution, status);
    }

    const actorUserId = requireRecordedWorkflowActor(
      executionId,
      execution.userId,
    );
    const refusal = await this.actorMembership.findResumeRefusal(
      execution,
      event.organizationId,
      actorUserId,
    );
    if (refusal) {
      return this.failUnresumableExecution({
        errorMessage: refusal,
        executionId,
        organizationId: event.organizationId,
        startedAt: execution.startedAt ?? new Date(),
        userId: actorUserId,
        workflowId,
      });
    }
    const resumeEvent: TriggerEvent = { ...event, userId: actorUserId };
    let normalizedWorkflow: WorkflowDocument | null;
    try {
      normalizedWorkflow = await this.documentService.findPinnedWorkflow(
        workflowId,
        execution.workflowVersionId,
        event.organizationId,
        actorUserId,
      );
    } catch (error) {
      if (error instanceof RetiredWorkflowExecutionError) {
        return this.failUnresumableExecution({
          errorMessage: error.message,
          executionId,
          organizationId: event.organizationId,
          startedAt: execution.startedAt ?? new Date(),
          userId: actorUserId,
          workflowId,
        });
      }
      throw error;
    }
    if (!normalizedWorkflow) {
      return this.failUnresumableExecution({
        errorMessage: `Workflow version ${execution.workflowVersionId} not found for execution ${executionId}`,
        executionId,
        organizationId: event.organizationId,
        startedAt: execution.startedAt ?? new Date(),
        userId: actorUserId,
        workflowId,
      });
    }

    if (isAvatarClaimAbort(execution)) {
      const completed = await reconcileAvatarClaimAbort(
        this.prisma,
        execution,
        normalizedWorkflow.nodes,
      );
      return this.storedExecutionResult(
        completed ? { ...execution, completedAt: new Date() } : execution,
        completed
          ? WorkflowExecutionStatus.COMPLETED
          : WorkflowExecutionStatus.FAILED,
      );
    }

    // A continuation cannot change the branches admitted on the run.
    if (
      normalizedWorkflow.nodes.some(
        (node) => typeof node.data?.config?.variationIndex === 'number',
      )
    ) {
      resumeEvent.data = {
        ...resumeEvent.data,
        variations: execution.inputValues?.variations,
      };
    }
    if (status === WorkflowExecutionStatus.FAILED) {
      await this.generationBilling?.recordResume(
        executionId,
        event.organizationId,
        event.type === 'resume',
      );
    }
    const continueRun = () =>
      this.executeWorkflowDocumentWithActionOrigin(
        { ...normalizedWorkflow, userId: actorUserId },
        resumeEvent,
        (execution.trigger as WorkflowExecutionTrigger | null) ??
          WorkflowExecutionTrigger.EVENT,
        {
          ...(execution.metadata ?? {}),
          continuedFromExecutionId: executionId,
        },
        executionId,
      );
    return status === WorkflowExecutionStatus.FAILED &&
      countsTowardStrategy(execution)
      ? this.retryStrategyRun(execution, event, continueRun)
      : continueRun();
  }

  /**
   * Restarting a failed run of an agent strategy spends like starting one, so
   * the strategy's credit limits decide first. A person who asked for it gets
   * the refusal; a queue delivery leaves the run failed as it was.
   */
  private async retryStrategyRun(
    execution: WorkflowExecutionDocument,
    event: TriggerEvent,
    continueRun: () => Promise<WorkflowExecutionResult>,
  ): Promise<WorkflowExecutionResult> {
    try {
      const isReopened = await this.executionsService.reopenStrategyRun(
        event.organizationId,
        execution.id,
      );
      if (!isReopened)
        return this.storedExecutionResult(
          execution,
          WorkflowExecutionStatus.RUNNING,
        );
    } catch (error: unknown) {
      if (!(error instanceof AgentCreditLimitError) || event.type === 'resume')
        throw error;
      this.logger.warn(`${this.logContext} strategy run not retried`, {
        executionId: execution.id,
        organizationId: event.organizationId,
        reason: error.message,
      });
      return this.storedExecutionResult(
        execution,
        WorkflowExecutionStatus.FAILED,
      );
    }
    try {
      return await continueRun();
    } catch (error: unknown) {
      // The run is already open. A failure before its first step must close it,
      // or its budget stays held; a run that closed itself is left alone.
      await this.executionsService.completeExecution(
        execution.id,
        event.organizationId,
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }
  }

  private storedExecutionResult(
    execution: WorkflowExecutionDocument,
    status: WorkflowExecutionStatus,
  ): WorkflowExecutionResult {
    return {
      completedAt: execution.completedAt ?? new Date(),
      error:
        status === WorkflowExecutionStatus.FAILED
          ? (execution.error ?? undefined)
          : undefined,
      executionId: execution.id,
      nodeResults: execution.nodeResults.map((nodeResult) => ({
        completedAt: nodeResult.completedAt ?? undefined,
        creditsUsed: nodeResult.creditsUsed ?? 0,
        error: nodeResult.error ?? undefined,
        nodeId: nodeResult.nodeId,
        nodeType: nodeResult.nodeType,
        output: nodeResult.output,
        retryCount: nodeResult.retryCount ?? 0,
        startedAt: nodeResult.startedAt ?? undefined,
        status: nodeResult.status,
      })),
      startedAt: execution.startedAt ?? new Date(),
      status,
      totalCreditsUsed: execution.creditsUsed ?? 0,
      workflowId: execution.workflowId,
    };
  }

  async continueProviderCallbackExecution(input: {
    executionId: string;
    organizationId: string;
    workflowVersionId: string;
  }): Promise<WorkflowExecutionResult> {
    const execution = await this.executionsService.findOne({
      id: input.executionId,
      isDeleted: false,
      organizationId: input.organizationId,
    });
    if (!execution || execution.workflowVersionId !== input.workflowVersionId) {
      throw new Error(
        `Provider continuation execution ${input.executionId} does not match its immutable workflow version`,
      );
    }

    return this.continueExistingExecution(
      input.executionId,
      readStoredTriggerEvent(execution, 'provider-callback'),
    );
  }

  async executeTriggeredWorkflow(
    workflowDoc: WorkflowDocument,
    event: TriggerEvent,
    idempotencyKey?: string,
  ): Promise<WorkflowExecutionResult> {
    return (
      (await this.continueKeyedExecution(event, idempotencyKey)) ??
      this.executeWorkflowDocument(
        workflowDoc,
        event,
        WorkflowExecutionTrigger.EVENT,
        undefined,
        undefined,
        idempotencyKey,
      )
    );
  }

  /**
   * The run already recorded under this key, resumed if it is unfinished. Two
   * deliveries racing past this check converge on one row through the unique
   * (organizationId, idempotencyKey) constraint.
   */
  private async continueKeyedExecution(
    event: TriggerEvent,
    idempotencyKey: string | undefined,
  ): Promise<WorkflowExecutionResult | null> {
    if (!idempotencyKey) return null;
    const existing = await this.executionsService.findOneSelect(
      {
        idempotencyKey,
        isDeleted: false,
        organizationId: event.organizationId,
      },
      { id: true },
    );
    return existing ? this.continueExistingExecution(existing.id, event) : null;
  }

  async executeManualWorkflow(
    workflowId: string,
    userId: string,
    organizationId: string,
    inputValues: Record<string, unknown> = {},
    metadata?: Record<string, unknown>,
    trigger: WorkflowExecutionTrigger = WorkflowExecutionTrigger.MANUAL,
    agentScope?: ValidatedAgentScope,
    idempotencyKey?: string,
  ): Promise<WorkflowExecutionResult> {
    if (agentScope) {
      if (!this.agentScopeContextService) {
        throw new Error(
          'Agent scope validator is unavailable for workflow execution.',
        );
      }
      await this.agentScopeContextService.assertConsequentialBoundary(
        agentScope,
        'workflow',
      );
    }

    // A redelivered request carries the key of a run that already exists:
    // report that run instead of starting (or re-entering) another.
    if (idempotencyKey) {
      const existing = await this.executionsService.findOneSelect(
        { idempotencyKey, isDeleted: false, organizationId },
        {
          completedAt: true,
          creditsUsed: true,
          id: true,
          startedAt: true,
          status: true,
          workflowId: true,
        },
      );
      if (existing) {
        return {
          completedAt: existing.completedAt ?? undefined,
          executionId: existing.id,
          nodeResults: [],
          startedAt: existing.startedAt ?? new Date(),
          status: existing.status as WorkflowExecutionStatus,
          totalCreditsUsed: existing.creditsUsed ?? 0,
          workflowId: String(existing.workflowId ?? workflowId),
        };
      }
    }

    const workflowDoc = await findOrThrow(
      this.prisma.workflow,
      {
        select: EXECUTABLE_WORKFLOW_SELECT,
        where: scopedWhere(organizationId, { id: workflowId }),
      },
      'Workflow',
      workflowId,
    );

    if (agentScope) {
      this.agentScopeContextService?.assertResourceBrand(
        agentScope,
        workflowDoc.brandId,
        'workflow',
      );
    }

    return this.executeManualWorkflowDocument(
      this.documentService.normalizeWorkflowDocument(workflowDoc),
      userId,
      organizationId,
      inputValues,
      agentScope
        ? { ...metadata, agentScope: toAgentScopeMetadata(agentScope) }
        : metadata,
      trigger,
      idempotencyKey,
    );
  }

  async executePinnedManualWorkflow(
    workflowId: string,
    workflowVersionId: string,
    userId: string,
    organizationId: string,
    inputValues: Record<string, unknown> = {},
    metadata?: Record<string, unknown>,
    idempotencyKey?: string,
  ): Promise<{
    execution: WorkflowExecutionResult;
    workflowLabel: string;
  }> {
    let workflowDoc: WorkflowDocument | null;
    try {
      workflowDoc = await this.documentService.findPinnedWorkflow(
        workflowId,
        workflowVersionId,
        organizationId,
        userId,
      );
    } catch (error) {
      if (error instanceof RetiredWorkflowExecutionError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
    if (!workflowDoc) {
      throw new Error(
        `Workflow ${workflowId} version ${workflowVersionId} is unavailable in organization ${organizationId}`,
      );
    }

    return {
      execution: await this.executeManualWorkflowDocument(
        workflowDoc,
        userId,
        organizationId,
        inputValues,
        metadata,
        WorkflowExecutionTrigger.API,
        idempotencyKey,
      ),
      workflowLabel: this.documentService.getWorkflowLabel(workflowDoc),
    };
  }

  async executeManualWorkflowDocument(
    workflowDoc: WorkflowDocument | ExecutableWorkflowRow,
    userId: string,
    organizationId: string,
    inputValues: Record<string, unknown> = {},
    metadata?: Record<string, unknown>,
    trigger: WorkflowExecutionTrigger = WorkflowExecutionTrigger.MANUAL,
    idempotencyKey?: string,
  ): Promise<WorkflowExecutionResult> {
    const event: TriggerEvent = {
      data: inputValues,
      organizationId,
      platform: 'manual',
      type: 'manual',
      userId,
    };
    return (
      (await this.continueKeyedExecution(event, idempotencyKey)) ??
      this.executeWorkflowDocument(
        this.documentService.normalizeWorkflowDocument(workflowDoc),
        event,
        trigger,
        metadata,
        undefined,
        idempotencyKey,
      )
    );
  }

  async executePartialWorkflowDocument(
    workflowDoc: WorkflowDocument | ExecutableWorkflowRow,
    userId: string,
    organizationId: string,
    nodeIds: string[],
    respectLocks = true,
    inputValues: Record<string, unknown> = {},
    agentScope?: ValidatedAgentScope,
  ): Promise<WorkflowExecutionResult> {
    if (agentScope) {
      if (!this.agentScopeContextService)
        throw new Error(
          'Agent scope validator is unavailable for workflow execution.',
        );
      await this.agentScopeContextService.assertConsequentialBoundary(
        agentScope,
        'workflow',
      );
      this.agentScopeContextService.assertResourceBrand(
        agentScope,
        workflowDoc.brandId,
        'workflow',
      );
    }
    const normalized =
      this.documentService.normalizeWorkflowDocument(workflowDoc);
    const knownIds = new Set(normalized.nodes.map((node) => node.id));
    if (!nodeIds.length || nodeIds.some((id) => !knownIds.has(id))) {
      throw new Error('Partial execution requires existing workflow node IDs');
    }
    const selectedNodeIds = withInnerStepIds(normalized, inputValues, nodeIds);
    return this.executeWorkflowDocument(
      normalized,
      {
        data: inputValues,
        organizationId,
        platform: 'manual',
        type: 'partial',
        userId,
      },
      WorkflowExecutionTrigger.MANUAL,
      {
        ...(agentScope ? { agentScope: toAgentScopeMetadata(agentScope) } : {}),
        executionMode: 'partial',
        selectedNodeIds,
      },
      { respectLocks, selectedNodeIds },
    );
  }

  async submitReviewGateApproval(
    workflowId: string,
    executionId: string,
    userId: string,
    organizationId: string,
    nodeId: string,
    approved: boolean,
    rejectionReason?: string,
  ): Promise<ReviewGateApprovalResult> {
    const result = await this.reviewGateService.submitReviewGateApproval(
      workflowId,
      executionId,
      userId,
      organizationId,
      nodeId,
      approved,
      rejectionReason,
    );
    // Every human gate decision lands here (the timeout sweep resolves through
    // resolveTimedOutReviewGate), so only people teach the autonomy streak and
    // the harness, and only once the gate is actually resolved.
    await this.reviewGateFeedback?.recordDecision({
      executionId,
      isApproved: result.status === 'approved',
      nodeId,
      organizationId,
      rejectionReason: result.rejectionReason,
      userId,
    });
    return result;
  }

  /**
   * Auto-resolve a review gate whose reviewer timeout has elapsed. Invoked by
   * the workers-side review-gate timeout sweep.
   */
  async resolveTimedOutReviewGate(
    workflowId: string,
    executionId: string,
    organizationId: string,
    nodeId: string,
  ): Promise<ReviewGateTimeoutResolution | null> {
    return this.reviewGateService.resolveTimedOutReviewGate(
      workflowId,
      executionId,
      organizationId,
      nodeId,
    );
  }

  /**
   * Passthrough for the workers timeout sweep — workers must not import the
   * @api workflow-executions service directly (#1090 import boundary).
   */
  async findPendingReviewGateExecutions(): Promise<
    PendingReviewGateExecution[]
  > {
    return this.executionsService.findPendingReviewGateExecutions();
  }

  async resumeAfterDelay(
    jobData: DelayResumeJobData,
  ): Promise<WorkflowExecutionResult> {
    return this.executionRunner.resumeAfterDelay(jobData);
  }

  /** See {@link WorkflowNodeClaimService.findHeldClaimExpiry}. */
  findHeldClaimExpiry(
    params: Parameters<WorkflowNodeClaimService['findHeldClaimExpiry']>[0],
  ): Promise<Date | null> {
    return this.durableClaims.findHeldClaimExpiry(params);
  }
  private async executeWorkflowDocument(
    workflowDoc: WorkflowDocument,
    event: TriggerEvent,
    trigger: WorkflowExecutionTrigger,
    metadata?: Record<string, unknown>,
    graphOptions?: { respectLocks?: boolean; selectedNodeIds?: string[] },
    idempotencyKey?: string,
  ): Promise<WorkflowExecutionResult> {
    return runWithActionOrigin(
      resolveNestedActionOrigin(ActionOrigin.WORKFLOW),
      () =>
        this.executeWorkflowDocumentWithActionOrigin(
          workflowDoc,
          event,
          trigger,
          metadata,
          undefined,
          graphOptions,
          idempotencyKey,
        ),
    );
  }

  private async executeWorkflowDocumentWithActionOrigin(
    workflowDoc: WorkflowDocument,
    event: TriggerEvent,
    trigger: WorkflowExecutionTrigger,
    metadata?: Record<string, unknown>,
    existingExecutionId?: string,
    graphOptions?: { respectLocks?: boolean; selectedNodeIds?: string[] },
    idempotencyKey?: string,
  ): Promise<WorkflowExecutionResult> {
    return this.executionRunner.executeWorkflowDocument(
      workflowDoc,
      event,
      trigger,
      metadata,
      existingExecutionId,
      graphOptions,
      idempotencyKey,
    );
  }

  /** Ends a run that can never go on, with the reason its owner reads. */
  failUnresumableExecution(input: {
    errorMessage: string;
    executionId: string;
    organizationId: string;
    startedAt: Date;
    userId: string;
    workflowId: string;
  }): Promise<WorkflowExecutionResult> {
    return this.executionRunner.failUnavailablePinnedExecution(input);
  }
}
