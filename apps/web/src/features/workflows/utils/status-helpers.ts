/**
 * Status helper utilities for workflow execution display.
 *
 * `workflow_executions.status` is a Prisma enum, so the execution status
 * arrives as a SCREAMING_SNAKE `WorkflowExecutionStatus` label. A node result
 * status is a `WorkflowNodeResultStatus`: the same labels, plus `SKIPPED` for a
 * node the run reached but did not execute.
 *
 * @see apps/server/api/src/collections/workflows/services/workflow-execution-status.util.ts
 * @see packages/contracts/__tests__/enums/prisma-parity.enum.test.ts
 */

import {
  WORKFLOW_NODE_RESULT_SKIPPED,
  WorkflowExecutionStatus,
  WorkflowLifecycle,
  type WorkflowNodeResultStatus,
} from '@genfeedai/contracts';
import type { WorkflowLifecycle as WorkflowLifecycleContract } from '@genfeedai/workflows/contracts';

/**
 * Returns Tailwind CSS classes for execution status badge
 */
export function getStatusColor(status: WorkflowNodeResultStatus): string {
  switch (status) {
    case WorkflowExecutionStatus.COMPLETED:
      return 'text-success bg-success/10';
    case WorkflowExecutionStatus.FAILED:
      return 'text-destructive bg-destructive/10';
    case WorkflowExecutionStatus.RUNNING:
      return 'text-warning bg-warning/10';
    case WorkflowExecutionStatus.CANCELLED:
    case WORKFLOW_NODE_RESULT_SKIPPED:
      return 'text-muted-foreground bg-muted';
    default:
      return 'text-muted-foreground bg-muted';
  }
}

/**
 * Returns Tailwind CSS classes for execution status border (for cards)
 */
export function getStatusBorderColor(status: WorkflowNodeResultStatus): string {
  switch (status) {
    case WorkflowExecutionStatus.COMPLETED:
      return 'border-success/20 bg-success/10';
    case WorkflowExecutionStatus.FAILED:
      return 'border-destructive/20 bg-destructive/10';
    case WorkflowExecutionStatus.RUNNING:
      return 'border-warning/20 bg-warning/10';
    case WorkflowExecutionStatus.CANCELLED:
    case WORKFLOW_NODE_RESULT_SKIPPED:
      return 'border-border bg-muted';
    default:
      return 'border-border bg-card';
  }
}

/**
 * Returns Tailwind CSS classes for lifecycle status badge.
 *
 * `workflows.lifecycle` is a `String` column, so these labels stay lowercase.
 */
export function getLifecycleBadgeVariant(
  lifecycle: WorkflowLifecycleContract | undefined,
): 'secondary' | 'success' | 'warning' {
  switch (lifecycle) {
    case WorkflowLifecycle.PUBLISHED:
      return 'success';
    case WorkflowLifecycle.ARCHIVED:
      return 'secondary';
    default:
      return 'warning';
  }
}

export function formatLifecycleLabel(
  lifecycle: WorkflowLifecycleContract | undefined,
): string {
  switch (lifecycle) {
    case WorkflowLifecycle.PUBLISHED:
      return 'Published';
    case WorkflowLifecycle.ARCHIVED:
      return 'Archived';
    default:
      return 'Draft';
  }
}

export function isNonDefaultWorkflowLifecycle(
  lifecycle: WorkflowLifecycleContract | undefined,
): boolean {
  return (
    lifecycle === WorkflowLifecycle.PUBLISHED ||
    lifecycle === WorkflowLifecycle.ARCHIVED
  );
}
