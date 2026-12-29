import {
  BATCH_WORKFLOW_EXECUTION_ID,
  buildBatchWorkflowExecutionDefinition,
} from '@api/collections/workflows/services/batch-workflow-execution.definition';
import {
  type BatchResults,
  BatchWorkflowResultsService,
} from '@api/collections/workflows/services/batch-workflow-results.service';
import { WorkflowGenerationAdmissionPlanService } from '@api/collections/workflows/services/workflow-generation-admission-plan.service';
import {
  type WorkflowAssetInputType,
  WorkflowInputAssetResolverService,
} from '@api/collections/workflows/services/workflow-input-asset-resolver.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isWorkflowAssetInputType } from '@genfeedai/contracts/constants/workflow-template-summary.constant';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';

const MAX_BATCH_ITEMS = 100;

export type StartBatchWorkflowExecutionInput = {
  /** Makes a repeated start of the same run reuse its execution. */
  idempotencyKey?: string;
  ingredientIds: string[];
  organizationId: string;
  userId: string;
  workflowId: string;
};

/** A run over a list: each item feeds one input of the workflow. */
export type StartItemBatchWorkflowExecutionInput = {
  /** Inputs every item shares. */
  baseInput?: Record<string, unknown>;
  idempotencyKey?: string;
  /** Key of the workflow input each item feeds. */
  itemInputKey: string;
  /** Library asset ids or URLs for a media input, strings for a text input. */
  items: unknown[];
  organizationId: string;
  userId: string;
  workflowId: string;
};

export type ItemBatchQuote = {
  itemCount: number;
  /** Null when the price of an item cannot be quoted before the run. */
  oneItemCredits: number | null;
  reason?: string;
  totalCredits: number | null;
};

type BatchChildWorkflow = {
  brandId?: string | null;
  id: string;
  versionId: string;
};

type PreparedItemBatch = {
  baseInput: Record<string, unknown>;
  items: unknown[];
  workflow: BatchChildWorkflow;
};

@Traced()
@Injectable()
export class BatchWorkflowExecutionService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workflowsService: WorkflowsService,
    private readonly workflowRunner: SystemWorkflowRunnerService,
    private readonly assetResolver: WorkflowInputAssetResolverService,
    private readonly admissionPlan: WorkflowGenerationAdmissionPlanService,
    private readonly batchResults: BatchWorkflowResultsService,
  ) {}

  onModuleInit(): void {
    this.workflowRunner.registerWorkflow(
      buildBatchWorkflowExecutionDefinition(),
    );
  }

  async startBatchExecution(
    input: StartBatchWorkflowExecutionInput,
  ): Promise<string> {
    const ingredientIds = this.validateIngredientIds(input.ingredientIds);
    const workflow = await this.findPinnedWorkflow(
      input.workflowId,
      input.organizationId,
    );

    await this.assertIngredientsOwned(ingredientIds, input.organizationId);

    return this.enqueueBatch({
      baseInput: {},
      idempotencyKey: input.idempotencyKey,
      itemInputKey: 'ingredientId',
      items: ingredientIds,
      organizationId: input.organizationId,
      source: 'WorkflowBatchController.startBatchExecution',
      userId: input.userId,
      workflow,
    });
  }

  /** Starts one run per item and returns the batch execution id. */
  async startItemBatchExecution(
    input: StartItemBatchWorkflowExecutionInput,
  ): Promise<string> {
    const prepared = await this.prepareItemBatch(input);
    return this.enqueueBatch({
      baseInput: prepared.baseInput,
      idempotencyKey: input.idempotencyKey,
      itemInputKey: input.itemInputKey,
      items: prepared.items,
      organizationId: input.organizationId,
      source: 'AgentWorkflowToolExecuteService.executeWorkflow',
      userId: input.userId,
      workflow: prepared.workflow,
    });
  }

  /** The price of one item and of the whole batch, before any credit is spent. */
  async quoteItemBatch(
    input: StartItemBatchWorkflowExecutionInput,
  ): Promise<ItemBatchQuote> {
    const prepared = await this.prepareItemBatch(input);
    try {
      const quote = await this.admissionPlan.quoteRun({
        actorUserId: input.userId,
        organizationId: input.organizationId,
        selection: { mode: 'full', respectLocks: false },
        trigger: {
          data: {
            ...prepared.baseInput,
            [input.itemInputKey]: prepared.items[0],
          },
          platform: 'manual',
          type: 'manual',
        },
        workflowId: prepared.workflow.id,
        workflowVersionId: prepared.workflow.versionId,
      });
      const unpriced = quote.breakdown.find(({ credits }) => credits === null);
      if (unpriced) {
        return {
          itemCount: prepared.items.length,
          oneItemCredits: null,
          reason: `The price of step ${unpriced.nodeId} cannot be known before the run.`,
          totalCredits: null,
        };
      }
      return {
        itemCount: prepared.items.length,
        oneItemCredits: quote.totalCredits,
        totalCredits: quote.totalCredits * prepared.items.length,
      };
    } catch (error: unknown) {
      if (!(error instanceof BusinessLogicException)) throw error;
      return {
        itemCount: prepared.items.length,
        oneItemCredits: null,
        reason: error.message,
        totalCredits: null,
      };
    }
  }

  /** Per-item status and output assets of a batch; null when the id is not a batch. */
  readBatchResults(
    organizationId: string,
    runId: string,
  ): Promise<BatchResults | null> {
    return this.batchResults.read(organizationId, runId);
  }

  private async findPinnedWorkflow(workflowId: string, organizationId: string) {
    const workflow = await this.workflowsService.findOwnedOrThrow(workflowId, {
      organizationId,
    });
    if (!workflow.versionId) {
      throw new BadRequestException(
        'Workflow must have an immutable version before batch execution',
      );
    }
    return workflow as typeof workflow & { versionId: string };
  }

  private async enqueueBatch(input: {
    baseInput: Record<string, unknown>;
    idempotencyKey?: string;
    itemInputKey: string;
    items: unknown[];
    organizationId: string;
    source: string;
    userId: string;
    workflow: BatchChildWorkflow;
  }): Promise<string> {
    const { workflow } = input;
    const { executionId } = await this.workflowRunner.enqueueWorkflow(
      {
        actionType: BATCH_WORKFLOW_EXECUTION_ID,
        canonicalId: BATCH_WORKFLOW_EXECUTION_ID,
        ...(input.idempotencyKey
          ? { idempotencyKey: input.idempotencyKey }
          : {}),
        inputValues: {
          baseInput: input.baseInput,
          childWorkflowId: workflow.id,
          childWorkflowVersionId: workflow.versionId,
          itemInputKey: input.itemInputKey,
          items: input.items,
        },
        metadata: {
          batchExecution: {
            childWorkflowId: workflow.id,
            childWorkflowVersionId: workflow.versionId,
            itemCount: input.items.length,
          },
          // The run sits on a shared system workflow, which has no brand. Its
          // brand is the one of the workflow it repeats.
          ...(workflow.brandId ? { brandId: workflow.brandId } : {}),
        },
        organizationId: input.organizationId,
        source: input.source,
        userId: input.userId,
      },
      { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
    );

    return executionId;
  }

  /**
   * Checks the list against the workflow's declared inputs and resolves Library
   * asset ids to the URLs the workflow fetches them from.
   */
  private async prepareItemBatch(
    input: StartItemBatchWorkflowExecutionInput,
  ): Promise<PreparedItemBatch> {
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new BadRequestException('At least one item is required');
    }
    if (input.items.length > MAX_BATCH_ITEMS) {
      throw new BadRequestException(
        `A workflow batch accepts at most ${MAX_BATCH_ITEMS} items`,
      );
    }
    const workflow = await this.findPinnedWorkflow(
      input.workflowId,
      input.organizationId,
    );
    const variables = workflow.inputVariables ?? [];
    const target = variables.find(
      (variable) => variable.key === input.itemInputKey,
    );
    if (!target) {
      throw new BadRequestException(
        `itemInputKey ${input.itemInputKey} is not an input of this workflow. Its inputs: ${variables.map((variable) => variable.key).join(', ') || 'none'}`,
      );
    }

    const baseInput = input.baseInput ?? {};
    const missing = variables
      .filter(
        (variable) =>
          variable.required &&
          variable.defaultValue === undefined &&
          variable.key !== input.itemInputKey &&
          baseInput[variable.key] === undefined,
      )
      .map((variable) => variable.key);
    if (missing.length > 0) {
      throw new BadRequestException(
        `Missing required workflow inputs: ${missing.join(', ')}. Pass them in variables.`,
      );
    }

    // Shared media inputs get the same Library id resolution as the items, and
    // both resolve in one bulk read.
    const shared = variables.filter(
      (variable) =>
        variable.key !== input.itemInputKey &&
        isWorkflowAssetInputType(variable.type) &&
        baseInput[variable.key] !== undefined,
    );
    const isMediaList = isWorkflowAssetInputType(target.type);
    const urls = await this.assetResolver.resolveMany(
      [
        ...shared.map((variable) => ({
          inputKey: variable.key,
          type: variable.type as WorkflowAssetInputType,
          value: baseInput[variable.key],
        })),
        ...(isMediaList
          ? input.items.map((value) => ({
              inputKey: target.key,
              type: target.type as WorkflowAssetInputType,
              value,
            }))
          : []),
      ],
      input.organizationId,
    );
    const resolvedBase: Record<string, unknown> = {
      ...baseInput,
      ...Object.fromEntries(
        shared.map((variable, index) => [variable.key, urls[index]]),
      ),
    };
    const items: unknown[] = isMediaList
      ? urls.slice(shared.length)
      : input.items.map((item) => this.readItem(item, target.key, target.type));
    return { baseInput: resolvedBase, items, workflow };
  }

  private readItem(item: unknown, key: string, type: string): unknown {
    const valid =
      type === 'json' ||
      (type === 'number'
        ? typeof item === 'number' && Number.isFinite(item)
        : typeof item === 'string' && item.trim().length > 0);
    if (!valid) {
      throw new BadRequestException(
        `Every item for ${key} must be ${type === 'number' ? 'a number' : type === 'json' ? 'a value' : 'a non-empty string'}`,
      );
    }
    return item;
  }

  private validateIngredientIds(ingredientIds: string[]): string[] {
    if (!Array.isArray(ingredientIds) || ingredientIds.length === 0) {
      throw new BadRequestException('At least one ingredientId is required');
    }
    if (ingredientIds.length > MAX_BATCH_ITEMS) {
      throw new BadRequestException(
        `A workflow batch accepts at most ${MAX_BATCH_ITEMS} ingredients`,
      );
    }

    const normalized = ingredientIds.map((ingredientId) =>
      typeof ingredientId === 'string' ? ingredientId.trim() : '',
    );
    if (normalized.some((ingredientId) => ingredientId.length === 0)) {
      throw new BadRequestException('Every ingredientId must be a string');
    }
    if (new Set(normalized).size !== normalized.length) {
      throw new BadRequestException('Duplicate ingredientIds are not allowed');
    }
    return normalized;
  }

  private async assertIngredientsOwned(
    ingredientIds: string[],
    organizationId: string,
  ): Promise<void> {
    const ownedCount = await this.prisma.ingredient.count({
      where: scopedWhere(organizationId, { id: { in: ingredientIds } }),
    });
    if (ownedCount !== ingredientIds.length) {
      throw new BadRequestException(
        'One or more ingredient IDs are invalid or do not belong to your organization',
      );
    }
  }
}
