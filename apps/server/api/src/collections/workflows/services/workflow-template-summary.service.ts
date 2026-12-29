import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import {
  WORKFLOW_TEMPLATES,
  type WorkflowTemplate,
} from '@api/collections/workflows/templates/workflow-templates';
import { resolveWorkflowStepPricing } from '@api/collections/workflows/utils/workflow-credit-estimate.util';
import {
  assessWorkflowPublishing,
  type PublishingGraph,
  workflowEffectOf,
} from '@api/collections/workflows/utils/workflow-publishing.util';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import type { McpDeclaredRun, McpWorkflowEffect } from '@genfeedai/actions';
import {
  NANO_BANANA_DEFAULT_RESOLUTION,
  normalizeNanoBananaResolution,
} from '@genfeedai/contracts/constants/nano-banana-resolution.constant';
import {
  estimateWorkflowTemplateCredits,
  searchWorkflowTemplates,
  summarizeWorkflowTemplate,
  type WorkflowTemplateEstimate,
  type WorkflowTemplateMediaNodeSummary,
  type WorkflowTemplateOtherPaidStep,
  type WorkflowTemplateSummary,
} from '@genfeedai/contracts/constants/workflow-template-summary.constant';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface WorkflowTemplateWithEstimate extends WorkflowTemplateSummary {
  effect: McpWorkflowEffect;
  estimate: WorkflowTemplateEstimate;
  /** A step can change what exists, by OpenAI's destructive rule. */
  isDestructive: boolean;
  /** A step reaches past the workspace, by OpenAI's open-world rule. */
  isOpenWorld: boolean;
}

/** Template read model for agents: inputs, outputs and the price of one run. */
@Traced()
@Injectable()
export class WorkflowTemplateSummaryService {
  constructor(
    private readonly quotes: ModelCreditQuoteService,
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
  ) {}

  findTemplate(key: string): WorkflowTemplate | undefined {
    return Object.hasOwn(WORKFLOW_TEMPLATES, key)
      ? WORKFLOW_TEMPLATES[key]
      : undefined;
  }

  /** Every catalog workflow, or the ones that match a deliverable, best first. */
  async list(
    organizationId: string,
    query?: string,
  ): Promise<WorkflowTemplateWithEstimate[]> {
    const cache = new Map<string, Promise<number | null>>();
    const templates = searchWorkflowTemplates(
      Object.values(WORKFLOW_TEMPLATES),
      query,
      (template) => ({
        category: template.category,
        description: template.description,
        key: template.id,
        name: template.name,
      }),
    );
    return Promise.all(
      templates.map((template) =>
        this.summarize(template, organizationId, cache),
      ),
    );
  }

  async get(
    key: string,
    organizationId: string,
  ): Promise<WorkflowTemplateWithEstimate | undefined> {
    const template = this.findTemplate(key);
    return template
      ? this.summarize(template, organizationId, new Map())
      : undefined;
  }

  private async summarize(
    template: WorkflowTemplate,
    organizationId: string,
    cache: Map<string, Promise<number | null>>,
  ): Promise<WorkflowTemplateWithEstimate> {
    const summary = summarizeWorkflowTemplate(template);
    const prices = new Map<string, number | null>();
    await Promise.all(
      summary.mediaNodes.map(async (node) => {
        const dimensions = this.dimensionsFor(node);
        const cacheKey = `${node.model}|${JSON.stringify(dimensions)}`;
        let price = cache.get(cacheKey);
        if (!price) {
          price = this.quote(node, dimensions, organizationId);
          cache.set(cacheKey, price);
        }
        prices.set(node.nodeId, await price);
      }),
    );
    return {
      ...summary,
      ...(await this.readReach(template.id)),
      estimate: estimateWorkflowTemplateCredits(
        summary,
        (node) => prices.get(node.nodeId) ?? null,
        this.otherPaidSteps(template, summary),
      ),
    };
  }

  /**
   * The steps outside the media list that can spend credits, by the same rules
   * as the price shown before a run. A step priced by the length of its media,
   * such as lip sync, has no price until the run names that media.
   */
  private otherPaidSteps(
    template: WorkflowTemplate,
    summary: WorkflowTemplateSummary,
  ): WorkflowTemplateOtherPaidStep[] {
    const mediaNodeIds = new Set(
      summary.mediaNodes.map(({ nodeId }) => nodeId),
    );
    return (template.nodes ?? []).flatMap((node) => {
      if (mediaNodeIds.has(node.id)) return [];
      const config = node.data?.config ?? {};
      const { pricing } = resolveWorkflowStepPricing({
        config,
        id: node.id,
        inputs: [],
        label: node.data?.label ?? node.type,
        type: node.type,
      });
      if (pricing === 0) return [];
      const { variationIndex } = config;
      return [
        {
          credits: pricing === 'quoted' ? null : pricing,
          nodeId: node.id,
          ...(typeof variationIndex === 'number' ? { variationIndex } : {}),
        },
      ];
    });
  }

  private async readReach(key: string): Promise<McpDeclaredRun> {
    const graph = this.readGraph(key);
    if (!graph)
      return { effect: 'unknown', isDestructive: true, isOpenWorld: true };
    const assessment = await assessWorkflowPublishing(
      graph,
      async (workflowId) => this.readGraph(workflowId),
    );
    return {
      effect: workflowEffectOf(assessment),
      isDestructive: assessment.isDestructive,
      isOpenWorld: assessment.isOpenWorld,
    };
  }

  /** The graph a run of this key uses, a system workflow first. */
  private readGraph(key: string): PublishingGraph | undefined {
    return (
      this.systemWorkflowRunner.getWorkflow(key)?.definition ??
      this.findTemplate(key)
    );
  }

  /** The price the model tariff gives one output of a step; null when it is unavailable. */
  private async quote(
    node: WorkflowTemplateMediaNodeSummary,
    dimensions: ModelCreditQuoteInput,
    organizationId: string,
  ): Promise<number | null> {
    if (!node.model) return null;
    try {
      return await this.quotes.quoteByKey(node.model, {
        ...dimensions,
        organizationId,
      });
    } catch {
      return null;
    }
  }

  private dimensionsFor(
    node: WorkflowTemplateMediaNodeSummary,
  ): ModelCreditQuoteInput {
    const defaultTier =
      node.model && Object.hasOwn(NANO_BANANA_DEFAULT_RESOLUTION, node.model)
        ? NANO_BANANA_DEFAULT_RESOLUTION[node.model]
        : undefined;
    const resolution = defaultTier
      ? node.resolution
        ? normalizeNanoBananaResolution(node.resolution)
        : defaultTier
      : node.resolution;
    return {
      ...(node.duration !== undefined ? { duration: node.duration } : {}),
      ...(node.height !== undefined ? { height: node.height } : {}),
      ...(resolution ? { providerInput: { resolution } } : {}),
      outputs: 1,
      requests: 1,
      ...(node.width !== undefined ? { width: node.width } : {}),
    };
  }
}
