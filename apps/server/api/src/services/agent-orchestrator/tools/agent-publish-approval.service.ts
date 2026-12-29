import { canThreadSourceReviewPlans } from '@api/collections/agent-threads/utils/agent-thread-mode-for-source.util';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { getSystemWorkflowCatalogEntry } from '@api/collections/workflows/system-workflow-catalog';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import { hasStoredWorkflowGenerationBrandSource } from '@api/collections/workflows/utils/workflow-generation-actor-admission.util';
import {
  assessWorkflowPublishing,
  type PublishingGraph,
  type PublishingRun,
  workflowEffectOf,
} from '@api/collections/workflows/utils/workflow-publishing.util';
import type {
  AgentPublishApprovalGate,
  AgentPublishApprovalRequirement,
  AgentRunPublishing,
} from '@api/services/agent-orchestrator/interfaces/agent-publish-approval.interface';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import { WORKFLOW_FINGERPRINT_PARAMETER } from '@api/services/agent-orchestrator/tools/agent-workflow-fingerprint-argument.util';
import {
  findInstalledCatalogCopy,
  isCatalogWorkflowKey,
  readRunInputValues,
} from '@api/services/agent-orchestrator/tools/agent-workflow-run-source.util';
import { AgentWorkflowToolCreateService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-create.service';
import { AutonomousPublishPolicyService } from '@api/services/autonomous-publishing/autonomous-publish-policy.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type {
  AgentThreadModeValue,
  CuratedActionName,
} from '@genfeedai/actions';
import { AgentAutonomyMode, AgentThreadMode } from '@genfeedai/contracts';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Settings that change when, how often or where a content agent publishes. */
const CONTENT_AGENT_SCHEDULE_KEYS = [
  'platforms',
  'postsPerWeek',
  'runFrequency',
] as const;

const GENERATED_ON_RUN = 'generated-on-run';

type PublishApprovalScope = Pick<
  ToolExecutionContext,
  'brandId' | 'organizationId'
>;

/**
 * Whether a call would publish, now or on a schedule, and so waits for a
 * person. Reads the workflow as it is now, so a call replayed after an approval
 * is judged again.
 */
@Traced()
@Injectable()
export class AgentPublishApprovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workflowsService: WorkflowsService,
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
    private readonly createService: AgentWorkflowToolCreateService,
    private readonly autoPublishPolicy: AutonomousPublishPolicyService,
  ) {}

  async resolve(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: PublishApprovalScope,
  ): Promise<AgentPublishApprovalRequirement | null> {
    if (toolName === 'execute_workflow') {
      return this.resolveRun(parameters, context);
    }
    if (toolName === 'save_content_agent') {
      return (await this.reschedulesPublishingAgent(parameters, context))
        ? {}
        : null;
    }
    const graph = await this.readScheduledGraph(toolName, parameters, context);
    if (!graph) return null;
    // The graph of a described workflow exists only once the call runs.
    if (graph === 'unknown') {
      return { workflowFingerprint: GENERATED_ON_RUN };
    }

    const assessment = await this.assess(graph, context.organizationId);
    return assessment.isPublishing
      ? { workflowFingerprint: assessment.fingerprint }
      : null;
  }

  /**
   * Decides for one call. A schedule that can publish always waits. A run waits
   * when it publishes and nothing approves it already; a replayed run always
   * claims its approval, so one approval starts one run.
   */
  async gate(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
    agentMode: AgentThreadModeValue | undefined,
  ): Promise<AgentPublishApprovalGate> {
    const requirement = await this.resolve(toolName, parameters, context);
    const approved = context.approvedWorkflowFingerprint;
    const isReplay = Boolean(context.approvedApprovalId);
    const run = requirement?.run;
    const fingerprint = requirement?.workflowFingerprint;
    const isApprovalRequired = !run
      ? requirement !== null
      : isReplay ||
        (run.isPublishing &&
          !(await this.isRunPreApproved(run, context, agentMode)));
    return {
      // An approval queued without a fingerprint keeps its own arguments.
      approvalParameters:
        fingerprint && (!isReplay || approved)
          ? { ...parameters, [WORKFLOW_FINGERPRINT_PARAMETER]: fingerprint }
          : parameters,
      isApprovalRequired,
      isChanged:
        isReplay &&
        (approved ? approved !== fingerprint : run?.isPublishing === true),
      ...(run ? { run } : {}),
    };
  }

  /**
   * Whether a publishing run may start without asking: the person set this
   * conversation to Auto, or the agent's own auto-publish setting covers every
   * destination of the run.
   */
  private async isRunPreApproved(
    run: AgentRunPublishing,
    context: ToolExecutionContext,
    agentMode: AgentThreadModeValue | undefined,
  ): Promise<boolean> {
    if (agentMode === 'auto' && (await this.isAutoChosenByPerson(context))) {
      return true;
    }
    if (!context.strategyId || !run.areDestinationsKnown) return false;
    return this.autoPublishPolicy.isAutoPublishPermitted({
      destinations: run.destinations,
      organizationId: context.organizationId,
      strategyId: context.strategyId,
    });
  }

  /**
   * A background, delegated or API-key turn may run in an Auto thread nobody
   * chose, so only a signed-in person's own turn counts.
   */
  private async isAutoChosenByPerson(
    context: ToolExecutionContext,
  ): Promise<boolean> {
    const principal = context.initiatingPrincipal;
    if (
      context.isProactive ||
      context.isSubAgent ||
      context.apiKeyContext?.isApiKey ||
      !principal ||
      principal.isApiKey ||
      !context.threadId
    ) {
      return false;
    }
    const thread = await this.prisma.agentThread.findFirst({
      select: { source: true, userId: true },
      where: {
        id: context.threadId,
        isDeleted: false,
        organizationId: context.organizationId,
      },
    });
    if (!thread || thread.source === 'proactive') return false;
    // A member of a shared thread runs in the mode they saved for themselves.
    if (thread.userId !== context.userId) return true;
    if (canThreadSourceReviewPlans(thread.source)) return true;
    // Where a host cannot review a plan, a saved Plan mode opens in Auto.
    const setting = await this.prisma.setting.findFirst({
      select: { agentMode: true },
      where: { isDeleted: false, userId: context.userId },
    });
    return setting?.agentMode !== AgentThreadMode.PLAN;
  }

  /** The workflow an `execute_workflow` call would run, assessed for that run. */
  private async resolveRun(
    parameters: Record<string, unknown>,
    context: PublishApprovalScope,
  ): Promise<AgentPublishApprovalRequirement | null> {
    const workflowId = parameters.workflowId;
    // Pricing a list run starts nothing, and the tool reports a bad id itself.
    if (typeof workflowId !== 'string' || parameters.quote === true) {
      return null;
    }
    const brandId =
      readOptionalString(parameters.brandId) ?? context.brandId ?? undefined;
    const source = await this.readRunSource(
      workflowId,
      brandId,
      context.organizationId,
    );
    if (!source) return null;

    const assessment = await this.assess(source.graph, context.organizationId, {
      inputValues: {
        ...(source.isSystem && brandId ? { brandId } : {}),
        ...readRunInputValues(parameters),
      },
      selectedNodeIds: Array.isArray(parameters.nodeIds)
        ? parameters.nodeIds.map(String)
        : undefined,
    });
    return {
      run: {
        // Each item of a list run sets its own input, so no list is complete.
        areDestinationsKnown:
          assessment.areDestinationsKnown && parameters.items === undefined,
        destinations: assessment.destinations,
        effect: workflowEffectOf(assessment),
        isDestructive: assessment.isDestructive,
        isOpenWorld: assessment.isOpenWorld,
        isPublishing: assessment.isPublishing,
        workflowName: source.name,
      },
      workflowFingerprint: assessment.fingerprint,
    };
  }

  private async readRunSource(
    workflowId: string,
    brandId: string | undefined,
    organizationId: string,
  ): Promise<{
    graph: PublishingGraph;
    isSystem: boolean;
    name: string;
  } | null> {
    const system = this.systemWorkflowRunner.getWorkflow(workflowId);
    if (system) {
      return { graph: system.definition, isSystem: true, name: system.label };
    }
    if (!isCatalogWorkflowKey(workflowId, this.systemWorkflowRunner)) {
      const workflow = await this.readWorkflow(workflowId, organizationId);
      return workflow && toRunSource(workflow);
    }
    const copy = await findInstalledCatalogCopy(this.workflowsService, {
      brandId,
      organizationId,
      workflowKey: workflowId,
    });
    if (copy) return toRunSource(copy);
    const template = WORKFLOW_TEMPLATES[workflowId];
    const graph = { ...template, brandId, nodes: template.nodes ?? [] };
    // The tool refuses a generating template without a brand before installing.
    return hasStoredWorkflowGenerationBrandSource(brandId, graph) === false
      ? null
      : { graph, isSystem: false, name: template.name };
  }

  private assess(
    graph: PublishingGraph,
    organizationId: string,
    run?: PublishingRun,
  ) {
    return assessWorkflowPublishing(
      graph,
      (workflowId, versionId) =>
        this.readChildGraph(workflowId, versionId, organizationId),
      run,
    );
  }
  private async readScheduledGraph(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: Pick<ToolExecutionContext, 'organizationId'>,
  ): Promise<PublishingGraph | 'unknown' | null> {
    switch (toolName) {
      case 'create_workflow':
        return this.createService.describeScheduledGraph(parameters);
      case 'install_system_workflow': {
        const entry = getSystemWorkflowCatalogEntry(
          readOptionalString(parameters.canonicalId) ?? '',
        );
        return entry?.isScheduleEnabled && entry.schedule ? entry : null;
      }
      case 'set_workflow_schedule': {
        const workflowId = readOptionalString(parameters.workflowId);
        // Pausing a schedule publishes nothing.
        if (parameters.enabled !== true || !workflowId) return null;
        // A missing workflow is reported by the tool itself.
        return await this.readWorkflow(workflowId, context.organizationId);
      }
      default:
        return null;
    }
  }

  private async readWorkflow(workflowId: string, organizationId: string) {
    const workflow = await this.workflowsService.findOne({
      id: workflowId,
      isDeleted: false,
      organizationId,
    });
    return workflow ?? null;
  }

  private async readChildGraph(
    workflowId: string,
    workflowVersionId: string | undefined,
    organizationId: string,
  ): Promise<PublishingGraph | undefined> {
    const system = this.systemWorkflowRunner.getWorkflow(workflowId);
    if (system) return system.definition;
    if (!workflowVersionId) {
      return (await this.readWorkflow(workflowId, organizationId)) ?? undefined;
    }
    const version = await this.prisma.workflowVersion.findFirst({
      select: { graph: true },
      where: { id: workflowVersionId, organizationId, workflowId },
    });
    return version ? readRecord(version.graph) : undefined;
  }

  private async reschedulesPublishingAgent(
    parameters: Record<string, unknown>,
    context: Pick<ToolExecutionContext, 'organizationId'>,
  ): Promise<boolean> {
    const strategyId = readOptionalString(parameters.strategyId);
    if (
      !strategyId ||
      parameters.autoPublish === false ||
      CONTENT_AGENT_SCHEDULE_KEYS.every((key) => parameters[key] === undefined)
    ) {
      return false;
    }
    const strategy = await this.prisma.agentStrategy.findFirst({
      select: { config: true, policies: true },
      where: {
        id: strategyId,
        isDeleted: false,
        organizationId: context.organizationId,
      },
    });
    return (
      readRecord(strategy?.config).autonomyMode ===
        AgentAutonomyMode.AUTO_PUBLISH ||
      readRecord(readRecord(strategy?.policies).publishPolicy)
        .autoPublishEnabled === true
    );
  }
}

function toRunSource(
  workflow: PublishingGraph & { label?: string | null; name?: string | null },
) {
  return {
    graph: workflow,
    isSystem: false,
    name: workflow.label ?? workflow.name ?? 'Untitled workflow',
  };
}
