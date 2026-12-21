import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { type WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { type WorkflowDocument } from '@api/collections/workflows/schemas/workflow.schema';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { WorkflowGenerationAdmissionPlanService } from '@api/collections/workflows/services/workflow-generation-admission-plan.service';
import { WorkflowSpeechService } from '@api/collections/workflows/services/workflow-speech.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import {
  resolveWorkflowCreditCosts,
  resolveWorkflowStepPricing,
} from '@api/collections/workflows/utils/workflow-credit-estimate.util';
import { hasStoredWorkflowGenerationBrandSource } from '@api/collections/workflows/utils/workflow-generation-actor-admission.util';
import { resolveStepText } from '@api/collections/workflows/utils/workflow-step-text.util';
import type {
  WorkflowCreditEstimateInput,
  WorkflowSpeechEstimate,
  WorkflowStepCredits,
  WorkflowStepPricing,
} from '@api/collections/workflows/workflow-credit-estimate.interface';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { HandleErrors } from '@api/helpers/decorators/error-handler.decorator';
import { ByokService } from '@api/services/byok/byok.service';
import { ByokProvider, WorkflowExecutionStatus } from '@genfeedai/contracts';
import type {
  CreditEstimate,
  ExecutableNode,
} from '@genfeedai/workflows/engine';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import {
  isAvatarClaimAbort,
  isWorkflowExecutionResumable,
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
    @Optional()
    private readonly byokService?: ByokService,
    @Optional()
    private readonly workflowSpeech?: WorkflowSpeechService,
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
      throw new BadRequestException('No failed node ID recorded');
    }

    const result = await this.workflowExecutorService.continueExistingExecution(
      runId,
      {
        data: failedRun.inputValues ?? {},
        organizationId,
        platform: 'manual',
        type: 'resume',
        userId,
      },
    );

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
    const steps = nodes.map((node) => ({
      nodeId: node.id,
      ...resolveWorkflowStepPricing(node, creditCosts),
    }));
    const inputValues = input.inputValues ?? savedRun?.inputValues ?? {};
    const speechPrices = await this.priceSpeechSteps(
      workflow,
      steps.filter(({ pricing }) => pricing === 'speech'),
      inputValues,
      organizationId,
    );

    // One step without a known price already makes the total unknown.
    const quotedCredits =
      steps.some(({ pricing }) => pricing === 'quoted') &&
      steps.every(({ pricing }) => pricing !== null)
        ? await this.quoteStepCredits(workflow, input, inputValues)
        : null;

    const resolveCredits = (
      nodeId: string,
      pricing: WorkflowStepPricing['pricing'],
    ): WorkflowStepCredits => {
      if (pricing === 'speech') {
        return speechPrices.get(nodeId)?.credits ?? null;
      }
      if (pricing !== 'quoted') {
        return pricing;
      }
      const credits = quotedCredits?.get(nodeId);
      // A media step that the quote leaves out does not run, so it is free.
      return credits === undefined && quotedCredits ? 0 : (credits ?? null);
    };
    const breakdown = steps.map(({ nodeId, nodeType, pricing }) => ({
      credits: resolveCredits(nodeId, pricing),
      ...(speechPrices.get(nodeId)?.isEstimate ? { isEstimate: true } : {}),
      nodeId,
      nodeType,
    }));
    const totalCredits = breakdown.reduce<WorkflowStepCredits>(
      (total, { credits }) =>
        total === null || credits === null ? null : total + credits,
      0,
    );
    // A guessed length never stops a run; the step holds its real price itself.
    const estimatedCredits = breakdown.reduce(
      (total, { credits, isEstimate }) =>
        isEstimate ? total + (credits ?? 0) : total,
      0,
    );

    return {
      availableCredits,
      breakdown,
      hasInsufficientCredits:
        totalCredits !== null &&
        totalCredits - estimatedCredits > availableCredits,
      ...(breakdown.some(({ isEstimate }) => isEstimate)
        ? { isEstimate: true }
        : {}),
      totalCredits,
    };
  }

  /** Speech is free on the organization's own key, else priced by its text. */
  private async priceSpeechSteps(
    workflow: WorkflowDocument,
    steps: { nodeId: string }[],
    inputValues: Record<string, unknown>,
    organizationId: string,
  ): Promise<Map<string, WorkflowSpeechEstimate>> {
    const prices = new Map<string, WorkflowSpeechEstimate>();
    if (steps.length === 0) return prices;
    const ownKey = await this.byokService?.resolveApiKey(
      organizationId,
      ByokProvider.ELEVENLABS,
    );
    for (const { nodeId } of steps) {
      prices.set(
        nodeId,
        ownKey || !this.workflowSpeech
          ? { credits: ownKey ? 0 : null, isEstimate: false }
          : await this.workflowSpeech.estimate({
              brandId:
                resolveStepText(workflow, nodeId, 'brandId', inputValues) ??
                workflow.brandId ??
                undefined,
              model: resolveStepText(workflow, nodeId, 'model', inputValues),
              organizationId,
              text: resolveStepText(workflow, nodeId, 'text', inputValues),
            }),
      );
    }
    return prices;
  }

  /** Credits per media step from the funding quote, or `null` if it cannot be quoted. */
  private async quoteStepCredits(
    workflow: WorkflowDocument,
    input: WorkflowCreditEstimateInput,
    inputValues: Record<string, unknown>,
  ): Promise<Map<string, WorkflowStepCredits> | null> {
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
                requestedNodeIds: nodeIds,
                respectLocks: false,
              }
            : { mode: 'full', respectLocks: false },
        trigger: { data: inputValues, platform: 'manual', type: 'manual' },
        workflowId: input.workflowId,
        workflowVersionId: workflow.versionId,
      });
      return new Map(breakdown.map(({ credits, nodeId }) => [nodeId, credits]));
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
    const execution = await this.workflowExecutionsService.findOne({
      id: runId,
      organizationId: organizationId,
      workflowId: workflowId,
    });

    if (!execution) {
      throw new NotFoundException('Execution run', runId);
    }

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
