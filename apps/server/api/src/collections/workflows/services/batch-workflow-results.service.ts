import {
  batchChildExecutionKey,
  readBatchChildWorkflowVersionId,
} from '@api/collections/turbo-projects/services/turbo-project-workflow-output.util';
import { findWorkflowRunOutputIngredient } from '@api/collections/workflows/utils/workflow-run-output-ingredient.util';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  IngredientCategory,
  isTerminalWorkflowExecutionStatus,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { readRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const OUTPUT_CATEGORIES = [
  IngredientCategory.IMAGE,
  IngredientCategory.VIDEO,
  IngredientCategory.MUSIC,
  IngredientCategory.AUDIO,
];

export type BatchItemStatus = 'completed' | 'failed' | 'pending' | 'running';

export type BatchItemResult = {
  error?: string;
  /** The child workflow run of this item, once it started. */
  executionId?: string;
  index: number;
  /** Library asset the item produced. */
  outputAssetId?: string;
  outputCategory?: string;
  status: BatchItemStatus;
};

export type BatchResults = {
  batchId: string;
  /** Items finished, failed or not. */
  doneCount: number;
  failedCount: number;
  itemCount: number;
  /** In the order of the input list. */
  items: BatchItemResult[];
  status: string;
};

/** Per-item status and output assets of a run over a list, in the order the list was given. */
@Traced()
@Injectable()
export class BatchWorkflowResultsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Null when the execution is not a run over a list. */
  async read(
    organizationId: string,
    batchId: string,
  ): Promise<BatchResults | null> {
    const parent = await this.prisma.workflowExecution.findFirst({
      select: { error: true, id: true, result: true, status: true },
      where: scopedWhere(organizationId, { id: batchId }),
    });
    if (!parent) return null;

    const childWorkflowVersionId = readBatchChildWorkflowVersionId(
      parent.result,
    );
    const itemCount = readItemCount(parent.result);
    if (!childWorkflowVersionId || itemCount === 0) return null;

    const keys = Array.from({ length: itemCount }, (_, index) =>
      batchChildExecutionKey({
        childWorkflowVersionId,
        index,
        parentExecutionId: parent.id,
      }),
    );
    const children = await this.prisma.workflowExecution.findMany({
      select: { error: true, id: true, idempotencyKey: true, status: true },
      where: scopedWhere(organizationId, { idempotencyKey: { in: keys } }),
    });
    const childByKey = new Map(
      children.map((child) => [child.idempotencyKey, child]),
    );
    const parentIsTerminal = isTerminalWorkflowExecutionStatus(parent.status);

    const items: BatchItemResult[] = [];
    for (const [index, key] of keys.entries()) {
      const child = childByKey.get(key);
      if (!child) {
        items.push(
          parentIsTerminal
            ? {
                error:
                  parent.error ?? 'The batch ended before this item started',
                index,
                status: 'failed',
              }
            : { index, status: 'pending' },
        );
      } else if (child.status === WorkflowExecutionStatus.COMPLETED) {
        const output = await findWorkflowRunOutputIngredient(
          this.prisma,
          organizationId,
          child.id,
          OUTPUT_CATEGORIES,
        );
        items.push({
          executionId: child.id,
          index,
          ...(output
            ? { outputAssetId: output.id, outputCategory: output.category }
            : {}),
          status: 'completed',
        });
      } else if (
        child.status === WorkflowExecutionStatus.FAILED ||
        child.status === WorkflowExecutionStatus.CANCELLED
      ) {
        items.push({
          error: child.error ?? 'Workflow run failed',
          executionId: child.id,
          index,
          status: 'failed',
        });
      } else {
        items.push({ executionId: child.id, index, status: 'running' });
      }
    }

    const failedCount = items.filter((item) => item.status === 'failed').length;
    return {
      batchId: parent.id,
      doneCount: items.filter(
        (item) => item.status === 'completed' || item.status === 'failed',
      ).length,
      failedCount,
      itemCount,
      items,
      status: parent.status,
    };
  }
}

function readItemCount(parentResult: unknown): number {
  const items = readRecord(readRecord(parentResult).inputValues).items;
  return Array.isArray(items) ? items.length : 0;
}
