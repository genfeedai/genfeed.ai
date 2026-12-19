import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { WorkflowExecutionTranslate } from '@/features/automation/props/workflow-execution-card.props';
import { getExecutionStatusLabel } from '@/features/automation/utils/workflow-execution.helpers';
import type { RunStatusSource } from '@/features/workflows/props/run-inspector.props';
import type { ExecutionResult } from '@/features/workflows/services/workflow-api';
import type { PendingApproval } from '@/features/workflows/services/workflow-api.types';
import {
  getExecutionStepLabel,
  getStepIdLabel,
} from '@/features/workflows/utils/execution-steps';

/** Built-in work (agent turns, batches) has no workflow a person can open. */
export function isSystemRun(execution: ExecutionResult): boolean {
  return execution.metadata?.isSystemAction === true;
}

function isPendingApproval(value: unknown): value is PendingApproval {
  return (
    typeof value === 'object' &&
    value !== null &&
    'nodeId' in value &&
    typeof value.nodeId === 'string' &&
    value.nodeId !== ''
  );
}

/**
 * The decision a run waits for. Only a running run can be decided: a cancelled
 * or failed one may still carry the question it stopped at.
 */
export function getPendingApproval(
  execution: RunStatusSource,
): PendingApproval | null {
  const pendingApproval = execution.metadata?.pendingApproval;
  return execution.status === WorkflowExecutionStatus.RUNNING &&
    isPendingApproval(pendingApproval)
    ? pendingApproval
    : null;
}

/** The words of the status badge, for places that write it as text. */
export function getRunStatusLabel(
  execution: RunStatusSource,
  translate: WorkflowExecutionTranslate,
): string {
  return getPendingApproval(execution)
    ? translate('statusAwaitingApproval')
    : getExecutionStatusLabel(execution.status, translate);
}

export function getStepName(
  execution: ExecutionResult,
  nodeId: string,
): string | null {
  const step = (execution.nodeResults ?? []).find(
    (result) => result.nodeId === nodeId,
  );
  return step ? getExecutionStepLabel(step).title : getStepIdLabel(nodeId);
}

export function getFailedStepName(execution: ExecutionResult): string | null {
  return execution.failedNodeId
    ? getStepName(execution, execution.failedNodeId)
    : null;
}

export function getRunPath(executionId: string): string {
  return `${APP_ROUTES.AUTOMATION.RUNS}/${executionId}`;
}

export function downloadExecution(execution: ExecutionResult): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(execution, null, 2)], {
      type: 'application/json',
    }),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `run-${execution.id}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
