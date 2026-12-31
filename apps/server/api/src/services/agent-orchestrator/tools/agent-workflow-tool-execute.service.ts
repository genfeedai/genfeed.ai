import { buildLimitedCallerRunWhere } from '@api/collections/workflow-executions/services/limited-caller-runs.util';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import type { WorkflowInputVariable } from '@api/collections/workflows/schemas/workflow.schema';
import { BatchWorkflowExecutionService } from '@api/collections/workflows/services/batch-workflow-execution.service';
import {
  getDefaultInputValuesFromWorkflowData,
  getMissingRequiredInputKeys,
} from '@api/collections/workflows/services/workflow-create-payload.util';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { WorkflowRunVariationsService } from '@api/collections/workflows/services/workflow-run-variations.service';
import { WorkflowSchedulerService } from '@api/collections/workflows/services/workflow-scheduler.service';
import { WorkflowTemplateSummaryService } from '@api/collections/workflows/services/workflow-template-summary.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-definition';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import { computeNextRunAtOrThrow } from '@api/collections/workflows/utils/cron-schedule.util';
import { withWorkflowBrandInput } from '@api/collections/workflows/utils/workflow-brand-input.util';
import { hasStoredWorkflowGenerationBrandSource } from '@api/collections/workflows/utils/workflow-generation-actor-admission.util';
import { SYSTEM_WORKFLOW_RUNNER } from '@api/collections/workflows/workflows.tokens';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { omitLimitedRunCredits } from '@api/helpers/utils/response/omit-run-credits.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { actingBrandWhere } from '@api/services/agent-orchestrator/tools/agent-tool-key-brand.util';
import {
  readOptionalNumber,
  readOptionalString,
} from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import {
  findInstalledCatalogCopy,
  isCatalogWorkflowKey,
  readRunInputValues,
} from '@api/services/agent-orchestrator/tools/agent-workflow-run-source.util';
import { resolveToolSchedulePrincipal } from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import {
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
  WorkflowTrigger,
} from '@genfeedai/contracts';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { toAgentScopeMetadata } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
} from '@nestjs/common';

/**
 * List / inspect / duplicate / schedule / run / execute workflow tools.
 */
@Traced()
@Injectable()
export class AgentWorkflowToolExecuteService {
  constructor(
    private readonly workflowsService: WorkflowsService,
    private readonly workflowExecutorService: WorkflowExecutorService,
    private readonly workflowSchedulerService: WorkflowSchedulerService,
    private readonly workflowExecutionsService: WorkflowExecutionsService,
    @Inject(SYSTEM_WORKFLOW_RUNNER)
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
    private readonly batchWorkflowExecutionService: BatchWorkflowExecutionService,
    private readonly templateSummaryService: WorkflowTemplateSummaryService,
    private readonly runVariationsService: WorkflowRunVariationsService,
  ) {}

  async listWorkflows(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const limit = (params.limit as number) || 10;
    const workflows = await this.workflowsService.findAll(
      {
        where: {
          isDeleted: false,
          organizationId: ctx.organizationId,
          ...actingBrandWhere(ctx),
        },
        orderBy: { updatedAt: -1 },
      },
      {},
    );
    const docs = (workflows.docs ?? []).slice(0, limit);

    return {
      creditsUsed: 0,
      data: {
        count: docs.length,
        workflows: docs.map((w) => {
          const workflow = w as unknown as Record<string, unknown>;
          return {
            description: workflow.description,
            id: String(workflow.id),
            name: workflow.name,
            status: workflow.status,
            updatedAt: workflow.updatedAt,
          };
        }),
      },
      success: true,
    };
  }

  /** The catalog, or the workflows that make a deliverable such as "youtube thumbnail". */
  async listWorkflowTemplates(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const templates = await this.templateSummaryService.list(
      ctx.organizationId,
      readOptionalString(params.query),
    );
    return {
      creditsUsed: 0,
      data: {
        count: templates.length,
        templates: templates.map((template) => ({
          category: template.category,
          description: template.description,
          estimate: template.estimate,
          inputs: template.inputs,
          key: template.key,
          name: template.name,
          outputs: template.outputs,
          variations: template.variations,
        })),
      },
      success: true,
    };
  }

  async inspectWorkflow(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const workflowId = readOptionalString(params.workflowId);
    if (!workflowId) {
      return {
        creditsUsed: 0,
        error: 'workflowId is required',
        success: false,
      };
    }

    const workflow = await this.workflowsService.findOne({
      id: workflowId,
      isDeleted: false,
      organizationId: ctx.organizationId,
    });

    if (!workflow) {
      return {
        creditsUsed: 0,
        error: `Workflow ${workflowId} not found`,
        success: false,
      };
    }

    return {
      creditsUsed: 0,
      data: {
        workflow: this.mapWorkflowForTool(
          workflow as unknown as Record<string, unknown>,
        ),
      },
      success: true,
    };
  }

  async duplicateWorkflow(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const workflowId = readOptionalString(params.workflowId);
    if (!workflowId) {
      return {
        creditsUsed: 0,
        error: 'workflowId is required',
        success: false,
      };
    }

    const workflow = await this.workflowsService.cloneWorkflow(
      workflowId,
      ctx.userId,
      ctx.organizationId,
      ctx.brandId,
      undefined,
      // An enabled schedule on the copy is bound to the authenticated caller,
      // never to the source workflow's owner; a system turn stays unbound.
      resolveToolSchedulePrincipal(ctx),
    );

    return {
      creditsUsed: 0,
      data: {
        workflow: this.mapWorkflowForTool(
          workflow as unknown as Record<string, unknown>,
        ),
      },
      success: true,
    };
  }

  async setWorkflowSchedule(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const workflowId = readOptionalString(params.workflowId);
    const enabled =
      typeof params.enabled === 'boolean' ? params.enabled : undefined;

    if (!workflowId || enabled === undefined) {
      return {
        creditsUsed: 0,
        error: 'workflowId and enabled are required',
        success: false,
      };
    }

    const schedule = readOptionalString(params.schedule);
    const requestedTimezone = readOptionalString(params.timezone);
    if (enabled === true && !schedule) {
      return {
        creditsUsed: 0,
        error: 'schedule is required when enabling a workflow schedule',
        success: false,
      };
    }

    const workflow = await this.workflowsService.findOne({
      id: workflowId,
      isDeleted: false,
      organizationId: ctx.organizationId,
    });

    if (!workflow) {
      throw new NotFoundException('Workflow', workflowId);
    }

    // Partial-update semantics matching PATCH /workflows/:workflowId: an
    // omitted field keeps the stored value, so disabling without a new cron
    // pauses the schedule instead of wiping cron and timezone.
    const effectiveSchedule = schedule ?? workflow.schedule ?? null;
    const effectiveTimezone = requestedTimezone ?? workflow.timezone ?? 'UTC';

    if (schedule) {
      try {
        computeNextRunAtOrThrow(schedule, effectiveTimezone);
      } catch {
        throw new BadRequestException(
          `Invalid cron expression "${schedule}" for timezone "${effectiveTimezone}". Use a valid cron expression such as "0 9 * * 1-5".`,
        );
      }
    }

    const updatedWorkflow = await this.workflowSchedulerService.updateSchedule(
      workflowId,
      ctx.organizationId,
      effectiveSchedule,
      effectiveTimezone,
      enabled,
      // The authenticated user or API key this turn acts for. A system turn has
      // none, so its enabled schedule is saved unbound (held in Cloud).
      resolveToolSchedulePrincipal(ctx),
    );

    if (!updatedWorkflow) {
      throw new NotFoundException('Workflow', workflowId);
    }

    return {
      creditsUsed: 0,
      data: {
        enabled: updatedWorkflow.isScheduleEnabled ?? false,
        schedule: updatedWorkflow.schedule ?? null,
        timezone: updatedWorkflow.timezone ?? effectiveTimezone,
        workflowId: String(updatedWorkflow.id),
      },
      success: true,
    };
  }

  async listWorkflowRuns(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const workflowId = readOptionalString(params.workflowId);
    const status = readOptionalString(params.status);
    const trigger = readOptionalString(params.trigger);
    const limit = readOptionalNumber(params.limit) ?? 20;
    const offset = readOptionalNumber(params.offset) ?? 0;
    const page = offset > 0 ? Math.floor(offset / limit) + 1 : 1;

    const where: Record<string, unknown> = {
      isDeleted: false,
      organizationId: ctx.organizationId,
      ...buildLimitedCallerRunWhere(ctx.organizationId, ctx.userId),
    };
    if (workflowId) where.workflowId = workflowId;
    if (status) where.status = status;
    if (trigger) where.trigger = trigger;
    const brandWhere = actingBrandWhere(ctx);
    // A run belongs to its workflow's brand.
    if (brandWhere.AND) where.workflow = brandWhere;

    const result = await this.workflowExecutionsService.findCustomerPage(
      ctx.organizationId,
      { orderBy: { createdAt: -1 }, where },
      { limit, page },
    );

    return {
      creditsUsed: 0,
      data: {
        count: result.docs?.length ?? 0,
        runs: omitLimitedRunCredits(result.docs ?? []),
      },
      success: true,
    };
  }

  async getWorkflowRun(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const runId = readOptionalString(params.runId);
    if (!runId) {
      return {
        creditsUsed: 0,
        error: 'runId is required',
        success: false,
      };
    }

    const found = await this.workflowExecutionsService.findOne({
      id: runId,
      organizationId: ctx.organizationId,
      ...buildLimitedCallerRunWhere(ctx.organizationId, ctx.userId),
    });

    if (!found) {
      return {
        creditsUsed: 0,
        error: `Workflow run ${runId} not found`,
        success: false,
      };
    }

    const [run] = await this.workflowExecutionsService.withCharges(
      ctx.organizationId,
      [found],
    );

    // A run over a list also reports each item, in the order the list was given.
    const batch = await this.batchWorkflowExecutionService.readBatchResults(
      ctx.organizationId,
      runId,
    );

    // A run of a workflow with variation branches also reports each branch
    // with its Library asset id, the skipped ones included.
    const variations = await this.runVariationsService.read(
      ctx.organizationId,
      runId,
    );

    return {
      creditsUsed: 0,
      data: {
        ...(batch ? { batch } : {}),
        run: omitLimitedRunCredits(run),
        ...(variations ? { variations } : {}),
      },
      success: true,
    };
  }

  async executeWorkflow(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const requestedId = params.workflowId as string;
    const inputValues = readRunInputValues(params);

    const paramsError = this.validateExecuteWorkflowParams(params);
    if (paramsError) return paramsError;

    // A catalog key runs in one call: it is installed into the workspace first
    // (once; a later run reuses that copy), then run like any saved workflow.
    const installed = await this.installCatalogWorkflow(
      requestedId,
      readOptionalString(params.brandId) ?? ctx.brandId,
      ctx,
    );
    if (installed && 'error' in installed) {
      return { creditsUsed: 0, error: installed.error, success: false };
    }
    const workflowId = installed?.workflowId ?? requestedId;

    if (params.items !== undefined) {
      return withInstalledCopy(
        await this.executeItemBatch(workflowId, inputValues, params, ctx),
        installed,
      );
    }

    const nodeIds = params.nodeIds as string[] | undefined;
    const respectLocks = params.respectLocks !== false;
    const tenantScope = {
      isDeleted: false,
      organizationId: ctx.organizationId,
    };

    const systemWorkflow = this.systemWorkflowRunner.getWorkflow(workflowId);
    if (systemWorkflow && nodeIds) {
      return {
        creditsUsed: 0,
        error:
          'Partial execution requires a saved workflow. Install the system workflow before selecting nodes.',
        success: false,
      };
    }
    if (systemWorkflow) {
      return this.executeSystemWorkflow(
        systemWorkflow,
        workflowId,
        inputValues,
        ctx,
        tenantScope,
      );
    }

    return withInstalledCopy(
      await this.executeSavedWorkflow(
        workflowId,
        inputValues,
        nodeIds,
        respectLocks,
        ctx,
        tenantScope,
      ),
      installed,
    );
  }

  /**
   * A catalog key (`youtube-thumbnail-script`) names a pinned workflow, not a
   * saved one. Returns the copy to run for the caller's brand: the one an
   * earlier run installed, else a fresh install of the pinned definition under
   * that brand, as the install action does. A template that generates images
   * or video is refused before any install when no brand is resolved, since
   * its runs fail admission without one. Null for a saved workflow id or a
   * system workflow.
   */
  private async installCatalogWorkflow(
    workflowKey: string,
    brandId: string | undefined,
    ctx: ToolExecutionContext,
  ): Promise<
    | { key: string; workflowId: string; reused: boolean }
    | { error: string }
    | null
  > {
    if (!isCatalogWorkflowKey(workflowKey, this.systemWorkflowRunner)) {
      return null;
    }

    const template = WORKFLOW_TEMPLATES[workflowKey];
    if (
      hasStoredWorkflowGenerationBrandSource(brandId, {
        nodes: template.nodes ?? [],
      }) === false
    ) {
      return {
        error: `Workflow ${workflowKey} generates media and needs a brand. Select a brand, or pass brandId, then run it again.`,
      };
    }

    const existing = await findInstalledCatalogCopy(this.workflowsService, {
      brandId,
      organizationId: ctx.organizationId,
      workflowKey,
    });
    if (existing) {
      return {
        key: workflowKey,
        reused: true,
        workflowId: String(existing.id),
      };
    }

    const workflow = await this.workflowsService.createWorkflow(
      ctx.userId,
      ctx.organizationId,
      {
        isScheduleEnabled: false,
        label: template.name,
        metadata: {
          createdFrom: 'agent',
          sourceTemplateId: workflowKey,
          sourceType: 'seeded-template',
        },
        templateId: workflowKey,
        trigger: WorkflowTrigger.MANUAL,
      },
      brandId,
      resolveToolSchedulePrincipal(ctx),
    );
    return { key: workflowKey, reused: false, workflowId: String(workflow.id) };
  }

  /**
   * One run per item, each feeding `itemInputKey`; `variables` are the inputs
   * every item shares. With `quote` it prices the batch and starts nothing.
   */
  private async executeItemBatch(
    workflowId: string,
    baseInput: Record<string, unknown>,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (this.systemWorkflowRunner.getWorkflow(workflowId)) {
      return {
        creditsUsed: 0,
        error:
          'A run over a list needs a saved workflow. Install the system workflow first.',
        success: false,
      };
    }
    const batch = {
      baseInput,
      itemInputKey: params.itemInputKey as string,
      items: params.items as unknown[],
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      workflowId,
    };

    try {
      if (params.quote === true) {
        return {
          creditsUsed: 0,
          data: {
            quote:
              await this.batchWorkflowExecutionService.quoteItemBatch(batch),
            workflowId,
          },
          success: true,
        };
      }
      const runId =
        await this.batchWorkflowExecutionService.startItemBatchExecution(batch);
      return {
        creditsUsed: 0,
        data: {
          runId,
          itemCount: batch.items.length,
          status: 'queued',
          workflowId,
        },
        success: true,
      };
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        return { creditsUsed: 0, error: error.message, success: false };
      }
      throw error;
    }
  }

  private validateExecuteWorkflowParams(
    params: Record<string, unknown>,
  ): AgentToolResult | null {
    if (typeof params.workflowId !== 'string' || !params.workflowId.trim()) {
      return {
        creditsUsed: 0,
        error: 'workflowId is required',
        success: false,
      };
    }
    const nodeIds = params.nodeIds;
    if (
      nodeIds !== undefined &&
      (!Array.isArray(nodeIds) ||
        nodeIds.length === 0 ||
        nodeIds.some(
          (id) => typeof id !== 'string' || id.trim().length === 0,
        ) ||
        new Set(nodeIds).size !== nodeIds.length)
    ) {
      return {
        creditsUsed: 0,
        error: 'nodeIds must be a nonempty array of unique node IDs',
        success: false,
      };
    }
    if (params.items !== undefined) {
      if (!Array.isArray(params.items) || params.items.length === 0) {
        return {
          creditsUsed: 0,
          error: 'items must be a nonempty list',
          success: false,
        };
      }
      if (!readOptionalString(params.itemInputKey)) {
        return {
          creditsUsed: 0,
          error:
            'itemInputKey is required with items: the key of the workflow input each item feeds. Read the keys with get_workflow_inputs.',
          success: false,
        };
      }
      if (nodeIds !== undefined) {
        return {
          creditsUsed: 0,
          error: 'items cannot be combined with nodeIds',
          success: false,
        };
      }
    }
    if (
      params.variations !== undefined &&
      (!Number.isInteger(params.variations) ||
        (params.variations as number) < 1)
    ) {
      return {
        creditsUsed: 0,
        error: 'variations must be a whole number of 1 or more',
        success: false,
      };
    }
    if (params.quote !== undefined && typeof params.quote !== 'boolean') {
      return {
        creditsUsed: 0,
        error: 'quote must be a boolean',
        success: false,
      };
    }
    if (params.quote === true && params.items === undefined) {
      return {
        creditsUsed: 0,
        error:
          'quote prices a run over a list: pass items (one item prices a single run)',
        success: false,
      };
    }
    if (
      params.respectLocks !== undefined &&
      typeof params.respectLocks !== 'boolean'
    ) {
      return {
        creditsUsed: 0,
        error: 'respectLocks must be a boolean',
        success: false,
      };
    }
    return null;
  }

  private async executeSystemWorkflow(
    systemWorkflow: SystemWorkflowGraphDefinition,
    workflowId: string,
    inputValues: Record<string, unknown>,
    ctx: ToolExecutionContext,
    tenantScope: { isDeleted: boolean; organizationId: string },
  ): Promise<AgentToolResult> {
    const mergedInputValues = this.mergeSystemWorkflowInputs(
      systemWorkflow.definition.inputVariables ?? [],
      inputValues,
      ctx.brandId,
    );
    const missingKeys = this.missingRequiredInputKeys(
      systemWorkflow.definition.inputVariables ?? [],
      mergedInputValues,
    );
    if (missingKeys.length > 0) {
      return {
        creditsUsed: 0,
        error: `Missing required workflow inputs: ${missingKeys.join(', ')}. Use get_workflow_inputs to discover expected variables.`,
        success: false,
      };
    }

    const { provenance, result } = await this.systemWorkflowRunner.runWorkflow({
      actionType: workflowId,
      canonicalId: workflowId,
      inputValues: mergedInputValues,
      metadata: { origin: 'agent' },
      organizationId: tenantScope.organizationId,
      source: 'AgentWorkflowToolExecuteService.executeWorkflow',
      userId: ctx.userId,
    });

    return {
      creditsUsed: 0,
      data: {
        id: provenance.executionId,
        result,
        status: WorkflowExecutionStatus.COMPLETED,
        workflowId,
      },
      success: true,
    };
  }

  private async executeSavedWorkflow(
    workflowId: string,
    inputValues: Record<string, unknown>,
    nodeIds: string[] | undefined,
    respectLocks: boolean,
    ctx: ToolExecutionContext,
    tenantScope: { isDeleted: boolean; organizationId: string },
  ): Promise<AgentToolResult> {
    const workflow = await this.workflowsService.findOne({
      id: workflowId,
      ...tenantScope,
    });

    if (!workflow) {
      return {
        creditsUsed: 0,
        error: `Workflow ${workflowId} not found`,
        success: false,
      };
    }

    if (nodeIds) {
      const knownNodeIds = new Set(
        (workflow.nodes ?? []).map((node) => node.id),
      );
      const invalidNodeIds = nodeIds.filter((id) => !knownNodeIds.has(id));
      if (invalidNodeIds.length > 0) {
        return {
          creditsUsed: 0,
          error: `Invalid node IDs: ${invalidNodeIds.join(', ')}`,
          success: false,
        };
      }
      const selectedLocks = respectLocks
        ? nodeIds.filter((id) => (workflow.lockedNodeIds ?? []).includes(id))
        : [];
      if (selectedLocks.length > 0) {
        return {
          creditsUsed: 0,
          error: `Selected nodes are locked: ${selectedLocks.join(', ')}. Unlock them before rerunning, or include all required dependencies and set respectLocks to false.`,
          success: false,
        };
      }
    }

    const missingKeys = getMissingRequiredInputKeys(
      workflow,
      withWorkflowBrandInput(workflow, {
        ...getDefaultInputValuesFromWorkflowData(workflow),
        ...inputValues,
      }),
    );

    if (missingKeys.length > 0) {
      return {
        creditsUsed: 0,
        error: `Missing required workflow inputs: ${missingKeys.join(', ')}. Use get_workflow_inputs to discover expected variables.`,
        success: false,
      };
    }

    if (nodeIds) {
      const result =
        await this.workflowExecutorService.executePartialWorkflowDocument(
          workflow,
          ctx.userId,
          ctx.organizationId,
          nodeIds,
          respectLocks,
          inputValues,
          ctx.validatedScope,
        );
      return {
        creditsUsed: 0,
        data: {
          id: result.executionId,
          nodeIds,
          respectLocks,
          status: result.status,
          workflowId,
        },
        success: String(result.status).toLowerCase() !== 'failed',
        ...(String(result.status).toLowerCase() === 'failed'
          ? {
              error:
                result.error ||
                'Partial workflow execution failed. Ensure every upstream dependency is selected or has an explicitly locked cached output.',
            }
          : {}),
      };
    }

    const result = ctx.validatedScope
      ? await this.workflowExecutorService.executeManualWorkflow(
          workflowId,
          ctx.userId,
          ctx.organizationId,
          inputValues,
          { agentScope: toAgentScopeMetadata(ctx.validatedScope) },
          WorkflowExecutionTrigger.MANUAL,
          ctx.validatedScope,
        )
      : await this.workflowExecutorService.executeManualWorkflow(
          workflowId,
          ctx.userId,
          ctx.organizationId,
          inputValues,
        );

    return {
      creditsUsed: 0,
      data: {
        id: result.executionId,
        status: result.status,
        workflowId,
      },
      success: true,
    };
  }

  async getWorkflowInputs(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const workflowId = params.workflowId as string;

    const systemWorkflow = this.systemWorkflowRunner.getWorkflow(workflowId);
    if (systemWorkflow) {
      return {
        creditsUsed: 0,
        data: {
          inputs: this.mapWorkflowInputVariables(
            systemWorkflow.definition.inputVariables ?? [],
          ),
          workflowId: systemWorkflow.canonicalId,
          workflowName: systemWorkflow.label,
        },
        success: true,
      };
    }

    // A catalog key reads the template itself: no copy is created to see its
    // inputs, and the price of one run comes with them.
    const template = await this.templateSummaryService.get(
      workflowId,
      ctx.organizationId,
    );
    if (template) {
      return {
        creditsUsed: 0,
        data: {
          estimate: template.estimate,
          inputs: template.inputs,
          outputs: template.outputs,
          variations: template.variations,
          workflowId: template.key,
          workflowName: template.name,
        },
        success: true,
      };
    }

    const workflow = await this.workflowsService.findOne({
      id: workflowId,
      isDeleted: false,
      organizationId: ctx.organizationId,
    });

    if (!workflow) {
      return {
        creditsUsed: 0,
        error: `Workflow ${workflowId} not found`,
        success: false,
      };
    }

    const inputs = this.mapWorkflowInputVariables(
      workflow.inputVariables ?? [],
    );

    return {
      creditsUsed: 0,
      data: {
        inputs,
        workflowId: String(workflow.id),
        workflowName:
          (workflow as unknown as Record<string, unknown>).name ??
          (workflow as unknown as Record<string, unknown>).label ??
          null,
      },
      success: true,
    };
  }

  private mergeSystemWorkflowInputs(
    inputVariables: WorkflowInputVariable[],
    inputValues: Record<string, unknown>,
    brandId: string | undefined,
  ): Record<string, unknown> {
    const merged: Record<string, unknown> = { ...inputValues };
    for (const variable of inputVariables) {
      if (
        merged[variable.key] === undefined &&
        variable.defaultValue !== undefined
      ) {
        merged[variable.key] = variable.defaultValue;
      }
    }
    if (brandId && merged.brandId === undefined) {
      merged.brandId = brandId;
    }
    return merged;
  }

  private missingRequiredInputKeys(
    inputVariables: WorkflowInputVariable[],
    inputValues: Record<string, unknown>,
  ): string[] {
    return inputVariables
      .filter((variable) => variable.required && !(variable.key in inputValues))
      .map((variable) => variable.key);
  }

  private mapWorkflowInputVariables(inputVariables: WorkflowInputVariable[]) {
    return inputVariables.map((variable) => ({
      defaultValue: variable.defaultValue ?? null,
      description: variable.description ?? null,
      key: variable.key,
      label: variable.label,
      required: variable.required ?? false,
      type: variable.type,
      ...(variable.validation ? { validation: variable.validation } : {}),
    }));
  }

  private mapWorkflowForTool(
    workflow: Record<string, unknown>,
  ): Record<string, unknown> {
    const nodes = Array.isArray(workflow.nodes) ? workflow.nodes : [];
    const edges = Array.isArray(workflow.edges) ? workflow.edges : [];

    return {
      description: workflow.description,
      edgeCount: edges.length,
      id: String(workflow.id ?? ''),
      inputVariables: Array.isArray(workflow.inputVariables)
        ? workflow.inputVariables
        : [],
      isScheduleEnabled: workflow.isScheduleEnabled,
      label: workflow.label ?? workflow.name,
      lifecycle: workflow.lifecycle,
      metadata: workflow.metadata,
      nodeCount: nodes.length,
      schedule: workflow.schedule,
      status: workflow.status,
      timezone: workflow.timezone,
      updatedAt: workflow.updatedAt,
    };
  }
}

/** Says which workspace copy a catalog key ran, so the agent can reuse its id. */
function withInstalledCopy(
  result: AgentToolResult,
  installed: { key: string; reused: boolean; workflowId: string } | null,
): AgentToolResult {
  if (!installed || !result.success) return result;
  return {
    ...result,
    data: {
      ...(result.data as Record<string, unknown>),
      catalogKey: installed.key,
      installedWorkflowId: installed.workflowId,
      installedNow: !installed.reused,
    },
  };
}
