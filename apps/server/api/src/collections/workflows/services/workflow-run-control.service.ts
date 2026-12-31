import { AgentCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { type WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { withoutHiddenYoutubeRunData } from '@api/collections/workflow-executions/utils/hidden-youtube-run.util';
import { type WorkflowDocument } from '@api/collections/workflows/schemas/workflow.schema';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { WorkflowGenerationAdmissionPlanService } from '@api/collections/workflows/services/workflow-generation-admission-plan.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import {
  startsInnerSteps,
  sumInnerStepCredits,
  withInnerStepIds,
} from '@api/collections/workflows/utils/inner-workflow-steps.util';
import {
  resolveWorkflowCreditCosts,
  resolveWorkflowStepPricing,
} from '@api/collections/workflows/utils/workflow-credit-estimate.util';
import { hasStoredWorkflowGenerationBrandSource } from '@api/collections/workflows/utils/workflow-generation-actor-admission.util';
import type {
  WorkflowCreditEstimateInput,
  WorkflowStepCredits,
  WorkflowStepPricing,
} from '@api/collections/workflows/workflow-credit-estimate.interface';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { HandleErrors } from '@api/helpers/decorators/error-handler.decorator';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import type {
  CreditEstimate,
  ExecutableNode,
} from '@genfeedai/workflows/engine';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import {
  isAvatarClaimAbort,
  isWorkflowExecutionResumable,
  isWorkflowFundingClosed,
} from './workflow-claim-reconciliation.util';

/**
 * Run-control surface for node-based workflow executions: partial (subset of
 * nodes) runs, resume-from-failed, credit validation, and execution log
 * retrieval. Split out of `WorkflowsService` (#754).
 */
@Traced()
@Injectable()
export class WorkflowRunControlService {
  constructor(
    private readonly workflowsService: WorkflowsService,
    private readonly workflowExecutorService: WorkflowExecutorService,
    private readonly workflowExecutionsService: WorkflowExecutionsService,
    @Optional()
    private readonly creditsUtilsService?: CreditsUtilsService,
    @Optional()
    private readonly workflowAdmissionPlan?: WorkflowGenerationAdmissionPlanService,
  ) {}

  /**
   * Execute a partial workflow (subset of nodes)
   */
  @HandleErrors('execute partial workflow', 'workflows')
  async executePartial(
    workflowId: string,
    nodeIds: string[],
    userId: string,
    organizationId: string,
    options: {
      dryRun?: boolean;
      inputValues?: Record<string, unknown>;
      respectLocks?: boolean;
    } = {},
  ): Promise<
    | WorkflowExecutionDocument
    | { runId: string; status: string; message: string }
  > {
    const workflow = await this.workflowsService.findOne({
      id: workflowId,
      organizationId: organizationId,
    });

    if (!workflow) {
      throw new NotFoundException('Workflow');
    }

    const workflowNodeIds = workflow.nodes.map((n) => n.id);
    const invalidNodes = nodeIds.filter((id) => !workflowNodeIds.includes(id));
    if (invalidNodes.length > 0) {
      throw new BadRequestException(
        `Invalid node IDs: ${invalidNodes.join(', ')}`,
      );
    }

    if (options.dryRun) {
      return {
        message: 'Dry run complete - validation passed',
        runId: 'dry-run',
        status: 'validated',
      };
    }

    const result =
      await this.workflowExecutorService.executePartialWorkflowDocument(
        workflow,
        userId,
        organizationId,
        nodeIds,
        options.respectLocks,
        options.inputValues,
      );
    const execution = await this.workflowExecutionsService.findOne({
      id: result.executionId,
      organizationId,
      workflowId,
    });
    if (!execution) {
      throw new NotFoundException('Execution run', result.executionId);
    }

    return execution;
  }

  /**
   * Resume the same immutable workflow execution from durable node results.
   */
  @HandleErrors('resume workflow execution', 'workflows')
  async resumeFromFailed(
    workflowId: string,
    runId: string,
    userId: string,
    organizationId: string,
  ): Promise<{ runId: string; status: string; message: string }> {
    const workflow = await this.workflowsService.findOne({
      id: workflowId,
      organizationId,
    });

    if (!workflow) {
      throw new NotFoundException('Workflow');
    }

    const failedRun = await this.workflowExecutionsService.findOne({
      id: runId,
      organizationId,
      workflowId,
    });

    if (!failedRun) {
      throw new NotFoundException('Execution run', runId);
    }

    if (String(failedRun.status) !== WorkflowExecutionStatus.FAILED) {
      throw new BadRequestException(`Run ${runId} is not in failed state`);
    }

    if (!isWorkflowExecutionResumable(failedRun)) {
      throw new BadRequestException(
        isWorkflowFundingClosed(failedRun)
          ? 'This run cannot be resumed because its credits were settled when it failed. Start a new run instead.'
          : 'No failed node ID recorded',
      );
    }

    const result = await this.workflowExecutorService
      .continueExistingExecution(runId, {
        data: failedRun.inputValues ?? {},
        organizationId,
        platform: 'manual',
        type: 'resume',
        userId,
      })
      .catch((error: unknown) => {
        if (!(error instanceof AgentCreditLimitError)) throw error;
        throw new BusinessLogicException(
          error.message,
          { isHeldByActiveRuns: error.isHeldByActiveRuns, limit: error.limit },
          'AGENT_CREDIT_LIMIT_REACHED',
        );
      });

    return {
      message: isAvatarClaimAbort(failedRun)
        ? result.status === WorkflowExecutionStatus.COMPLETED
          ? 'Verified all saved workflow outputs.'
          : 'Some outputs could not be verified. No steps were rerun.'
        : 'Workflow execution resumed',
      runId,
      status: result.status,
    };
  }

  /**
   * Validate credits for workflow execution
   */
  @HandleErrors('validate credits', 'workflows')
  async validateCredits(
    input: WorkflowCreditEstimateInput,
  ): Promise<CreditEstimate> {
    const { nodeIds = [], organizationId, runId, workflowId } = input;
    const workflow = await this.workflowsService.findOne({
      id: workflowId,
      organizationId,
    });

    if (!workflow) {
      throw new NotFoundException('Workflow');
    }

    const savedRun = runId
      ? await this.workflowExecutionsService.findOne({
          id: runId,
          organizationId,
          workflowId,
        })
      : null;
    if (runId && !savedRun) {
      throw new NotFoundException('Execution run', runId);
    }

    const availableCredits = this.creditsUtilsService
      ? await this.creditsUtilsService.getOrganizationCreditsBalance(
          organizationId,
        )
      : 0;

    const allNodes: ExecutableNode[] = (workflow.nodes || []).map((node) => ({
      config: node.data?.config || {},
      id: node.id,
      inputs: [],
      label: node.data?.label || node.type,
      type: node.type,
    }));
    // A partial run executes the chosen steps only.
    const nodes = allNodes.filter(
      ({ id }) => nodeIds.length === 0 || nodeIds.includes(id),
    );
    const creditCosts = resolveWorkflowCreditCosts(workflow.metadata);
    const pricedByInnerSteps = new Set(
      (workflow.nodes ?? []).filter(startsInnerSteps).map(({ id }) => id),
    );
    const steps = nodes.map((node) => ({
      nodeId: node.id,
      ...resolveWorkflowStepPricing(node, creditCosts),
      // Its inner steps are part of the run, and of the quote.
      ...(pricedByInnerSteps.has(node.id)
        ? { pricing: 'quoted' as const }
        : {}),
    }));

    // One step without a known price already makes the total unknown.
    const quotedCredits =
      steps.some(({ pricing }) => pricing === 'quoted') &&
      steps.every(({ pricing }) => pricing !== null)
        ? await this.quoteStepCredits(
            workflow,
            input,
            input.inputValues ?? savedRun?.inputValues ?? {},
          )
        : null;

    const resolveCredits = (
      nodeId: string,
      pricing: WorkflowStepPricing['pricing'],
    ): WorkflowStepCredits => {
      if (pricing !== 'quoted') {
        return pricing;
      }
      const credits = pricedByInnerSteps.has(nodeId)
        ? sumInnerStepCredits(nodeId, quotedCredits?.steps)
        : quotedCredits?.steps.get(nodeId);
      // A media step that the quote leaves out does not run, so it is free.
      return credits === undefined && quotedCredits ? 0 : (credits ?? null);
    };
    const breakdown = steps.map(({ nodeId, nodeType, pricing }) => ({
      credits: resolveCredits(nodeId, pricing),
      nodeId,
      nodeType,
    }));
    const totalCredits = breakdown.reduce<WorkflowStepCredits>(
      (total, { credits }) =>
        total === null || credits === null ? null : total + credits,
      0,
    );

    return {
      availableCredits,
      breakdown,
      ...(quotedCredits?.hasUsage && totalCredits !== null
        ? { estimatedCredits: totalCredits }
        : {}),
      hasInsufficientCredits:
        totalCredits !== null && totalCredits > availableCredits,
      totalCredits,
    };
  }

  /** Credits per media step from the funding quote, or `null` if it cannot be quoted. */
  private async quoteStepCredits(
    workflow: WorkflowDocument,
    input: WorkflowCreditEstimateInput,
    inputValues: Record<string, unknown>,
  ): Promise<{
    steps: Map<string, WorkflowStepCredits>;
    hasUsage: boolean;
  } | null> {
    const { actorScopes, actorUserId, apiKeyId, nodeIds = [] } = input;
    if (
      !this.workflowAdmissionPlan ||
      !workflow.versionId ||
      hasStoredWorkflowGenerationBrandSource(workflow.brandId, {
        nodes: workflow.nodes,
      }) === false
    ) {
      return null;
    }

    try {
      const { breakdown } = await this.workflowAdmissionPlan.quoteRun({
        actorUserId,
        ...(apiKeyId ? { actorScopes: actorScopes ?? [], apiKeyId } : {}),
        organizationId: input.organizationId,
        selection:
          nodeIds.length > 0
            ? {
                mode: 'partial',
                requestedNodeIds: withInnerStepIds(
                  workflow,
                  inputValues,
                  nodeIds,
                ),
                respectLocks: false,
              }
            : { mode: 'full', respectLocks: false },
        trigger: { data: inputValues, platform: 'manual', type: 'manual' },
        workflowId: input.workflowId,
        workflowVersionId: workflow.versionId,
      });
      return {
        steps: new Map(
          breakdown.map(({ credits, nodeId }) => [nodeId, credits]),
        ),
        hasUsage: breakdown.some((step) => step.estimatedCredits !== undefined),
      };
    } catch (error: unknown) {
      // The workflow is not ready to run yet, for example without a prompt.
      if (
        error instanceof BusinessLogicException ||
        error instanceof BadRequestException
      ) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Get execution logs for a specific run
   */
  @HandleErrors('get execution logs', 'workflows')
  async getExecutionLogs(
    workflowId: string,
    runId: string,
    organizationId: string,
  ): Promise<Record<string, unknown>> {
    const stored = await this.workflowExecutionsService.findOne({
      id: runId,
      organizationId: organizationId,
      workflowId: workflowId,
    });

    if (!stored) {
      throw new NotFoundException('Execution run', runId);
    }
    const execution = withoutHiddenYoutubeRunData(stored);

    return {
      completedAt: execution.completedAt,
      error: execution.error,
      nodeResults: execution.nodeResults || [],
      runId: execution.id,
      startedAt: execution.startedAt,
      status: execution.status,
      totalCreditsUsed: execution.creditsUsed,
      workflowId,
    };
  }
}
