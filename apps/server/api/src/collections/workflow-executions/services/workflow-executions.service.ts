import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { WorkflowGenerationBillingService } from '@api/collections/credits/services/workflow-generation-billing.service';
import { IngredientGenerationCancellationService } from '@api/collections/ingredients/services/ingredient-generation-cancellation.service';
import type { WorkflowExecutionQueryDto } from '@api/collections/workflow-executions/dto/create-workflow-execution.dto';
import {
  CreateWorkflowExecutionDto,
  UpdateWorkflowExecutionDto,
} from '@api/collections/workflow-executions/dto/create-workflow-execution.dto';
import type {
  WorkflowExecutionDocument,
  WorkflowNodeResult,
} from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import { cancelLiveExecution } from '@api/collections/workflow-executions/services/cancel-live-execution.util';
import { cancelStartedGenerations } from '@api/collections/workflow-executions/services/cancel-started-generations.util';
import {
  assertKeyedRunNotDeleted,
  persistCreatedWorkflowExecutionWithAdmission,
  retryLostKeyedInsert,
} from '@api/collections/workflow-executions/services/persist-created-workflow-execution.util';
import { recordProactiveRunCompletion } from '@api/collections/workflow-executions/services/proactive-run-accounting';
import {
  claimReviewGate,
  completeReviewGateClaim,
  releaseReviewGateClaim,
} from '@api/collections/workflow-executions/services/review-gate-claim.util';
import { withRunBrandLimit } from '@api/collections/workflow-executions/services/run-brand-limit.util';
import {
  syncRunStrategySpend,
  withInheritedSpendStrategy,
} from '@api/collections/workflow-executions/services/run-spend-attribution.util';
import { reopenStrategyRun } from '@api/collections/workflow-executions/services/strategy-run-retry.util';
import { readWorkflowAccounting } from '@api/collections/workflow-executions/services/workflow-accounting';
import { withChargedStepCredits } from '@api/collections/workflow-executions/services/workflow-charged-step-credits.util';
import { captureMissingWorkflowCostEstimate } from '@api/collections/workflow-executions/services/workflow-cost-estimate';
import { withLedgerCredits } from '@api/collections/workflow-executions/services/workflow-execution-charges.util';
import { findWorkflowExecutionCompletionRow } from '@api/collections/workflow-executions/services/workflow-execution-completion-row.util';
import {
  claimEnqueue,
  completableRunFilter,
  releaseEnqueueClaim,
} from '@api/collections/workflow-executions/services/workflow-execution-enqueue-claim.util';
import { logWorkflowExecutionEtaComparison } from '@api/collections/workflow-executions/services/workflow-execution-eta-log.util';
import {
  buildNodeResultProgressQuery,
  toEtaColumns,
  type WorkflowExecutionEtaUpdate,
} from '@api/collections/workflow-executions/services/workflow-execution-node-result.query';
import { normalizeWorkflowExecution } from '@api/collections/workflow-executions/services/workflow-execution-normalization';
import {
  buildWorkflowOutcomeInput,
  suppressWorkflowOutcomeNotification,
} from '@api/collections/workflow-executions/services/workflow-execution-outcome.util';
import { resolveCustomerExecutionScope } from '@api/collections/workflow-executions/services/workflow-execution-query.util';
import { forEachRunningExecution } from '@api/collections/workflow-executions/services/workflow-execution-running-scan.util';
import {
  composeEtaMetadata,
  readOptionalNumber,
  readOptionalString,
  toWorkflowExecutionProgressSnapshot,
  type WorkflowExecutionProgressRow,
  type WorkflowExecutionProgressSnapshot,
} from '@api/collections/workflow-executions/services/workflow-execution-runtime.util';
import {
  readWorkflowExecutionStats,
  readWorkflowExecutionSummary,
} from '@api/collections/workflow-executions/services/workflow-execution-summary.util';
import { emitWorkflowExecutionTerminal } from '@api/collections/workflow-executions/services/workflow-execution-terminal-event.util';
import { WORKFLOW_RUN_OUTPUT_CATEGORIES } from '@api/collections/workflows/services/batch-workflow-results.service';
import { isWorkflowExecutionResumable } from '@api/collections/workflows/services/workflow-claim-reconciliation.util';
import { retryTransactionStart } from '@api/collections/workflows/utils/serializable-retry.util';
import type { WorkflowGenerationAdmissionCaptureInput } from '@api/collections/workflows/utils/workflow-generation-admission-capture.util';
import { findWorkflowRunPreviews } from '@api/collections/workflows/utils/workflow-run-output-ingredient.util';
import {
  parseWorkflowExecutionRetention,
  readRunRetention,
  resolveBackgroundRunPurgeAt,
} from '@api/collections/workflows/workflow-execution-retention.contract';
import { HandleErrors } from '@api/helpers/decorators/error-handler.decorator';
import { scopedWhere, withActionOriginMetadata } from '@api/index';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { buildWorkflowOutcomeActivity } from '@api/services/notifications/workflow-notifications/workflow-outcome-activity';
import { WorkflowEventWebhookService } from '@api/services/webhook-client/workflow-event-webhook.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  BaseService,
  type PrismaFindAllInput,
} from '@api/shared/services/base/base.service';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { formatAgentError } from '@genfeedai/agent/server';
import {
  type AgentFailureReason,
  WorkflowExecutionStatus as SharedWorkflowExecutionStatus,
  WORKFLOW_EXECUTION_STATE_MACHINE,
} from '@genfeedai/contracts';
import type {
  PopulateOption,
  WorkflowCostEstimate,
} from '@genfeedai/contracts/interfaces';
import {
  Prisma,
  WorkflowExecutionStatus as PrismaWorkflowExecutionStatus,
} from '@genfeedai/prisma';
import { readRecordCopy } from '@genfeedai/utils/data/extract.util';
import type { ExecutableNode } from '@genfeedai/workflows/engine';
import type { AggregationOptions } from '@libs/interfaces/query.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

type WorkflowExecutionRuntimeStateRow = {
  creditsUsed: number | null;
  durationMs: number | null;
  estimatedDurationMs: number | null;
  etaConfidence: string | null;
  etaCurrentPhase: string | null;
  etaUpdatedAt: Date | null;
  failedNodeId: string | null;
  isDeleted: boolean;
  progress: number | null;
  remainingDurationMs: number | null;
  result: unknown;
  startedAt: Date | null;
};

type WorkflowExecutionCreateInput = CreateWorkflowExecutionDto & {
  admission?: Pick<
    WorkflowGenerationAdmissionCaptureInput,
    | 'selection'
    | 'trigger'
    | 'apiKeyId'
    | 'actorScopes'
    | 'systemWorkflowCanonicalId'
  >;
  costEstimate?: WorkflowCostEstimate;
  estimatedDurationMs?: number;
  etaConfidence?: string;
  etaCurrentPhase?: string;
  idempotencyKey?: string;
  /** The caller queues this run next, and reports a failure to do so. */
  isEnqueueing?: boolean;
  remainingDurationMs?: number;
  totalNodes?: number;
  workflowVersionId: string;
};

type WorkflowExecutionCompletionFields = {
  creditsUsed?: number;
  failedNodeId?: string | null;
  isSchedulePause?: boolean;
  isUnqueuedOnly?: boolean;
};
type WorkflowExecutionProgressUpdate = {
  eta?: WorkflowExecutionEtaUpdate;
  progress?: number;
};

// Without the workflow's `id` the JSON:API serializer drops the relationship,
// and the run loses its name.
const DEFAULT_EXECUTION_POPULATE: PopulateOption[] = [
  { path: 'nodeResults' },
  { path: 'workflow', select: ['id', 'description', 'label'] },
];

export interface WorkflowExecutionRuntimeState {
  metadata?: Record<string, unknown>;
  progress?: number;
  startedAt: Date | null;
}

/** A workflow execution currently paused at a review gate. */
export interface PendingReviewGateExecution {
  executionId: string;
  workflowId: string;
  organizationId: string;
  nodeId: string;
  requestedAt: string;
  timeoutHours: number;
  autoApproveIfNoResponse: boolean;
}

@Traced()
@Injectable()
export class WorkflowExecutionsService extends BaseService<
  WorkflowExecutionDocument,
  CreateWorkflowExecutionDto,
  UpdateWorkflowExecutionDto
> {
  constructor(
    public readonly prisma: PrismaService,
    readonly logger: LoggerService,
    private readonly workflowEventWebhookService: WorkflowEventWebhookService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly agentStrategiesService: AgentStrategiesService,
    private readonly strategySpend: AgentStrategySpendService,
    @Optional()
    private readonly generationBilling?: WorkflowGenerationBillingService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional()
    private readonly generationCancellation?: IngredientGenerationCancellationService,
    private readonly credits?: CreditsUtilsService,
  ) {
    super(prisma, 'workflowExecution', logger);
  }

  protected override normalizeDocument(
    document: unknown,
  ): WorkflowExecutionDocument {
    const normalized = super.normalizeDocument(
      document,
    ) as WorkflowExecutionDocument;
    return normalizeWorkflowExecution(normalized);
  }

  async captureMissingCostEstimate(
    executionId: string,
    organizationId: string,
    nodes: ExecutableNode[],
    brandId?: string | null,
  ): Promise<void> {
    return captureMissingWorkflowCostEstimate(
      this.prisma,
      executionId,
      organizationId,
      nodes,
      brandId,
    );
  }

  async findOne(
    params: Record<string, unknown>,
    populate: PopulateOption[] = DEFAULT_EXECUTION_POPULATE,
  ): Promise<WorkflowExecutionDocument | null> {
    return await super.findOne(params, populate);
  }

  async findOneWithAccounting(
    params: Record<string, unknown>,
  ): Promise<WorkflowExecutionDocument | null> {
    const execution = await this.findOne(params);
    if (!execution || typeof params.organizationId !== 'string')
      return execution;
    const accounting = await readWorkflowAccounting(
      this.prisma,
      params.organizationId,
      execution.id,
    );
    return {
      ...withChargedStepCredits(execution, accounting),
      isResumable: isWorkflowExecutionResumable(execution),
      accounting,
    };
  }

  override async findAll(
    input: unknown,
    options: AggregationOptions,
    enableCache: boolean = true,
  ): Promise<AggregatePaginateResult<WorkflowExecutionDocument>> {
    if (input && typeof input === 'object' && !Array.isArray(input)) {
      const findAllInput = input as PrismaFindAllInput;
      if (
        'where' in findAllInput ||
        'include' in findAllInput ||
        'orderBy' in findAllInput ||
        'select' in findAllInput
      ) {
        return await super.findAll(
          {
            ...findAllInput,
            include: {
              nodeResults: true,
              ...(findAllInput.include ?? {}),
            },
          },
          options,
          enableCache,
        );
      }
    }

    return await super.findAll(input, options, enableCache);
  }

  /** Status of each named execution of the organization that still exists. */
  async findStatusesByIds(
    executionIds: readonly string[],
    organizationId: string,
  ): Promise<Pick<WorkflowExecutionDocument, 'id' | 'status'>[]> {
    const rows = await this.prisma.workflowExecution.findMany({
      select: { id: true, status: true },
      take: executionIds.length,
      where: scopedWhere(organizationId, { id: { in: [...executionIds] } }),
    });
    return this.normalizeDocuments(rows);
  }

  /**
   * What a task rollup reads from its executions, in the order asked for.
   * Skips node results and the rest of the row.
   */
  async findRollupSnapshots(
    executionIds: readonly string[],
    organizationId: string,
  ): Promise<WorkflowExecutionDocument[]> {
    const rows = await this.prisma.workflowExecution.findMany({
      select: {
        id: true,
        progress: true,
        result: true,
        status: true,
        workflow: { select: { label: true } },
      },
      take: executionIds.length,
      where: scopedWhere(organizationId, { id: { in: [...executionIds] } }),
    });
    const executions = new Map(
      this.normalizeDocuments(rows).map((execution) => [
        execution.id,
        execution,
      ]),
    );
    return executionIds.flatMap((id) => executions.get(id) ?? []);
  }

  @HandleErrors('get execution runtime state', 'workflow-executions')
  async getRuntimeState(
    executionId: string,
    organizationId: string,
  ): Promise<WorkflowExecutionRuntimeState | null> {
    const execution = (await this.prisma.workflowExecution.findFirst({
      select: {
        creditsUsed: true,
        durationMs: true,
        estimatedDurationMs: true,
        etaConfidence: true,
        etaCurrentPhase: true,
        etaUpdatedAt: true,
        failedNodeId: true,
        isDeleted: true,
        progress: true,
        remainingDurationMs: true,
        result: true,
        startedAt: true,
      },
      where: scopedWhere(organizationId, { id: executionId }),
    })) as WorkflowExecutionRuntimeStateRow | null;

    if (!execution || execution.isDeleted) {
      return null;
    }

    const result = readRecordCopy(execution.result);
    const storedMetadata = readRecordCopy(result.metadata);
    const eta = composeEtaMetadata(
      execution,
      readRecordCopy(storedMetadata.eta),
    );
    const metadata = {
      ...storedMetadata,
      ...(Object.keys(eta).length > 0 ? { eta } : {}),
    };

    return {
      metadata,
      progress:
        readOptionalNumber(execution.progress) ??
        readOptionalNumber(result.progress) ??
        0,
      startedAt: execution.startedAt,
    };
  }

  /**
   * List executions currently paused at a review gate (a `pendingApproval`
   * lives in the result metadata and the run is still RUNNING), oldest first.
   * Every running row is scanned and its metadata parsed in memory, which
   * avoids brittle nested-JSON path operators. Awaiting review is a sub-state
   * of RUNNING (`WORKFLOW_EXECUTION_SUB_STATE_PARENT` in contracts).
   */
  @HandleErrors('list pending review-gate executions', 'workflow-executions')
  async findPendingReviewGateExecutions(): Promise<
    PendingReviewGateExecution[]
  > {
    const pending: PendingReviewGateExecution[] = [];
    await forEachRunningExecution(this.prisma, (row) => {
      const result = readRecordCopy(row.result);
      const metadata =
        result.metadata && typeof result.metadata === 'object'
          ? (result.metadata as Record<string, unknown>)
          : undefined;
      const pendingApproval =
        metadata?.pendingApproval &&
        typeof metadata.pendingApproval === 'object'
          ? (metadata.pendingApproval as Record<string, unknown>)
          : undefined;

      const nodeId = pendingApproval?.nodeId;
      const requestedAt = pendingApproval?.requestedAt;
      if (typeof nodeId !== 'string' || typeof requestedAt !== 'string') {
        return;
      }

      pending.push({
        autoApproveIfNoResponse:
          typeof pendingApproval?.autoApproveIfNoResponse === 'boolean'
            ? pendingApproval.autoApproveIfNoResponse
            : false,
        executionId: row.id,
        nodeId,
        organizationId: row.organizationId,
        requestedAt,
        timeoutHours:
          typeof pendingApproval?.timeoutHours === 'number'
            ? pendingApproval.timeoutHours
            : 24,
        workflowId: row.workflowId,
      });
    });

    return pending;
  }

  @HandleErrors('create execution', 'workflow-executions')
  async createExecution(
    userId: string,
    organizationId: string,
    dto: WorkflowExecutionCreateInput,
  ): Promise<WorkflowExecutionDocument> {
    const metadata = await withInheritedSpendStrategy(
      this.prisma,
      organizationId,
      await withRunBrandLimit(
        this.prisma,
        { organizationId, userId },
        dto,
        withActionOriginMetadata(dto.metadata),
      ),
    );
    const retention = parseWorkflowExecutionRetention(metadata);
    const executionResult = {
      inputValues: dto.inputValues ?? {},
      metadata,
      nodeResults: [],
      progress: 0,
    } as Prisma.InputJsonValue;
    const data = {
      ...(dto.costEstimate
        ? {
            costEstimate: JSON.parse(
              JSON.stringify(dto.costEstimate),
            ) as Prisma.InputJsonValue,
          }
        : {}),
      creditsUsed: 0,
      estimatedDurationMs: dto.estimatedDurationMs ?? null,
      etaConfidence: dto.etaConfidence ?? null,
      etaCurrentPhase: dto.etaCurrentPhase ?? null,
      etaUpdatedAt: dto.etaCurrentPhase ? new Date() : null,
      idempotencyKey: dto.idempotencyKey ?? null,
      organizationId,
      progress: 0,
      purgeAfterHours: retention.purgeAfterHours,
      // An explicit scrub-then-purge contract keeps its own cleanup path.
      retentionPolicy:
        retention.purgeAfterHours === null ? readRunRetention(metadata) : null,
      remainingDurationMs: dto.remainingDurationMs ?? null,
      result: executionResult,
      status: PrismaWorkflowExecutionStatus.PENDING,
      scrubAllNodePayloads: retention.scrubAllNodePayloads,
      scrubNodeIds: retention.scrubNodeIds,
      totalNodes: dto.totalNodes ?? null,
      trigger: dto.trigger ?? null,
      userId,
      workflowId: dto.workflowId,
      workflowVersionId: dto.workflowVersionId,
    } satisfies Prisma.WorkflowExecutionUncheckedCreateInput;

    const { admission, idempotencyKey } = dto;
    const result = admission
      ? await persistCreatedWorkflowExecutionWithAdmission(this.prisma, {
          admission: {
            ...admission,
            actorUserId: userId,
            organizationId,
            workflowId: dto.workflowId,
            workflowVersionId: dto.workflowVersionId,
          },
          data,
          idempotencyKey,
          organizationId,
        })
      : idempotencyKey
        ? await retryLostKeyedInsert(() =>
            this.upsertByIdempotencyKey(
              data,
              { idempotencyKey },
              organizationId,
            ),
          )
        : await this.prisma.workflowExecution.create({ data });
    if (dto.isEnqueueing && idempotencyKey) {
      await claimEnqueue(this.prisma, result.id, organizationId);
    }

    return this.normalizeDocument(result);
  }

  /** Fails a run its caller could not queue, unless another submit did. */
  async failUnqueuedExecution(
    executionId: string,
    organizationId: string,
    error: string,
  ): Promise<WorkflowExecutionDocument | null> {
    await releaseEnqueueClaim(this.prisma, executionId, organizationId);
    return this.completeExecution(executionId, organizationId, error, {
      isUnqueuedOnly: true,
    });
  }

  private async upsertByIdempotencyKey(
    data: Prisma.WorkflowExecutionUncheckedCreateInput,
    dto: { idempotencyKey: string },
    organizationId: string,
  ) {
    const run = await this.prisma.workflowExecution.upsert({
      create: data,
      update: {},
      where: {
        organizationId_idempotencyKey: {
          idempotencyKey: dto.idempotencyKey,
          organizationId,
        },
      },
    });
    assertKeyedRunNotDeleted(run);
    return run;
  }

  @HandleErrors('start execution', 'workflow-executions')
  async startExecution(
    executionId: string,
    organizationId: string,
  ): Promise<WorkflowExecutionDocument | null> {
    // A provider callback and a resume both re-enter here. The run began at its
    // first start, so its duration covers the wait and any earlier attempt.
    const existing = await this.prisma.workflowExecution.findFirst({
      select: { startedAt: true },
      where: scopedWhere(organizationId, { id: executionId }),
    });
    // Compare-and-set: a fresh, resumed or retried run starts; an execution
    // that completed or was cancelled meanwhile stays settled.
    const transition = await this.prisma.workflowExecution.updateMany({
      data: {
        completedAt: null,
        durationMs: null,
        error: null,
        failure: Prisma.DbNull,
        failureReason: null,
        failedNodeId: null,
        startedAt: existing?.startedAt ?? new Date(),
        status: PrismaWorkflowExecutionStatus.RUNNING,
      },
      where: scopedWhere(organizationId, {
        id: executionId,
        status: {
          in: WORKFLOW_EXECUTION_STATE_MACHINE.sourcesOf(
            SharedWorkflowExecutionStatus.RUNNING,
          ),
        },
      }),
    });
    if (transition.count !== 1) return null;

    const result = await this.prisma.workflowExecution.findFirst({
      where: scopedWhere(organizationId, { id: executionId }),
    });
    return this.normalizeDocument(result);
  }

  @HandleErrors('complete execution', 'workflow-executions')
  async completeExecution(
    executionId: string,
    organizationId: string,
    error?: string,
    completion?: WorkflowExecutionCompletionFields,
  ): Promise<WorkflowExecutionDocument | null> {
    const completedAt = new Date();
    const failure = error ? { ...formatAgentError(error), detail: null } : null;
    const execution = await findWorkflowExecutionCompletionRow(
      this.prisma,
      executionId,
      organizationId,
    );

    if (!execution) return null;
    const durationMs = execution.startedAt
      ? completedAt.getTime() - execution.startedAt.getTime()
      : 0;
    logWorkflowExecutionEtaComparison(
      this.logger,
      executionId,
      execution.workflowId,
      durationMs,
      execution.estimatedDurationMs,
    );

    const purgeAt = resolveBackgroundRunPurgeAt(execution.retentionPolicy, {
      completedAt,
      isSuccess: !error,
    });
    const terminalTransition = await retryTransactionStart(() =>
      this.prisma.$transaction(async (transaction) => {
        const transition = await transaction.workflowExecution.updateMany({
          data: {
            completedAt,
            ...(purgeAt ? { purgeAt } : {}),
            ...(completion?.creditsUsed !== undefined
              ? { creditsUsed: completion.creditsUsed }
              : {}),
            durationMs,
            error,
            failure: failure ?? Prisma.DbNull,
            failureReason: failure?.reason ?? null,
            etaCurrentPhase: error ? 'Failed' : 'Completed',
            etaUpdatedAt: completedAt,
            ...(completion?.failedNodeId !== undefined
              ? { failedNodeId: completion.failedNodeId }
              : {}),
            progress: 100,
            remainingDurationMs: 0,
            status: error
              ? PrismaWorkflowExecutionStatus.FAILED
              : PrismaWorkflowExecutionStatus.COMPLETED,
          },
          where: scopedWhere(organizationId, {
            id: executionId,
            ...completableRunFilter(completion?.isUnqueuedOnly),
          }),
        });

        if (transition.count !== 1) {
          return null;
        }

        const updatedExecution = await recordProactiveRunCompletion(
          transaction,
          this.agentStrategiesService,
          executionId,
          organizationId,
          { completedAt, failed: Boolean(error) },
        );

        const outcome = suppressWorkflowOutcomeNotification(
          execution.workflow.metadata,
          Boolean(error),
          updatedExecution.result,
        )
          ? null
          : await this.activityRecorder.recordInTransaction(
              transaction,
              buildWorkflowOutcomeActivity(
                buildWorkflowOutcomeInput(
                  execution,
                  executionId,
                  completedAt,
                  failure,
                  error,
                  updatedExecution.result,
                  completion?.isSchedulePause,
                ),
              ),
            );

        return { commit: outcome?.commit ?? null, result: updatedExecution };
      }),
    );

    if (!terminalTransition) return null;
    emitWorkflowExecutionTerminal(this.events, this.logger, {
      executionId,
      organizationId: execution.organizationId ?? organizationId,
      status: error ? 'failed' : 'completed',
    });
    await this.generationBilling?.closeTerminal(
      executionId,
      execution.organizationId,
    );

    const { commit, result } = terminalTransition;
    await this.refreshStrategySpend(organizationId, result);
    if (commit) {
      await this.activityRecorder.afterCommit(commit);
    }

    const document = this.normalizeDocument(result);
    const creditsUsed =
      readOptionalNumber(document.creditsUsed) ??
      readOptionalNumber(completion?.creditsUsed) ??
      0;
    const failedNodeId =
      readOptionalString(document.failedNodeId) ??
      readOptionalString(completion?.failedNodeId) ??
      null;

    // Terminal transitions funnel through here, so this is the only place an
    // outbound `workflow.execution.*` event has to be emitted from.
    await this.workflowEventWebhookService.emitExecutionOutcome({
      completedAt,
      creditsUsed,
      durationMs,
      errorMessage: error ?? null,
      executionId,
      failedNodeId,
      occurredAt: completedAt,
      organizationId: execution.organizationId ?? '',
      progress: 100,
      startedAt: execution.startedAt,
      status: error
        ? SharedWorkflowExecutionStatus.FAILED
        : SharedWorkflowExecutionStatus.COMPLETED,
      trigger: execution.trigger,
      workflowId: execution.workflowId,
    });

    return document;
  }

  private refreshStrategySpend(
    organizationId: string,
    run: { result?: unknown; strategyId?: string | null },
  ): Promise<void> {
    return syncRunStrategySpend(this.prisma, this.logger, organizationId, run);
  }

  /** `reason` is kept on the run, so its page can say why it stopped. */
  @HandleErrors('cancel execution', 'workflow-executions')
  async cancelExecution(
    executionId: string,
    organizationId: string,
    reason?: AgentFailureReason,
  ): Promise<WorkflowExecutionDocument | null> {
    const existing = await this.prisma.workflowExecution.findFirst({
      where: scopedWhere(organizationId, { id: executionId }),
    });
    if (!existing) return null;
    const transition = await cancelLiveExecution(this.prisma, this.credits, {
      organizationId,
      executionId,
      reason,
      retentionPolicy: existing.retentionPolicy,
    });
    if (!transition) {
      // A concurrent Stop or completion may have changed the initial snapshot.
      const current = await this.prisma.workflowExecution.findFirst({
        where: scopedWhere(organizationId, { id: executionId }),
      });
      return this.normalizeDocument(current);
    }
    emitWorkflowExecutionTerminal(this.events, this.logger, {
      executionId,
      organizationId,
      status: 'cancelled',
    });
    await transition.publish?.();
    await this.generationBilling?.closeTerminal(executionId, organizationId);
    await cancelStartedGenerations(this.generationCancellation, this.logger, {
      executionId,
      organizationId,
      userId: existing.userId,
    });
    await this.refreshStrategySpend(organizationId, existing);
    const updated = await this.prisma.workflowExecution.findFirst({
      where: scopedWhere(organizationId, { id: executionId }),
    });
    return this.normalizeDocument(updated);
  }

  @HandleErrors('update node result', 'workflow-executions')
  /**
   * Upserts one node result and recomputes the execution's progress in a
   * single statement. An `eta` rides along in that same UPDATE, so a node
   * transition costs one round trip instead of two.
   */
  async updateNodeResult(
    executionId: string,
    nodeResult: WorkflowNodeResult,
    totalNodes?: number,
    eta?: WorkflowExecutionEtaUpdate,
  ): Promise<WorkflowExecutionProgressSnapshot | null> {
    // sql-risk-audit: ignore raw-sql-review -- Primary-key-scoped child-row upsert plus scalar progress update; payload is one node, not the execution result blob.
    const [updatedExecution] = await runHandledRawSql('checked-records', () =>
      this.prisma.$queryRaw<WorkflowExecutionProgressRow[]>(
        buildNodeResultProgressQuery(executionId, nodeResult, totalNodes, eta),
      ),
    );

    return toWorkflowExecutionProgressSnapshot(updatedExecution);
  }

  @HandleErrors('set failed node', 'workflow-executions')
  async setFailedNodeId(
    executionId: string,
    organizationId: string,
    failedNodeId: string,
  ): Promise<void> {
    await this.prisma.workflowExecution.update({
      data: { failedNodeId },
      where: scopedWhere(organizationId, { id: executionId }),
    });
  }

  @HandleErrors('set credits used', 'workflow-executions')
  async setCreditsUsed(
    executionId: string,
    organizationId: string,
    creditsUsed: number,
  ): Promise<void> {
    await this.prisma.workflowExecution.update({
      data: { creditsUsed },
      where: scopedWhere(organizationId, { id: executionId }),
    });
  }

  /**
   * Atomically claim the pending review gate for `nodeId`. Both the human
   * approval endpoint and the timeout sweep resolve gates through this claim:
   * the unexpired lease stops matching after one caller wins. Failed resolvers
   * release the lease, and an abandoned lease becomes retryable after expiry.
   */
  @HandleErrors('claim pending review gate', 'workflow-executions')
  async claimPendingReviewGate(
    executionId: string,
    nodeId: string,
    claimToken: string,
  ): Promise<boolean> {
    return claimReviewGate(this.prisma, executionId, nodeId, claimToken);
  }

  @HandleErrors('complete pending review gate claim', 'workflow-executions')
  async completePendingReviewGateClaim(
    executionId: string,
    nodeId: string,
    claimToken: string,
  ): Promise<boolean> {
    return completeReviewGateClaim(
      this.prisma,
      executionId,
      nodeId,
      claimToken,
    );
  }

  @HandleErrors('release pending review gate claim', 'workflow-executions')
  async releasePendingReviewGateClaim(
    executionId: string,
    nodeId: string,
    claimToken: string,
  ): Promise<boolean> {
    return releaseReviewGateClaim(this.prisma, executionId, nodeId, claimToken);
  }

  @HandleErrors('update execution metadata', 'workflow-executions')
  async updateExecutionMetadata(
    executionId: string,
    metadataUpdates: Record<string, unknown>,
  ): Promise<WorkflowExecutionProgressSnapshot | null> {
    const metadataUpdatesJson = JSON.stringify(metadataUpdates);

    // sql-risk-audit: ignore raw-sql-review -- Primary-key-scoped metadata merge; returns only id/progress so status writes do not ship the result blob.
    const [updatedExecution] = await runHandledRawSql(
      'checked-records',
      () => this.prisma.$queryRaw<WorkflowExecutionProgressRow[]>`
      UPDATE workflow_executions AS execution
      SET
        result = jsonb_set(
          CASE
            WHEN jsonb_typeof(execution.result) = 'object'
              THEN execution.result
            ELSE '{}'::jsonb
          END,
          '{metadata}',
          COALESCE(
            CASE
              WHEN jsonb_typeof(execution.result->'metadata') = 'object'
                THEN execution.result->'metadata'
            END,
            '{}'::jsonb
          ) || ${metadataUpdatesJson}::jsonb,
          true
        ),
        "updatedAt" = NOW()
      WHERE execution.id = ${executionId}
      RETURNING execution.id, execution.progress
    `,
    );

    if (!updatedExecution) {
      return null;
    }

    return {
      id: updatedExecution.id,
      metadata: metadataUpdates,
      progress: updatedExecution.progress ?? 0,
    };
  }

  @HandleErrors('update execution progress', 'workflow-executions')
  async updateExecutionProgress(
    executionId: string,
    organizationId: string,
    update: WorkflowExecutionProgressUpdate,
  ): Promise<WorkflowExecutionProgressSnapshot | null> {
    const eta = update.eta;

    const result = await this.prisma.workflowExecution.update({
      data: {
        // Prisma skips undefined fields, so absent values keep their column.
        ...toEtaColumns(eta),
        progress: update.progress,
      },
      select: { id: true, progress: true },
      where: scopedWhere(organizationId, { id: executionId }),
    });

    return {
      id: result.id,
      metadata: eta ? { eta } : {},
      progress: result.progress,
    };
  }

  /**
   * Customer-activity filter for list and count reads, with the workflow arms
   * resolved to ids so Postgres does not join `workflows` per arm.
   */
  async buildCustomerListWhere(
    organizationId: string,
    query: WorkflowExecutionQueryDto,
    viewerId: string,
  ) {
    const scope = await resolveCustomerExecutionScope(
      this.prisma,
      organizationId,
      { ...query, viewerId },
    );
    return scope.where;
  }

  /** Reopens a failed run of an agent strategy if its credit limits allow it. */
  reopenStrategyRun(organizationId: string, runId: string): Promise<boolean> {
    return reopenStrategyRun(
      this.prisma,
      this.strategySpend,
      organizationId,
      runId,
    );
  }

  async getCustomerSummary(
    organizationId: string,
    query: WorkflowExecutionQueryDto,
    viewerId: string,
    dayStart: Date,
    dayEnd: Date,
  ) {
    return readWorkflowExecutionSummary(
      this.prisma,
      organizationId,
      await resolveCustomerExecutionScope(this.prisma, organizationId, {
        ...query,
        viewerId,
      }),
      dayStart,
      dayEnd,
    );
  }

  /** The runs, each with what the ledger charged for it and for its steps. */
  withCharges(organizationId: string, runs: WorkflowExecutionDocument[]) {
    return withLedgerCredits(this.prisma, organizationId, runs);
  }

  /** A page of customer activity, with charges and what each run made. */
  async findCustomerPage(
    organizationId: string,
    input: unknown,
    options: AggregationOptions,
  ): Promise<AggregatePaginateResult<WorkflowExecutionDocument>> {
    const page = await this.findAll(input, options);
    const [charged, previews] = await Promise.all([
      this.withCharges(organizationId, page.docs),
      findWorkflowRunPreviews(
        this.prisma,
        organizationId,
        page.docs,
        WORKFLOW_RUN_OUTPUT_CATEGORIES,
      ),
    ]);
    return {
      ...page,
      docs: charged.map((run) => ({
        ...run,
        outputPreview: previews.get(run.id) ?? null,
      })),
    };
  }

  @HandleErrors('get execution stats', 'workflow-executions')
  getExecutionStats(workflowId: string, organizationId: string) {
    return readWorkflowExecutionStats(this.prisma, organizationId, workflowId);
  }
}
