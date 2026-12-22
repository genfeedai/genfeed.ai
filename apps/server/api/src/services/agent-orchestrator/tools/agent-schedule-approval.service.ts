import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { getSystemWorkflowCatalogEntry } from '@api/collections/workflows/system-workflow-catalog';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import {
  assessWorkflowPublishing,
  type PublishingGraph,
} from '@api/collections/workflows/utils/workflow-publishing.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import { AgentWorkflowToolCreateService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-create.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { CuratedActionName } from '@genfeedai/actions';
import { AgentAutonomyMode } from '@genfeedai/contracts';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** A call that needs a person's approval because it schedules publishing. */
export interface AgentScheduleApprovalRequirement {
  /**
   * The workflow as assessed, stored with the approval so a later change to it
   * asks again. Absent for a content agent, which schedules no workflow.
   */
  workflowFingerprint?: string;
}

/** Settings that change when, how often or where a content agent publishes. */
const CONTENT_AGENT_SCHEDULE_KEYS = [
  'platforms',
  'postsPerWeek',
  'runFrequency',
] as const;

const GENERATED_ON_RUN = 'generated-on-run';

/**
 * Whether a call would put publishing on a schedule. Reads the workflow as it
 * is now, so a call replayed after an approval is judged again.
 */
@Traced()
@Injectable()
export class AgentScheduleApprovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workflowsService: WorkflowsService,
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
    private readonly createService: AgentWorkflowToolCreateService,
  ) {}

  async resolve(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: Pick<ToolExecutionContext, 'organizationId'>,
  ): Promise<AgentScheduleApprovalRequirement | null> {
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

    const assessment = await assessWorkflowPublishing(
      graph,
      (workflowId, versionId) =>
        this.readChildGraph(workflowId, versionId, context.organizationId),
    );
    return assessment.isPublishing
      ? { workflowFingerprint: assessment.fingerprint }
      : null;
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

  private async readWorkflow(
    workflowId: string,
    organizationId: string,
  ): Promise<PublishingGraph | null> {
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
