import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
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
import { persistCreatedWorkflowExecutionWithAdmission } from '@api/collections/workflow-executions/services/persist-created-workflow-execution.util';
import { recordProactiveRunCompletion } from '@api/collections/workflow-executions/services/proactive-run-accounting';
import { readWorkflowAccounting } from '@api/collections/workflow-executions/services/workflow-accounting';
import { captureMissingWorkflowCostEstimate } from '@api/collections/workflow-executions/services/workflow-cost-estimate';
import { readWorkflowExecutionCharges } from '@api/collections/workflow-executions/services/workflow-execution-charges.util';
import { findWorkflowExecutionCompletionRow } from '@api/collections/workflow-executions/services/workflow-execution-completion-row.util';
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
import {
  buildCustomerExecutionSql,
  buildCustomerExecutionWhere,
  resolveCustomerExecutionWorkflowIds,
} from '@api/collections/workflow-executions/services/workflow-execution-query.util';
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
import { isWorkflowExecutionResumable } from '@api/collections/workflows/services/workflow-claim-reconciliation.util';
import { retryTransactionStart } from '@api/collections/workflows/utils/serializable-retry.util';
import type { WorkflowGenerationAdmissionCaptureInput } from '@api/collections/workflows/utils/workflow-generation-admission-capture.util';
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
  remainingDurationMs?: number;
  totalNodes?: number;
  workflowVersionId: string;
};

type WorkflowExecutionCompletionFields = {
  creditsUsed?: number;
  failedNodeId?: string | null;
};
type WorkflowExecutionProgressUpdate = {
  eta?: WorkflowExecutionEtaUpdate;
  progress?: number;
};

const REVIEW_GATE_RESOLUTION_LEASE_MS = 5 * 60 * 1000;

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
    @Optional()
    private readonly generationBilling?: WorkflowGenerationBillingService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional()
    private readonly generationCancellation?: IngredientGenerationCancellationService,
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
    return {
      ...execution,
      isResumable: isWorkflowExecutionResumable(execution),
      accounting: await readWorkflowAccounting(
        this.prisma,
        params.organizationId,
        execution.id,
      ),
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
              ...(findAllInput.include ?? {}),
              nodeResults: true,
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
   * lives in the result metadata and the run is still RUNNING). Ordered oldest
   * first so the timeout sweep sees the longest-waiting gates first. The
   * RUNNING set is dominated by paused reviews (active runs are short-lived),
   * so a bounded scan + in-memory metadata parse is both correct and cheap and
   * avoids brittle nested-JSON path operators. Awaiting review is a sub-state
   * of RUNNING (`WORKFLOW_EXECUTION_SUB_STATE_PARENT` in contracts).
   */
  @HandleErrors('list pending review-gate executions', 'workflow-executions')
  async findPendingReviewGateExecutions(
    limit = 500,
  ): Promise<PendingReviewGateExecution[]> {
    const rows = (await this.prisma.workflowExecution.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        organizationId: true,
        result: true,
        workflowId: true,
      },
      take: limit,
      where: {
        isDeleted: false,
        status: PrismaWorkflowExecutionStatus.RUNNING,
      },
    })) as Array<{
      id: string;
      organizationId: string;
      workflowId: string;
      result: unknown;
    }>;

    const pending: PendingReviewGateExecution[] = [];
    for (const row of rows) {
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
        continue;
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
    }

    return pending;
  }

  @HandleErrors('create execution', 'workflow-executions')
  async createExecution(
    userId: string,
    organizationId: string,
    dto: WorkflowExecutionCreateInput,
  ): Promise<WorkflowExecutionDocument> {
    const metadata = withActionOriginMetadata(dto.metadata);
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

    if (!dto.admission) {
      const result = dto.idempotencyKey
        ? await this.prisma.workflowExecution.upsert({
            create: data,
            update: {},
            where: {
              organizationId_idempotencyKey: {
                idempotencyKey: dto.idempotencyKey,
                organizationId,
              },
            },
          })
        : await this.prisma.workflowExecution.create({ data });
      return this.normalizeDocument(result);
    }

    const result = await persistCreatedWorkflowExecutionWithAdmission(
      this.prisma,
      {
        admission: {
          ...dto.admission,
          actorUserId: userId,
          organizationId,
          workflowId: dto.workflowId,
          workflowVersionId: dto.workflowVersionId,
        },
        data,
        idempotencyKey: dto.idempotencyKey,
        organizationId,
      },
    );

    return this.normalizeDocument(result);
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
            status: {
              in: [
                PrismaWorkflowExecutionStatus.PENDING,
                PrismaWorkflowExecutionStatus.RUNNING,
              ],
            },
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

  @HandleErrors('cancel execution', 'workflow-executions')
  async cancelExecution(
    executionId: string,
    organizationId: string,
  ): Promise<WorkflowExecutionDocument | null> {
    const existing = await this.prisma.workflowExecution.findFirst({
      where: scopedWhere(organizationId, { id: executionId }),
    });
    if (!existing) return null;
    const completedAt = new Date();
    const purgeAt = resolveBackgroundRunPurgeAt(existing.retentionPolicy, {
      completedAt,
      isSuccess: false,
    });
    const transition = await this.prisma.workflowExecution.updateMany({
      data: {
        completedAt,
        ...(purgeAt ? { purgeAt } : {}),
        status: PrismaWorkflowExecutionStatus.CANCELLED,
      },
      where: {
        id: executionId,
        isDeleted: false,
        organizationId,
        status: {
          in: [
            PrismaWorkflowExecutionStatus.PENDING,
            PrismaWorkflowExecutionStatus.RUNNING,
          ],
        },
      },
    });

    if (transition.count !== 1) return this.normalizeDocument(existing);
    emitWorkflowExecutionTerminal(this.events, this.logger, {
      executionId,
      organizationId,
      status: 'cancelled',
    });
    await this.generationBilling?.closeTerminal(executionId, organizationId);
    await this.cancelStartedGenerations(existing, executionId, organizationId);
    const updated = await this.prisma.workflowExecution.findFirst({
      where: scopedWhere(organizationId, { id: executionId }),
    });
    return this.normalizeDocument(updated);
  }

  /**
   * A stopped run must not leave its generations running at the provider.
   * Best effort: the run is already cancelled, so a failure here is logged and
   * never fails the stop.
   */
  private async cancelStartedGenerations(
    execution: { userId?: string | null },
    executionId: string,
    organizationId: string,
  ): Promise<void> {
    if (!this.generationCancellation) return;
    try {
      await this.generationCancellation.cancelProcessingForExecution({
        executionId,
        organizationId,
        userId: execution.userId ?? undefined,
      });
    } catch (error: unknown) {
      this.logger.warn('Stopping a run could not cancel its generations', {
        error: (error as Error)?.message,
        executionId,
      });
    }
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
    const [updatedExecution] = await this.prisma.$queryRaw<
      WorkflowExecutionProgressRow[]
    >(buildNodeResultProgressQuery(executionId, nodeResult, totalNodes, eta));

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
    const nowMs = Date.now();
    const expiresAtMs = nowMs + REVIEW_GATE_RESOLUTION_LEASE_MS;
    const resolutionClaim = JSON.stringify({ claimToken, expiresAtMs });
    const claimed = await this.prisma.$executeRaw`
      UPDATE workflow_executions
      SET result = jsonb_set(
        result,
        '{metadata,pendingApproval,resolutionClaim}',
        ${resolutionClaim}::jsonb,
        true
      )
      WHERE id = ${executionId}
        AND status = 'RUNNING'::"WorkflowExecutionStatus"
        AND "completedAt" IS NULL
        AND result -> 'metadata' -> 'pendingApproval' ->> 'nodeId' = ${nodeId}
        AND COALESCE(
          (result -> 'metadata' -> 'pendingApproval' -> 'resolutionClaim' ->> 'expiresAtMs')::bigint,
          0
        ) <= ${nowMs}
    `;
    return claimed === 1;
  }

  @HandleErrors('complete pending review gate claim', 'workflow-executions')
  async completePendingReviewGateClaim(
    executionId: string,
    nodeId: string,
    claimToken: string,
  ): Promise<boolean> {
    const completed = await this.prisma.$executeRaw`
      UPDATE workflow_executions
      SET result = jsonb_set(result, '{metadata,pendingApproval}', 'null'::jsonb)
      WHERE id = ${executionId}
        AND result -> 'metadata' -> 'pendingApproval' ->> 'nodeId' = ${nodeId}
        AND result -> 'metadata' -> 'pendingApproval' -> 'resolutionClaim' ->> 'claimToken' = ${claimToken}
    `;
    return completed === 1;
  }

  @HandleErrors('release pending review gate claim', 'workflow-executions')
  async releasePendingReviewGateClaim(
    executionId: string,
    nodeId: string,
    claimToken: string,
  ): Promise<boolean> {
    const released = await this.prisma.$executeRaw`
      UPDATE workflow_executions
      SET result = jsonb_set(
        result,
        '{metadata,pendingApproval}',
        (result -> 'metadata' -> 'pendingApproval') - 'resolutionClaim',
        true
      )
      WHERE id = ${executionId}
        AND result -> 'metadata' -> 'pendingApproval' ->> 'nodeId' = ${nodeId}
        AND result -> 'metadata' -> 'pendingApproval' -> 'resolutionClaim' ->> 'claimToken' = ${claimToken}
    `;
    return released === 1;
  }

  @HandleErrors('update execution metadata', 'workflow-executions')
  async updateExecutionMetadata(
    executionId: string,
    metadataUpdates: Record<string, unknown>,
  ): Promise<WorkflowExecutionProgressSnapshot | null> {
    const metadataUpdatesJson = JSON.stringify(metadataUpdates);

    // sql-risk-audit: ignore raw-sql-review -- Primary-key-scoped metadata merge; returns only id/progress so status writes do not ship the result blob.
    const [updatedExecution] = await this.prisma.$queryRaw<
      WorkflowExecutionProgressRow[]
    >`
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
    `;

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
  ) {
    return buildCustomerExecutionWhere(
      organizationId,
      query,
      await resolveCustomerExecutionWorkflowIds(
        this.prisma,
        organizationId,
        query,
      ),
    );
  }

  async getCustomerSummary(
    organizationId: string,
    query: WorkflowExecutionQueryDto,
    dayStart: Date,
    dayEnd: Date,
  ) {
    const workflowIds = await resolveCustomerExecutionWorkflowIds(
      this.prisma,
      organizationId,
      query,
    );
    return readWorkflowExecutionSummary(
      this.prisma,
      organizationId,
      {
        sql: buildCustomerExecutionSql(organizationId, query, workflowIds),
        where: buildCustomerExecutionWhere(organizationId, query, workflowIds),
      },
      dayStart,
      dayEnd,
    );
  }

  /**
   * A page of customer activity. Each run reports what the ledger charged for
   * it: the stored `creditsUsed` misses charges settled by a provider callback.
   */
  async findCustomerPage(
    organizationId: string,
    input: unknown,
    options: AggregationOptions,
  ): Promise<AggregatePaginateResult<WorkflowExecutionDocument>> {
    const page = await this.findAll(input, options);
    const charged = await readWorkflowExecutionCharges(
      this.prisma,
      organizationId,
      page.docs.map(({ id }) => id),
    );
    return {
      ...page,
      docs: page.docs.map((execution) => ({
        ...execution,
        creditsUsed: charged.get(execution.id) ?? 0,
      })),
    };
  }

  @HandleErrors('get execution stats', 'workflow-executions')
  getExecutionStats(workflowId: string, organizationId: string) {
    return readWorkflowExecutionStats(this.prisma, organizationId, workflowId);
  }
}
