import { TrendsService } from '@api/collections/trends/services/trends.service';
import type {
  WorkflowInputVariable,
  WorkflowVisualNode,
} from '@api/collections/workflows/schemas/workflow.schema';
import {
  type WorkflowDocumentShape,
  WorkflowEngineConverterService,
} from '@api/collections/workflows/services/workflow-engine-converter.service';
import { WorkflowEngineExecutorRegistryService } from '@api/collections/workflows/services/workflow-engine-executor-registry.service';
import { WorkflowTrendPublishExecutorRegistrarService } from '@api/collections/workflows/services/workflow-trend-publish-executor-registrar.service';
import { admitTenantActionsOnly } from '@api/collections/workflows/utils/reserved-system-action-admission.util';
import { describeWorkflowStepError } from '@api/collections/workflows/utils/workflow-step-error.util';
import type {
  ActionAdmission,
  ExecutableNode,
  ExecutableWorkflow,
  ExecutionOptions,
  ExecutionRunResult,
  NodeExecutionResult,
  NodeExecutor,
} from '@genfeedai/workflows/engine';
import {
  DEFAULT_CREDIT_COSTS,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';

/**
 * Bridges NestJS services with the pure workflow-engine package.
 *
 * The adapter owns the engine instance and public execution/conversion API.
 * Executor registration is delegated to cohesive API-local registrar services.
 */
@Traced()
@Injectable()
export class WorkflowEngineAdapterService implements OnApplicationBootstrap {
  private readonly logContext = 'WorkflowEngineAdapterService';
  private readonly engine: WorkflowEngine;
  private readonly converter = new WorkflowEngineConverterService();
  private actionAdmission: ActionAdmission = admitTenantActionsOnly;

  constructor(
    private readonly loggerService: LoggerService,
    registry: WorkflowEngineExecutorRegistryService,
    private readonly trendPublishRegistrar: WorkflowTrendPublishExecutorRegistrarService,
  ) {
    this.engine = new WorkflowEngine({
      admitAction: (request) => this.actionAdmission(request),
      creditCosts: DEFAULT_CREDIT_COSTS,
      describeError: describeWorkflowStepError,
      maxConcurrency: 3,
    });
    registry.register(this.engine);
  }

  /** Every action executor runs behind this, however it was registered. */
  useActionAdmission(admission: ActionAdmission): void {
    this.actionAdmission = admission;
  }

  registerExecutor(nodeType: string, executor: NodeExecutor): void {
    this.engine.registerExecutor(nodeType, executor);
  }

  /**
   * One line once every registrar has run. A line per executor was hundreds of
   * lines at every boot and buried the lines that matter.
   */
  onApplicationBootstrap(): void {
    this.loggerService.debug(
      `${this.logContext} registered ${this.engine.getRegisteredActionIds().length} workflow executors`,
    );
  }

  getRegisteredActionIds(): string[] {
    return this.engine.getRegisteredActionIds();
  }

  convertToExecutableWorkflow(
    workflowDoc: WorkflowDocumentShape,
  ): ExecutableWorkflow {
    return this.converter.convertToExecutableWorkflow(workflowDoc);
  }

  applyRuntimeInputValues(
    workflowDoc: {
      inputVariables?: WorkflowInputVariable[];
      nodes?: WorkflowVisualNode[];
    },
    executableWorkflow: ExecutableWorkflow,
    inputValues: Record<string, unknown> = {},
    options: { selectedNodeIds?: readonly string[] } = {},
  ): ExecutableWorkflow {
    return this.converter.applyRuntimeInputValues(
      workflowDoc,
      executableWorkflow,
      inputValues,
      options,
    );
  }

  async executeWorkflow(
    workflow: ExecutableWorkflow,
    options: ExecutionOptions = {},
  ): Promise<ExecutionRunResult> {
    this.loggerService.log(`${this.logContext} executing workflow`, {
      nodeIds: options.nodeIds,
      workflowId: workflow.id,
    });
    const result = await this.engine.execute(workflow, options);
    this.loggerService.log(`${this.logContext} workflow execution completed`, {
      completedAt: result.completedAt,
      status: result.status,
      totalCreditsUsed: result.totalCreditsUsed,
      workflowId: workflow.id,
    });
    return result;
  }

  executeNode(
    node: ExecutableNode,
    inputs: Map<string, unknown>,
    workflow: ExecutableWorkflow,
    options: ExecutionOptions = {},
  ): Promise<NodeExecutionResult> {
    return this.engine.executeNode(node, inputs, workflow, options);
  }

  estimateCredits(nodes: ExecutableNode[]): number {
    return this.engine.estimateCredits(nodes);
  }

  applyScheduledDigestCharge(
    workflowId: string,
    summaries: Array<{ nodeType: string; output?: Record<string, unknown> }>,
  ): Promise<void> {
    return this.trendPublishRegistrar.applyScheduledDigestCharge(
      workflowId,
      summaries,
    );
  }

  buildDigestTrends(
    trends: TrendsService,
    topN: number,
    minViralScore: number,
    platforms: string[],
    organizationId?: string,
  ) {
    return this.trendPublishRegistrar.buildDigestTrends(
      trends,
      topN,
      minViralScore,
      platforms,
      organizationId,
    );
  }

  collectDigestTrends(
    trends: TrendsService,
    topN: number,
    minViralScore: number,
    platforms: string[],
    organizationId?: string,
    excludeKeys?: ReadonlySet<string>,
  ) {
    return this.trendPublishRegistrar.collectDigestTrends(
      trends,
      topN,
      minViralScore,
      platforms,
      organizationId,
      excludeKeys,
    );
  }
}
